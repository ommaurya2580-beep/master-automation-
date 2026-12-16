import crypto from "node:crypto";
import path from "node:path";

const DEV_JWT_SECRET = "cadence_dev_jwt_secret_change_in_prod_32b";
const DEV_REFRESH_SECRET = "cadence_dev_refresh_secret_change_in_prod";
const DEV_VAULT_KEY = "cadence_dev_aes256_master_key_change_in_prod";
const DEV_INTERNAL_SECRET = "cadence_internal_mesh_secret_v1";

if (
  process.env.VERCEL_ENV === "production" &&
  (!process.env.JWT_SECRET ||
    !process.env.VAULT_MASTER_KEY ||
    !process.env.INTERNAL_MESH_SECRET)
) {
  throw new Error(
    "Missing critical production Vault secrets: JWT_SECRET, VAULT_MASTER_KEY, INTERNAL_MESH_SECRET."
  );
}

export const AUTH_CONFIG = {
  port: Number(process.env.PORT || process.env.AUTH_VAULT_PORT || 8001),
  host: process.env.HOST || "0.0.0.0",
  jwtSecret: new TextEncoder().encode(process.env.JWT_SECRET || DEV_JWT_SECRET),
  refreshSecret: new TextEncoder().encode(
    process.env.JWT_REFRESH_SECRET || DEV_REFRESH_SECRET
  ),
  accessTtl: process.env.JWT_ACCESS_TTL || "24h",
  refreshTtl: process.env.JWT_REFRESH_TTL || "7d",
  vaultKey: crypto
    .createHash("sha256")
    .update(process.env.VAULT_MASTER_KEY || DEV_VAULT_KEY)
    .digest(),
  internalSecret: process.env.INTERNAL_MESH_SECRET || DEV_INTERNAL_SECRET,
  dataFile:
    process.env.VAULT_DATA_FILE ||
    path.join(
      process.env.VERCEL ||
        process.env.VERCEL_ENV ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
        ? "/tmp/cadence-vault"
        : path.join(process.cwd(), "data"),
      "auth-vault.json"
    ),
};
