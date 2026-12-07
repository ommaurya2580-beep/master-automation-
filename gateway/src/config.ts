const DEV_JWT_SECRET = "cadence_dev_jwt_secret_change_in_prod_32b";

export const GATEWAY_CONFIG = {
  port: Number(process.env.GATEWAY_PORT || 8000),
  host: process.env.HOST || "0.0.0.0",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  jwtSecret: new TextEncoder().encode(process.env.JWT_SECRET || DEV_JWT_SECRET),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 120),
  rateLimitWindowMs: 60_000,
  services: {
    authVault: process.env.AUTH_VAULT_URL || "http://127.0.0.1:8001",
    github: process.env.GITHUB_SERVICE_URL || "http://127.0.0.1:8002",
    jobsMail: process.env.JOBS_MAIL_URL || "http://127.0.0.1:8003",
    copilot: process.env.COPILOT_URL || "http://127.0.0.1:8004",
    slm: process.env.SLM_URL || "http://127.0.0.1:11434",
  },
};
