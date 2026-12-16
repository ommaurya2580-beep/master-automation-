import path from "node:path";

export const GITHUB_CONFIG = {
  port: Number(process.env.PORT || process.env.GITHUB_SERVICE_PORT || 8002),
  host: process.env.HOST || "0.0.0.0",
  authVaultUrl: process.env.AUTH_VAULT_URL || "http://127.0.0.1:8001",
  slmRouterUrl: process.env.SLM_ROUTER_URL || "http://127.0.0.1:8005",
  internalSecret:
    process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
  dataFile:
    process.env.GITHUB_DATA_FILE ||
    path.join(
      process.env.VERCEL ||
        process.env.VERCEL_ENV ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
        ? "/tmp/cadence-github"
        : path.join(process.cwd(), "data"),
      "repos.json"
    ),
};
