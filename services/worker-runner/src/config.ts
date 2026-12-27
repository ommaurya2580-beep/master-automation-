export const WORKER_CONFIG = {
  port: Number(process.env.PORT || process.env.WORKER_PORT || 8006),
  host: process.env.HOST || "0.0.0.0",
  redisUrl: process.env.REDIS_URL || "",
  internalSecret:
    process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
  githubServiceUrl: process.env.GITHUB_SERVICE_URL || "http://127.0.0.1:8002",
  jobsMailUrl: process.env.JOBS_MAIL_URL || "http://127.0.0.1:8003",
  copilotUrl: process.env.COPILOT_URL || "http://127.0.0.1:8004",
  slmRouterUrl: process.env.SLM_ROUTER_URL || "http://127.0.0.1:8005",
  githubDbUrl: process.env.GITHUB_DATABASE_URL || process.env.DATABASE_URL || "",
  jobsDbUrl: process.env.JOBS_DATABASE_URL || process.env.DATABASE_URL || "",
  concurrency: {
    github: Math.max(1, Number(process.env.CONCURRENCY_GITHUB || 2)),
    discovery: Math.max(1, Number(process.env.CONCURRENCY_DISCOVERY || 2)),
    resume: Math.max(1, Number(process.env.CONCURRENCY_RESUME || 1)),
    ai: Math.max(1, Number(process.env.CONCURRENCY_AI || 3)),
    email: Math.max(1, Number(process.env.CONCURRENCY_EMAIL || 2)),
    copilot: Math.max(1, Number(process.env.CONCURRENCY_COPILOT || 2)),
  },
  schedulerEnabled: process.env.CENTRAL_SCHEDULER_ENABLED !== "false",
  // Opt-in for multi-instance Redis BZPOPMIN workers; default false prevents Upstash Free 500K/mo limit exhaustion
  bullmqPollingWorkers: process.env.BULLMQ_POLLING_WORKERS === "true",
  scheduleSyncIntervalMs: Math.max(
    60_000,
    Number(process.env.SCHEDULE_SYNC_INTERVAL_MS || 15 * 60_000)
  ),
};
