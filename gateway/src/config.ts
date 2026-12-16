const DEV_JWT_SECRET = "cadence_dev_jwt_secret_change_in_prod_32b";

if (
  process.env.VERCEL_ENV === "production" &&
  (!process.env.JWT_SECRET || !process.env.INTERNAL_MESH_SECRET)
) {
  throw new Error(
    "Missing critical production secrets: JWT_SECRET and INTERNAL_MESH_SECRET must be set."
  );
}

export const GATEWAY_CONFIG = {
  port: Number(process.env.PORT || process.env.GATEWAY_PORT || 8000),
  host: process.env.HOST || "0.0.0.0",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  jwtSecret: new TextEncoder().encode(process.env.JWT_SECRET || DEV_JWT_SECRET),
  firebaseProjectId:
    process.env.FIREBASE_PROJECT_ID ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    "",
  cronSecret: process.env.CRON_SECRET || "cadence_dev_cron_secret",
  internalSecret:
    process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 120),
  rateLimitWindowMs: 60_000,
  services: {
    authVault: process.env.AUTH_VAULT_URL || "http://127.0.0.1:8001",
    github: process.env.GITHUB_SERVICE_URL || "http://127.0.0.1:8002",
    jobsMail: process.env.JOBS_MAIL_URL || "http://127.0.0.1:8003",
    copilot: process.env.COPILOT_URL || "http://127.0.0.1:8004",
    slm: process.env.SLM_URL || "http://127.0.0.1:8005",
  },
};
