import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { Redis } from "ioredis";
import { WORKER_CONFIG } from "./config.js";

export const QUEUE_NAMES = [
  "github-maintenance",
  "job-discovery",
  "email-outreach",
  "resume-processing",
  "ai-processing",
  "copilot-tasks",
] as const;

export type CadenceQueueName = (typeof QUEUE_NAMES)[number];

export interface DlqEntry {
  queue: CadenceQueueName;
  jobId: string;
  userId: string;
  error: string;
  failedAt: string;
  payload: Record<string, unknown>;
}

const DEFAULT_JOB_OPTS: Record<CadenceQueueName, JobsOptions> = {
  "github-maintenance": {
    attempts: 3,
    backoff: { type: "exponential", delay: 30_000 },
    removeOnComplete: 200,
    removeOnFail: 100,
  },
  "job-discovery": {
    attempts: 2,
    backoff: { type: "exponential", delay: 60_000 },
    removeOnComplete: 100,
    removeOnFail: 100,
  },
  "email-outreach": {
    attempts: 2,
    backoff: { type: "exponential", delay: 45_000 },
    removeOnComplete: 500,
    removeOnFail: 200,
  },
  "resume-processing": {
    attempts: 3,
    backoff: { type: "exponential", delay: 15_000 },
    removeOnComplete: 150,
    removeOnFail: 100,
  },
  "ai-processing": {
    attempts: 4,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: 300,
    removeOnFail: 100,
  },
  "copilot-tasks": {
    attempts: 3,
    backoff: { type: "exponential", delay: 15_000 },
    removeOnComplete: 200,
    removeOnFail: 100,
  },
};

export interface QueueManager {
  redis: Redis | null;
  queues: Map<CadenceQueueName, Queue>;
  dlqBuffer: DlqEntry[];
  enqueue(params: {
    queue: CadenceQueueName;
    name: string;
    data: Record<string, unknown>;
    jobId?: string;
    priority?: number;
    delayMs?: number;
  }): Promise<{ mode: "bullmq" | "memory-fallback"; jobId: string }>;
  recordDlq(entry: DlqEntry): Promise<void>;
  getMetrics(): Promise<{
    redisConnected: boolean;
    queues: { name: CadenceQueueName; waiting: number; active: number; failed: number; delayed: number }[];
    dlqCount: number;
    recentDlq: DlqEntry[];
  }>;
  close(): Promise<void>;
}

export function createQueueManager(redisUrl = WORKER_CONFIG.redisUrl): QueueManager {
  const dlqBuffer: DlqEntry[] = [];
  const queues = new Map<CadenceQueueName, Queue>();
  let redis: Redis | null = null;

  if (redisUrl) {
    redis = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
    });
    redis.on("error", () => {
      // Errors surfaced gracefully via readiness metrics without crashing process
    });
    const connection = redis as unknown as ConnectionOptions;
    for (const qName of QUEUE_NAMES) {
      queues.set(
        qName,
        new Queue(qName, {
          connection,
          defaultJobOptions: DEFAULT_JOB_OPTS[qName],
        })
      );
    }
  }

  return {
    redis,
    queues,
    dlqBuffer,
    async enqueue({ queue, name, data, jobId, priority, delayMs }) {
      const q = queues.get(queue);
      const rawId =
        jobId || `${queue}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      // BullMQ strictly forbids ':' in custom job IDs
      const id = rawId.replace(/[:\s]+/g, "_");
      if (q) {
        const job = await q.add(name, data, {
          jobId: id,
          priority,
          delay: delayMs,
        });
        return { mode: "bullmq", jobId: String(job.id || id) };
      }
      return { mode: "memory-fallback", jobId: id };
    },
    async recordDlq(entry) {
      dlqBuffer.unshift(entry);
      if (dlqBuffer.length > 100) dlqBuffer.length = 100;
      if (redis) {
        await redis
          .lpush("cadence:dlq", JSON.stringify(entry))
          .then(() => redis!.ltrim("cadence:dlq", 0, 199))
          .catch(() => undefined);
      }
    },
    async getMetrics() {
      const list = [];
      for (const qName of QUEUE_NAMES) {
        const q = queues.get(qName);
        if (q) {
          try {
            const counts = await q.getJobCounts(
              "waiting",
              "active",
              "failed",
              "delayed"
            );
            list.push({
              name: qName,
              waiting: counts.waiting || 0,
              active: counts.active || 0,
              failed: counts.failed || 0,
              delayed: counts.delayed || 0,
            });
            continue;
          } catch {
            // Fall through on transient disconnect
          }
        }
        list.push({ name: qName, waiting: 0, active: 0, failed: 0, delayed: 0 });
      }
      return {
        redisConnected: Boolean(redis && redis.status === "ready"),
        queues: list,
        dlqCount: dlqBuffer.length,
        recentDlq: dlqBuffer.slice(0, 15),
      };
    },
    async close() {
      for (const q of queues.values()) {
        await q.close().catch(() => undefined);
      }
      if (redis) {
        await redis.quit().catch(() => undefined);
      }
    },
  };
}
