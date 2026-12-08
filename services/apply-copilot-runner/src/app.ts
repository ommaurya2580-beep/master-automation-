import Fastify, { type FastifyInstance } from "fastify";
import { COPILOT_CONFIG } from "./config.js";
import { createCopilotRepository } from "./pg-store.js";
import type { CopilotPlatform, CopilotRecord, CopilotStatus } from "./store.js";

function stripInternal(r: CopilotRecord) {
  const { userId: _u, ...rest } = r;
  return rest;
}

export function buildCopilotApp(dataFile?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const repo = createCopilotRepository(dataFile || COPILOT_CONFIG.dataFile);

  const getUserId = (headers: Record<string, string | string[] | undefined>) => {
    const hdr = headers["x-user-id"];
    return typeof hdr === "string" && hdr.trim() ? hdr.trim() : "usr_01_om_maurya";
  };

  app.addHook("preHandler", async (req, reply) => {
    const fwd = req.headers["x-user-id"];
    if (typeof fwd === "string" && fwd.trim()) {
      if (req.headers["x-internal-secret"] !== COPILOT_CONFIG.internalSecret) {
        return reply.code(401).send({ error: "Untrusted forwarded user header" });
      }
    }
  });

  app.get("/", async () => ({
    service: "apply-copilot-runner",
    status: "healthy",
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
  }));

  app.get("/health", async () => ({
    service: "apply-copilot-runner",
    status: "healthy",
    port: COPILOT_CONFIG.port,
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
    guardrails: {
      dailyCap: COPILOT_CONFIG.dailyCap,
      captchaPolicy: "pause-and-notify-user",
      platforms: ["linkedin-easy-apply", "unstop-direct"],
    },
  }));

  // Generate Chrome Extension Pairing Token for the logged-in user
  app.post("/pair-token", async (req) => {
    const userId = getUserId(req.headers);
    const token = await repo.issuePairingToken(userId);
    return { pairingToken: token };
  });

  // Chrome Extension polls queued items & reports status using X-Pairing-Token
  app.get("/extension/queue", async (req, reply) => {
    const token = req.headers["x-pairing-token"];
    if (typeof token !== "string") {
      return reply.code(401).send({ error: "Missing X-Pairing-Token" });
    }
    const userId = await repo.resolvePairingToken(token);
    if (!userId) {
      return reply.code(401).send({ error: "Invalid pairing token" });
    }
    const list = await repo.listForUser(userId);
    return {
      userId,
      queued: list.filter((a) => a.status === "queued").map(stripInternal),
    };
  });

  app.post<{
    Body: { appId?: string; status?: CopilotStatus; pauseReason?: string };
  }>("/extension/report", async (req, reply) => {
    const token = req.headers["x-pairing-token"];
    if (typeof token !== "string") {
      return reply.code(401).send({ error: "Missing X-Pairing-Token" });
    }
    const userId = await repo.resolvePairingToken(token);
    if (!userId) {
      return reply.code(401).send({ error: "Invalid pairing token" });
    }
    const { appId, status, pauseReason } = req.body || {};
    if (!appId || !status) {
      return reply.code(400).send({ error: "appId and status required" });
    }
    const updated = await repo.updateForUser(userId, appId, {
      status,
      pauseReason,
      updatedAt: `Extension reported ${status} just now`,
    });
    if (!updated) return reply.code(404).send({ error: "Application not found" });
    return { application: stripInternal(updated) };
  });

  app.get("/applications", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repo.listForUser(userId);
    return { applications: list.map(stripInternal) };
  });

  app.post<{
    Body: {
      platform?: CopilotPlatform;
      role?: string;
      company?: string;
      location?: string;
      stipend?: string;
      matchScore?: number;
    };
  }>("/applications", async (req, reply) => {
    const userId = getUserId(req.headers);
    const { role, company } = req.body || {};
    if (!role || !company) {
      return reply.code(400).send({ error: "role and company are required" });
    }
    const created = await repo.addForUser({
      id: `app-${Date.now()}`,
      userId,
      platform: req.body?.platform || "linkedin-easy-apply",
      role,
      company,
      location: req.body?.location || "Remote",
      stipend: req.body?.stipend || "Competitive",
      matchScore: req.body?.matchScore || 86,
      status: "queued",
      updatedAt: "Queued just now",
      screeningQuestions: [
        {
          question: "Are you available for a full-time internship?",
          generatedAnswer: "Yes, available immediately.",
        },
      ],
    });
    return reply.code(201).send({ application: stripInternal(created) });
  });

  app.patch<{
    Params: { id: string };
    Body: {
      screeningQuestions?: { question: string; generatedAnswer: string }[];
    };
  }>("/applications/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const updated = await repo.updateForUser(userId, req.params.id, {
      ...(Array.isArray(req.body?.screeningQuestions)
        ? { screeningQuestions: req.body.screeningQuestions }
        : {}),
    });
    if (!updated) return reply.code(404).send({ error: "Application not found" });
    return { application: stripInternal(updated) };
  });

  app.post<{ Body: { limit?: number } }>("/run-batch", async (req) => {
    const userId = getUserId(req.headers);
    const limit = Math.min(Number(req.body?.limit || 2), COPILOT_CONFIG.dailyCap);
    const list = await repo.listForUser(userId);
    const queued = list.filter((a) => a.status === "queued").slice(0, limit);

    let submittedCount = 0;
    for (const item of queued) {
      await repo.updateForUser(userId, item.id, {
        status: "submitted",
        updatedAt: "Submitted via Copilot just now",
      });
      submittedCount += 1;
    }

    return {
      submittedCount,
      applications: (await repo.listForUser(userId)).map(stripInternal),
    };
  });

  app.post<{ Params: { id: string } }>(
    "/applications/:id/resume",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const updated = await repo.updateForUser(userId, req.params.id, {
        status: "submitted",
        pauseReason: undefined,
        updatedAt: "Verified & submitted just now",
      });
      if (!updated) return reply.code(404).send({ error: "Application not found" });
      return { application: stripInternal(updated) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/applications/:id/skip",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const updated = await repo.updateForUser(userId, req.params.id, {
        status: "skipped",
        updatedAt: "Skipped by user",
      });
      if (!updated) return reply.code(404).send({ error: "Application not found" });
      return { application: stripInternal(updated) };
    }
  );

  return app;
}

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildCopilotApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
