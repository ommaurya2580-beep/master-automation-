import path from "node:path";

export const JOBS_CONFIG = {
  port: Number(process.env.PORT || process.env.JOBS_MAIL_PORT || 8003),
  host: process.env.HOST || "0.0.0.0",
  authVaultUrl: process.env.AUTH_VAULT_URL || "http://127.0.0.1:8001",
  slmRouterUrl: process.env.SLM_ROUTER_URL || "http://127.0.0.1:8005",
  internalSecret:
    process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
  allowOutboxSimulation:
    process.env.ALLOW_OUTBOX_SIMULATION === "true" ||
    (!process.env.RENDER && process.env.NODE_ENV !== "production"),
  dataDir:
    process.env.JOBS_DATA_DIR ||
    (process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
      ? "/tmp/cadence-jobs"
      : path.join(process.cwd(), "data")),
};
