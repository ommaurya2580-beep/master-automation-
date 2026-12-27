import Fastify, { type FastifyInstance } from "fastify";
import { WORKER_CONFIG } from "./config.js";
import { generateValidatedEmailDraft, type DraftEmailInput } from "./ai-writer-p4.js";
import {
  type CadenceQueueName,
  createQueueManager,
  QUEUE_NAMES,
  type QueueManager,
} from "./queues.js";
import { createCentralScheduler } from "./scheduler.js";
import { startConsolidatedWorkers } from "./workers.js";

export function buildWorkerRunnerApp(options?: {
  queueManager?: QueueManager;
  enableScheduler?: boolean;
  enableWorkers?: boolean;
}): {
  app: FastifyInstance;
  qm: QueueManager;
  stopAll: () => Promise<void>;
} {
  const app = Fastify({ logger: false });
  const qm = options?.queueManager || createQueueManager();
  const scheduler =
    options?.enableScheduler !== false && WORKER_CONFIG.schedulerEnabled
      ? createCentralScheduler(qm)
      : null;
  const workerBundle =
    options?.enableWorkers !== false
      ? startConsolidatedWorkers(qm)
      : { workers: [], activeWorkerCount: 0 };

  if (scheduler) {
    scheduler.start();
  }

  app.addHook("preHandler", async (req, reply) => {
    const urlPath = req.url.split("?")[0];
    if (urlPath === "/" || urlPath === "/health") return;
    if (req.headers["x-internal-secret"] !== WORKER_CONFIG.internalSecret) {
      return reply.code(401).send({ error: "Untrusted internal worker request" });
    }
  });

  app.get("/", async () => ({
    service: "cadence-worker-runner",
    status: "healthy",
    redisConfigured: Boolean(WORKER_CONFIG.redisUrl),
    queues: QUEUE_NAMES,
  }));

  app.get("/health", async () => ({
    service: "cadence-worker-runner",
    status: "healthy",
    port: WORKER_CONFIG.port,
    executionMode: qm.executionMode,
    redisConnected: Boolean(qm.redis && qm.redis.status === "ready" && !qm.redisQuotaBlocked),
    redisQuotaBlocked: qm.redisQuotaBlocked,
    activeWorkers: workerBundle.activeWorkerCount,
    schedulerRunning: Boolean(scheduler),
    scheduler: scheduler?.getStatus() || null,
  }));

  app.get("/queues/status", async () => qm.getMetrics());

  app.post<{
    Body: {
      queue?: CadenceQueueName;
      name?: string;
      data?: Record<string, unknown>;
      jobId?: string;
      priority?: number;
      delayMs?: number;
    };
  }>("/enqueue", async (req, reply) => {
    const { queue, name, data, jobId, priority, delayMs } = req.body || {};
    if (!queue || !QUEUE_NAMES.includes(queue)) {
      return reply.code(400).send({ error: "Valid BullMQ queue name is required" });
    }
    const res = await qm.enqueue({
      queue,
      name: name || queue,
      data: data || {},
      jobId,
      priority,
      delayMs,
    });
    return reply.code(202).send({ ok: true, queue, ...res });
  });

  app.post("/scheduler/refresh", async () => {
    if (!scheduler) return { ok: false, error: "Scheduler disabled" };
    const cached = await scheduler.refreshSchedules();
    const tick = await scheduler.tickOnce();
    return { ok: true, ...cached, ...tick };
  });

  app.post<{ Body: DraftEmailInput }>("/ai/draft-email", async (req, reply) => {
    const b = req.body;
    if (!b?.companyName || !b?.roleName || !b?.resumeFileName) {
      return reply
        .code(400)
        .send({ error: "companyName, roleName, and resumeFileName are required" });
    }
    const result = await generateValidatedEmailDraft({
      ...b,
      slmRouterUrl: WORKER_CONFIG.slmRouterUrl,
      internalSecret: WORKER_CONFIG.internalSecret,
    });
    return result;
  });

  async function stopAll() {
    await scheduler?.stop();
    await Promise.all(workerBundle.workers.map((w) => w.close().catch(() => undefined)));
    await qm.close();
    await app.close();
  }

  return { app, qm, stopAll };
}
