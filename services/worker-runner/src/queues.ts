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

export type DirectJobExecutor = (
  queue: CadenceQueueName,
  job: { id: string; name: string; data: Record<string, unknown>; attemptsMade: number }
) => Promise<Record<string, unknown>>;

export type JobExhaustedListener = (entry: DlqEntry) => void;

export function isRedisQuotaOrBlockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return /max requests limit|quota|OOM command|READONLY|NOPERM/i.test(msg);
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
  redisQuotaBlocked: boolean;
  lastRedisError: string | null;
  executionMode: "in-process-durable" | "bullmq" | "quota-fallback";
  setDirectExecutor(
    executor: DirectJobExecutor,
    concurrencyOverrides?: Partial<Record<CadenceQueueName, number>>
  ): void;
  onJobExhausted(listener: JobExhaustedListener): void;
  enqueue(params: {
    queue: CadenceQueueName;
    name: string;
    data: Record<string, unknown>;
    jobId?: string;
    priority?: number;
    delayMs?: number;
  }): Promise<{ mode: "bullmq" | "in-process" | "memory-fallback"; jobId: string }>;
  recordDlq(entry: DlqEntry): Promise<void>;
  getMetrics(): Promise<{
    redisConnected: boolean;
    redisQuotaBlocked: boolean;
    lastRedisError: string | null;
    executionMode: "in-process-durable" | "bullmq" | "quota-fallback";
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
  let redisQuotaBlocked = false;
  let lastRedisError: string | null = null;
  let quotaLogged = false;
  let directExecutor: DirectJobExecutor | null = null;
  const exhaustedListeners: JobExhaustedListener[] = [];

  interface LocalTask {
    id: string;
    name: string;
    data: Record<string, unknown>;
    attemptsMade: number;
    maxAttempts: number;
    baseDelayMs: number;
  }

  const localPending = new Map<CadenceQueueName, LocalTask[]>();
  const localActive = new Map<CadenceQueueName, number>();
  const localDelayed = new Map<CadenceQueueName, number>();
  const localFailed = new Map<CadenceQueueName, number>();
  const localConcurrency = new Map<CadenceQueueName, number>();
  const activeTimers = new Set<NodeJS.Timeout>();
  const knownJobIds = new Map<string, number>();
  let closed = false;

  for (const qName of QUEUE_NAMES) {
    localPending.set(qName, []);
    localActive.set(qName, 0);
    localDelayed.set(qName, 0);
    localFailed.set(qName, 0);
    localConcurrency.set(qName, 2);
  }

  function pruneKnownJobIds() {
    const cutoff = Date.now() - 3 * 3600_000;
    for (const [k, ts] of knownJobIds) {
      if (ts < cutoff) knownJobIds.delete(k);
    }
  }

  function drainLocalQueue(qName: CadenceQueueName) {
    if (closed || !directExecutor) return;
    const pending = localPending.get(qName);
    if (!pending || pending.length === 0) return;
    const limit = localConcurrency.get(qName) || 1;
    let active = localActive.get(qName) || 0;

    while (active < limit && pending.length > 0) {
      const task = pending.shift()!;
      active += 1;
      localActive.set(qName, active);

      void directExecutor(qName, {
        id: task.id,
        name: task.name,
        data: task.data,
        attemptsMade: task.attemptsMade,
      })
        .catch(async (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          const nextAttempt = task.attemptsMade + 1;
          if (!closed && nextAttempt < task.maxAttempts) {
            const backoffDelay = task.baseDelayMs * Math.pow(2, task.attemptsMade);
            localDelayed.set(qName, (localDelayed.get(qName) || 0) + 1);
            const timer = setTimeout(() => {
              activeTimers.delete(timer);
              localDelayed.set(qName, Math.max(0, (localDelayed.get(qName) || 0) - 1));
              if (!closed) {
                localPending.get(qName)?.push({ ...task, attemptsMade: nextAttempt });
                drainLocalQueue(qName);
              }
            }, backoffDelay);
            activeTimers.add(timer);
            return;
          }
          localFailed.set(qName, (localFailed.get(qName) || 0) + 1);
          knownJobIds.delete(task.id);
          const dlqEntry: DlqEntry = {
            queue: qName,
            jobId: task.id,
            userId: String(task.data.userId || ""),
            error: msg,
            failedAt: new Date().toISOString(),
            payload: task.data,
          };
          await recordDlqInternal(dlqEntry);
          for (const listener of exhaustedListeners) {
            try {
              listener(dlqEntry);
            } catch {
              // ignore listener error
            }
          }
        })
        .finally(() => {
          localActive.set(qName, Math.max(0, (localActive.get(qName) || 1) - 1));
          drainLocalQueue(qName);
        });
    }
  }

  async function recordDlqInternal(entry: DlqEntry) {
    dlqBuffer.unshift(entry);
    if (dlqBuffer.length > 100) dlqBuffer.length = 100;
    if (redis && WORKER_CONFIG.bullmqPollingWorkers && !redisQuotaBlocked) {
      await redis
        .lpush("cadence:dlq", JSON.stringify(entry))
        .then(() => redis!.ltrim("cadence:dlq", 0, 199))
        .catch((err) => {
          if (isRedisQuotaOrBlockError(err)) {
            redisQuotaBlocked = true;
            lastRedisError = err instanceof Error ? err.message : String(err);
          }
        });
    }
  }

  if (redisUrl && WORKER_CONFIG.bullmqPollingWorkers) {
    redis = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
    });
    redis.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      lastRedisError = msg;
      if (isRedisQuotaOrBlockError(err)) {
        redisQuotaBlocked = true;
        if (!quotaLogged) {
          quotaLogged = true;
          console.error("[queues] Redis quota/block detected; switching to in-process durable queue:", msg);
        }
      }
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
    get redisQuotaBlocked() {
      return redisQuotaBlocked;
    },
    get lastRedisError() {
      return lastRedisError;
    },
    get executionMode() {
      if (redisQuotaBlocked) return "quota-fallback" as const;
      return WORKER_CONFIG.bullmqPollingWorkers && redis ? "bullmq" as const : "in-process-durable" as const;
    },
    setDirectExecutor(executor, concurrencyOverrides) {
      directExecutor = executor;
      if (concurrencyOverrides) {
        for (const [qName, limit] of Object.entries(concurrencyOverrides)) {
          if (limit && limit > 0) {
            localConcurrency.set(qName as CadenceQueueName, limit);
          }
        }
      }
      for (const qName of QUEUE_NAMES) {
        drainLocalQueue(qName);
      }
    },
    onJobExhausted(listener) {
      exhaustedListeners.push(listener);
    },
    async enqueue({ queue, name, data, jobId, priority, delayMs }) {
      const q = queues.get(queue);
      const rawId =
        jobId || `${queue}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      // BullMQ strictly forbids ':' in custom job IDs
      const id = rawId.replace(/[:\s]+/g, "_");
      if (q && WORKER_CONFIG.bullmqPollingWorkers && !redisQuotaBlocked) {
        try {
          const job = await q.add(name, data, {
            jobId: id,
            priority,
            delay: delayMs,
          });
          return { mode: "bullmq", jobId: String(job.id || id) };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          lastRedisError = msg;
          if (isRedisQuotaOrBlockError(err)) {
            redisQuotaBlocked = true;
          }
          console.error(`[queues] BullMQ enqueue failed (${queue}); using in-process fallback:`, msg);
        }
      }

      if (!directExecutor) {
        return { mode: "memory-fallback", jobId: id };
      }

      if (knownJobIds.size > 4000) pruneKnownJobIds();
      if (jobId && knownJobIds.has(id)) {
        return { mode: "in-process", jobId: id };
      }
      knownJobIds.set(id, Date.now());

      const opts = DEFAULT_JOB_OPTS[queue];
      const maxAttempts = Number(opts.attempts || 2);
      const baseDelayMs =
        typeof opts.backoff === "object" && opts.backoff && "delay" in opts.backoff
          ? Number(opts.backoff.delay || 15_000)
          : 15_000;
      const task: LocalTask = {
        id,
        name,
        data,
        attemptsMade: 0,
        maxAttempts,
        baseDelayMs,
      };

      const safeDelay = Math.max(0, Number(delayMs || 0));
      if (safeDelay > 0) {
        localDelayed.set(queue, (localDelayed.get(queue) || 0) + 1);
        const timer = setTimeout(() => {
          activeTimers.delete(timer);
          localDelayed.set(queue, Math.max(0, (localDelayed.get(queue) || 0) - 1));
          if (!closed) {
            localPending.get(queue)?.push(task);
            drainLocalQueue(queue);
          }
        }, safeDelay);
        activeTimers.add(timer);
      } else {
        localPending.get(queue)?.push(task);
        drainLocalQueue(queue);
      }

      return { mode: "in-process", jobId: id };
    },
    async recordDlq(entry) {
      await recordDlqInternal(entry);
    },
    async getMetrics() {
      const list = [];
      const useBullMqMetrics = Boolean(
        WORKER_CONFIG.bullmqPollingWorkers && redis && !redisQuotaBlocked
      );
      for (const qName of QUEUE_NAMES) {
        const q = queues.get(qName);
        if (q && useBullMqMetrics) {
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
          } catch (err) {
            if (isRedisQuotaOrBlockError(err)) {
              redisQuotaBlocked = true;
              lastRedisError = err instanceof Error ? err.message : String(err);
            }
          }
        }
        list.push({
          name: qName,
          waiting: localPending.get(qName)?.length || 0,
          active: localActive.get(qName) || 0,
          failed: localFailed.get(qName) || 0,
          delayed: localDelayed.get(qName) || 0,
        });
      }
      return {
        redisConnected: Boolean(redis && redis.status === "ready" && !redisQuotaBlocked),
        redisQuotaBlocked,
        lastRedisError,
        executionMode: this.executionMode,
        queues: list,
        dlqCount: dlqBuffer.length,
        recentDlq: dlqBuffer.slice(0, 15),
      };
    },
    async close() {
      closed = true;
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
      for (const q of queues.values()) {
        await q.close().catch(() => undefined);
      }
      if (redis) {
        await redis.quit().catch(() => undefined);
      }
    },
  };
}
