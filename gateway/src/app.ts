import crypto from "node:crypto";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import { GATEWAY_CONFIG } from "./config.js";

interface VerifiedUser {
  sub: string;
  email: string;
  name: string;
  role: string;
}

const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let cachedJwks: { keys: Record<string, unknown>[]; expiresAt: number } | null =
  null;

function decodeBase64UrlJson<T>(part: string): T {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as T;
}

function decodeBase64UrlBuffer(part: string): Buffer {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

function verifyHs256Jwt(
  token: string,
  secret: Uint8Array
): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string }>(headerB64);
  if (header.alg !== "HS256") throw new Error("Unsupported JWT alg");

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = decodeBase64UrlBuffer(sigB64);
  if (
    expectedSig.length !== actualSig.length ||
    !crypto.timingSafeEqual(expectedSig, actualSig)
  ) {
    throw new Error("Invalid JWT signature");
  }

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === "number" && nowSec >= payload.exp) {
    throw new Error("JWT expired");
  }
  return payload;
}

async function getFirebaseJwkByKid(
  kid: string
): Promise<Record<string, unknown> | undefined> {
  const now = Date.now();
  if (!cachedJwks || now > cachedJwks.expiresAt) {
    const res = await fetch(FIREBASE_JWKS_URL);
    if (!res.ok) throw new Error("Failed to fetch Firebase JWKS");
    const body = (await res.json()) as { keys?: Record<string, unknown>[] };
    cachedJwks = {
      keys: Array.isArray(body.keys) ? body.keys : [],
      expiresAt: now + 3600_000,
    };
  }
  let match = cachedJwks.keys.find((k) => k.kid === kid);
  if (!match) {
    // Key rotation fallback: refresh once
    const res = await fetch(FIREBASE_JWKS_URL);
    if (res.ok) {
      const body = (await res.json()) as { keys?: Record<string, unknown>[] };
      cachedJwks = {
        keys: Array.isArray(body.keys) ? body.keys : [],
        expiresAt: now + 3600_000,
      };
      match = cachedJwks.keys.find((k) => k.kid === kid);
    }
  }
  return match;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<Record<string, unknown>> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed Firebase JWT");
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Invalid Firebase token header");
  }

  const jwk = await getFirebaseJwkByKid(header.kid);
  if (!jwk) throw new Error("Unknown Firebase signing key");

  const publicKey = crypto.createPublicKey({
    key: jwk as crypto.JsonWebKeyInput["key"],
    format: "jwk",
  });
  const ok = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    decodeBase64UrlBuffer(sigB64)
  );
  if (!ok) throw new Error("Invalid Firebase signature");

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || nowSec >= payload.exp) {
    throw new Error("Firebase token expired");
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Invalid Firebase issuer");
  }
  if (payload.aud !== projectId) {
    throw new Error("Invalid Firebase audience");
  }
  return payload;
}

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
      url.startsWith("https://") || process.env.VERCEL ? 15_000 : 1500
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

type CircuitState = { failures: number; openUntil: number };
const serviceCircuits = new Map<string, CircuitState>();

function isCircuitOpen(serviceLabel: string): boolean {
  const st = serviceCircuits.get(serviceLabel);
  if (!st) return false;
  if (st.openUntil > Date.now()) return true;
  if (st.openUntil > 0 && st.openUntil <= Date.now()) {
    serviceCircuits.set(serviceLabel, { failures: 0, openUntil: 0 });
  }
  return false;
}

function recordCircuitSuccess(serviceLabel: string) {
  if (serviceCircuits.has(serviceLabel)) {
    serviceCircuits.set(serviceLabel, { failures: 0, openUntil: 0 });
  }
}

function recordCircuitFailure(serviceLabel: string) {
  const cur = serviceCircuits.get(serviceLabel) || { failures: 0, openUntil: 0 };
  const failures = cur.failures + 1;
  serviceCircuits.set(serviceLabel, {
    failures,
    openUntil: failures >= 5 ? Date.now() + 20_000 : 0,
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function proxyRequest(
  req: FastifyRequest,
  reply: FastifyReply,
  targetBase: string,
  targetPath: string,
  serviceLabel: string
) {
  if (isCircuitOpen(serviceLabel)) {
    return reply.code(503).send({
      error: `${serviceLabel} circuit breaker open — retrying shortly`,
      service: serviceLabel,
    });
  }

  const url = joinServiceUrl(targetBase, targetPath);
  const hasBody =
    req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined;
  const reqId =
    (typeof req.headers["x-request-id"] === "string" && req.headers["x-request-id"]) ||
    crypto.randomUUID();
  reply.header("x-request-id", reqId);

  const headers: Record<string, string> = {
    "x-request-id": reqId,
  };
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

  const isLongRunningPath =
    /(\/discover|\/campaign\/run-daily|\/enrich-contact|\/send-batch|\/resumes\/upload|\/scan)/.test(
      targetPath
    );
  const canRetryIdempotent = req.method === "GET" || req.method === "HEAD";
  const maxAttempts = canRetryIdempotent ? 2 : 1;
  const timeoutMs = isLongRunningPath
    ? Number(process.env.GATEWAY_LONG_PROXY_TIMEOUT_MS || 120_000)
    : Number(process.env.GATEWAY_PROXY_TIMEOUT_MS || 25_000);

  let lastRes: Response | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: req.method,
          headers,
          body: hasBody ? JSON.stringify(req.body) : undefined,
          redirect: "manual",
        },
        timeoutMs
      );
      if (canRetryIdempotent && (res.status === 502 || res.status === 503) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      lastRes = res;
      if (res.status >= 500) {
        recordCircuitFailure(serviceLabel);
      } else {
        recordCircuitSuccess(serviceLabel);
      }
      break;
    } catch {
      recordCircuitFailure(serviceLabel);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      return reply.code(503).send({
        error: `${serviceLabel} is currently offline`,
        service: serviceLabel,
        requestId: reqId,
      });
    }
  }

  const res = lastRes!;
  try {
    const contentType = res.headers.get("content-type") || "";
    const location = res.headers.get("location");
    if (location) {
      reply.header("location", location);
    }
    const contentDisposition = res.headers.get("content-disposition");
    if (contentDisposition) {
      reply.header("content-disposition", contentDisposition);
    }
    if (
      contentType.includes("application/pdf") ||
      contentType.includes("application/octet-stream")
    ) {
      const bin = Buffer.from(await res.arrayBuffer());
      reply.header("content-type", contentType);
      return reply.code(res.status).send(bin);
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
      error: `${serviceLabel} response stream error`,
      service: serviceLabel,
      requestId: reqId,
    });
  }
}

export function buildGatewayApp(): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 * 1024 });

  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        const text = typeof body === "string" ? body.trim() : "";
        done(null, text ? Object.fromEntries(new URLSearchParams(text)) : {});
      } catch (err) {
        done(err as Error);
      }
    }
  );

  const configuredOrigins = GATEWAY_CONFIG.corsOrigin
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.register(cors, {
    origin:
      process.env.VERCEL || process.env.VERCEL_ENV
        ? true
        : (origin, cb) => {
            if (!origin) return cb(null, true);
            if (
              configuredOrigins.includes(origin) ||
              origin === "http://localhost:3000" ||
              origin === "http://127.0.0.1:3000" ||
              origin.startsWith("chrome-extension://")
            ) {
              return cb(null, true);
            }
            return cb(null, false);
          },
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
      const payload = verifyHs256Jwt(token, GATEWAY_CONFIG.jwtSecret);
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
        const payload = await verifyFirebaseIdToken(
          token,
          GATEWAY_CONFIG.firebaseProjectId
        );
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

  const isAuthorizedCron = (req: FastifyRequest): boolean => {
    const expected = `Bearer ${GATEWAY_CONFIG.cronSecret}`;
    const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
    const aHash = crypto.createHash("sha256").update(auth).digest();
    const bHash = crypto.createHash("sha256").update(expected).digest();
    return crypto.timingSafeEqual(aHash, bHash);
  };

  // Fast 1-minute GitHub Auto-Commit Tick (single DB sweep across all due users)
  app.route({
    method: ["GET", "POST"],
    url: "/api/v1/cron/tick",
    handler: async (req, reply) => {
      if (!isAuthorizedCron(req)) {
        return reply.code(401).send({ error: "Invalid CRON_SECRET" });
      }
      try {
        const res = await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.github, "/repos/cron-tick"),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-internal-secret": GATEWAY_CONFIG.internalSecret,
            },
            body: "{}",
          }
        );
        const text = await res.text();
        try {
          return reply.code(res.status).send(JSON.parse(text));
        } catch {
          return reply.code(res.status).send({ ok: res.ok, raw: text });
        }
      } catch {
        return reply.code(503).send({ error: "github-maintainer unreachable" });
      }
    },
  });

  // Daily Cloud Cron Orchestrator (secured by CRON_SECRET)
  app.post("/api/v1/cron/daily", async (req, reply) => {
    if (!isAuthorizedCron(req)) {
      return reply.code(401).send({ error: "Invalid CRON_SECRET" });
    }

    const internalSecret = GATEWAY_CONFIG.internalSecret;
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

      const bodyObj = (req.body as { force?: boolean } | undefined) || {};
      const force =
        Boolean(bodyObj.force) ||
        (req.query as { force?: string } | undefined)?.force === "1";
      try {
        const scanRes = await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.github, "/repos/scan"),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-user-id": uid,
              "x-internal-secret": internalSecret,
            },
            body: JSON.stringify({ autoCommit: true, scheduledOnly: !force }),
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
            headers: {
              "content-type": "application/json",
              "x-user-id": uid,
              "x-internal-secret": internalSecret,
            },
            body: JSON.stringify({}),
          }
        );
        const batchRes = await fetch(
          joinServiceUrl(GATEWAY_CONFIG.services.jobsMail, "/send-batch"),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-user-id": uid,
              "x-internal-secret": internalSecret,
            },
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

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildGatewayApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
