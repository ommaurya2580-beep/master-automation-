import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { GATEWAY_CONFIG } from "./config.js";

interface VerifiedUser {
  sub: string;
  email: string;
  name: string;
  role: string;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
  )
);

declare module "fastify" {
  interface FastifyRequest {
    authUser?: VerifiedUser;
  }
}

const PUBLIC_PREFIXES = [
  "/api/v1/auth/login",
  "/api/v1/auth/register",
  "/api/v1/auth/refresh",
  "/api/v1/gateway/health",
  "/api/v1/github/oauth/callback",
  "/api/v1/mail/oauth/callback",
  "/api/v1/copilot/extension/",
  "/api/v1/cron/",
  "/health",
];

function joinServiceUrl(baseUrl: string, targetPath: string): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const normalizedPath = targetPath.replace(/^\/+/, "");
  return new URL(normalizedPath, normalizedBase).toString();
}

async function probeService(
  id: string,
  name: string,
  port: number,
  runtime: string,
  url: string
) {
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      process.env.VERCEL ? 4000 : 1200
    );
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return {
      id,
      name,
      port,
      runtime,
      status: res.ok ? ("healthy" as const) : ("degraded" as const),
      latencyMs: Math.max(1, Date.now() - start),
      uptime: "100%",
      queueDepth: 0,
    };
  } catch {
    return {
      id,
      name,
      port,
      runtime,
      status: "offline" as const,
      latencyMs: 0,
      uptime: "0%",
      queueDepth: 0,
    };
  }
}

async function proxyRequest(
  req: FastifyRequest,
  reply: FastifyReply,
  targetBase: string,
  targetPath: string,
  serviceLabel: string
) {
  const url = joinServiceUrl(targetBase, targetPath);
  const hasBody =
    req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined;
  const headers: Record<string, string> = {};
  if (hasBody) {
    headers["content-type"] = "application/json";
  }

  if (req.headers.authorization) {
    headers.authorization = req.headers.authorization;
  }
  if (req.authUser) {
    headers["x-user-id"] = req.authUser.sub;
    headers["x-user-email"] = req.authUser.email;
    headers["x-user-name"] = req.authUser.name;
    headers["x-user-role"] = req.authUser.role;
    headers["x-internal-secret"] = GATEWAY_CONFIG.internalSecret;
  }
  const pairingHeader = req.headers["x-pairing-token"];
  if (typeof pairingHeader === "string") {
    headers["x-pairing-token"] = pairingHeader;
  }

  try {
    const res = await fetch(url, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body) : undefined,
      redirect: "manual",
    });
    const contentType = res.headers.get("content-type") || "";
    const location = res.headers.get("location");
    if (location) {
      reply.header("location", location);
    }
    const text = await res.text();
    if (contentType.includes("application/json")) {
      try {
        return reply.code(res.status).send(JSON.parse(text));
      } catch {
        return reply.code(res.status).send({ raw: text });
      }
    }
    if (contentType) {
      reply.header("content-type", contentType);
    }
    return reply.code(res.status).send(text);
  } catch {
    return reply.code(503).send({
      error: `${serviceLabel} is currently offline`,
      service: serviceLabel,
    });
  }
}

export function buildGatewayApp(): FastifyInstance {
  const app = Fastify({ logger: false });

  app.register(cors, {
    origin:
      process.env.VERCEL || process.env.VERCEL_ENV
        ? true
        : [GATEWAY_CONFIG.corsOrigin, "http://127.0.0.1:3000"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Pairing-Token"],
  });

  // In-memory sliding window rate limiter per IP
  const hits = new Map<string, { count: number; resetAt: number }>();

  app.addHook("onRequest", async (req, reply) => {
    const ip = req.ip || "local";
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + GATEWAY_CONFIG.rateLimitWindowMs });
      reply.header("X-RateLimit-Remaining", GATEWAY_CONFIG.rateLimitMax - 1);
    } else {
      entry.count += 1;
      const remaining = Math.max(0, GATEWAY_CONFIG.rateLimitMax - entry.count);
      reply.header("X-RateLimit-Remaining", remaining);
      if (entry.count > GATEWAY_CONFIG.rateLimitMax) {
        return reply.code(429).send({ error: "Gateway rate limit exceeded" });
      }
    }
  });

  // JWT Auth Guard for protected /api/v1/* routes
  app.addHook("preHandler", async (req, reply) => {
    const urlPath = req.url.split("?")[0];
    if (PUBLIC_PREFIXES.some((prefix) => urlPath.startsWith(prefix))) {
      return;
    }
    if (!urlPath.startsWith("/api/v1/")) {
      return;
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      return reply.code(401).send({ error: "Missing Bearer JWT token" });
    }

    const token = authHeader.slice(7);
    try {
      const { payload } = await jwtVerify(token, GATEWAY_CONFIG.jwtSecret);
      req.authUser = {
        sub: String(payload.sub || ""),
        email: String(payload.email || ""),
        name: String(payload.name || payload.email || "Developer"),
        role: String(payload.role || "user"),
      };
      return;
    } catch {
      // Fall through to Firebase ID Token JWKS verification if configured
    }

    if (GATEWAY_CONFIG.firebaseProjectId) {
      try {
        const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
          issuer: `https://securetoken.google.com/${GATEWAY_CONFIG.firebaseProjectId}`,
          audience: GATEWAY_CONFIG.firebaseProjectId,
        });
        const firebaseUid = String(payload.sub || payload.user_id || "").trim();
        if (!firebaseUid) {
          return reply.code(401).send({ error: "Firebase token missing subject" });
        }
        req.authUser = {
          sub: firebaseUid,
          email: String(payload.email || ""),
          name: String(payload.name || payload.email || "Developer"),
          role: "user",
        };
        return;
      } catch {
        // Invalid Firebase ID token
      }
    }

    return reply.code(401).send({ error: "Invalid or expired JWT token" });
  });

  app.get("/", async () => ({
    service: "api-gateway",
    status: "healthy",
    endpoints: ["/health", "/api/v1/gateway/health"],
  }));

  app.get("/health", async () => ({
    service: "api-gateway",
    status: "healthy",
    port: GATEWAY_CONFIG.port,
  }));

  app.get("/api/v1/gateway/health", async () => {
    const [authVault, github, jobsMail, copilot, slm] = await Promise.all([
      probeService(
        "svc-auth",
        "auth-vault-service",
        8001,
        "Node / JWT + AES256",
        joinServiceUrl(GATEWAY_CONFIG.services.authVault, "/health")
      ),
      probeService(
        "svc-git",
        "github-maintainer",
        8002,
        "Node / GitHub API + Cron",
        joinServiceUrl(GATEWAY_CONFIG.services.github, "/health")
      ),
      probeService(
        "svc-mail",
        "jobs-resume-mailer",
        8003,
        "Node / Crawler + Mail",
        joinServiceUrl(GATEWAY_CONFIG.services.jobsMail, "/health")
      ),
      probeService(
        "svc-cop",
        "apply-copilot-runner",
        8004,
        "Node / Assisted Bridge",
        joinServiceUrl(GATEWAY_CONFIG.services.copilot, "/health")
      ),
      probeService(
        "svc-slm",
        "ai-slm-router",
        8005,
        "Ollama + Cloud + AST",
        joinServiceUrl(GATEWAY_CONFIG.services.slm, "/health")
      ),
    ]);

    return {
      gateway: {
        id: "svc-gw",
        name: "api-gateway",
        port: GATEWAY_CONFIG.port,
        runtime: "Node / Fastify",
        status: "healthy" as const,
        latencyMs: 2,
        uptime: "100%",
        queueDepth: 0,
      },
      services: [authVault, github, jobsMail, copilot, slm],
    };
  });

  // Auth & Vault Proxy -> :8001
  app.all("/api/v1/auth/*", (req, reply) => {
    const downstreamPath = req.url.replace(/^\/api\/v1/, "");
    return proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.authVault,
      downstreamPath,
      "auth-vault-service"
    );
  });

  app.all("/api/v1/vault/*", (req, reply) => {
    const downstreamPath = req.url.replace(/^\/api\/v1/, "");
    return proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.authVault,
      downstreamPath,
      "auth-vault-service"
    );
  });

  // Downstream Microservices Stubs / Proxies (Phases 3-6)
  app.all("/api/v1/github/*", (req, reply) =>
    proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.github,
      req.url.replace(/^\/api\/v1\/github/, ""),
      "github-maintainer"
    )
  );

  app.all("/api/v1/jobs/*", (req, reply) =>
    proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.jobsMail,
      req.url.replace(/^\/api\/v1\/jobs/, ""),
      "jobs-resume-mailer"
    )
  );

  app.all("/api/v1/mail/*", (req, reply) =>
    proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.jobsMail,
      req.url.replace(/^\/api\/v1\/mail/, ""),
      "jobs-resume-mailer"
    )
  );

  app.all("/api/v1/copilot/*", (req, reply) =>
    proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.copilot,
      req.url.replace(/^\/api\/v1\/copilot/, ""),
      "apply-copilot-runner"
    )
  );

  app.all("/api/v1/slm/*", (req, reply) =>
    proxyRequest(
      req,
      reply,
      GATEWAY_CONFIG.services.slm,
      req.url.replace(/^\/api\/v1\/slm/, ""),
      "ai-slm-router"
    )
  );

  // Daily Cloud Cron Orchestrator (secured by CRON_SECRET)
  app.post("/api/v1/cron/daily", async (req, reply) => {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${GATEWAY_CONFIG.cronSecret}`) {
      return reply.code(401).send({ error: "Invalid CRON_SECRET" });
    }

    const internalSecret =
      process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1";
    let userIds: string[] = ["usr_01_om_maurya"];

    try {
      const usersRes = await fetch(
        joinServiceUrl(GATEWAY_CONFIG.services.authVault, "/vault/internal/users"),
        { headers: { "x-internal-secret": internalSecret } }
      );
      if (usersRes.ok) {
        const data = (await usersRes.json()) as { userIds?: string[] };
        if (Array.isArray(data.userIds) && data.userIds.length > 0) {
          userIds = data.userIds;
        }
      }
    } catch {
      // Fallback to default user list if vault unreachable
    }

    const summary: { userId: string; githubScanned: boolean; mailBatchSent: boolean }[] = [];
    for (const uid of userIds) {
      let githubScanned = false;
      let mailBatchSent = false;

      try {
        const scanRes = await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.github, "/repos/scan"),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-user-id": uid,
            },
            body: JSON.stringify({ autoCommit: true }),
          }
        );
        githubScanned = scanRes.ok;
      } catch {
        githubScanned = false;
      }

      try {
        await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.jobsMail, "/discover"),
          {
            method: "POST",
            headers: { "content-type": "application/json", "x-user-id": uid },
            body: JSON.stringify({}),
          }
        );
        const batchRes = await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.jobsMail, "/send-batch"),
          {
            method: "POST",
            headers: { "content-type": "application/json", "x-user-id": uid },
            body: JSON.stringify({ dailyCap: 15 }),
          }
        );
        mailBatchSent = batchRes.ok;
      } catch {
        mailBatchSent = false;
      }

      summary.push({ userId: uid, githubScanned, mailBatchSent });
    }

    return { ok: true, processedUsers: summary.length, summary };
  });

  return app;
}
