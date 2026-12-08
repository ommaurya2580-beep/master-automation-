import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require(
  path.join(process.cwd(), "services", "auth-vault", "node_modules", "pg")
);

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error(
    "Missing DATABASE_URL. Example:\n  $env:DATABASE_URL='postgres://avnadmin:PASSWORD@pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760/defaultdb?sslmode=require'; npm run db:init"
  );
  process.exit(1);
}

let safeConn = databaseUrl;
try {
  const parsed = new URL(databaseUrl);
  if (parsed.searchParams.get("sslmode") === "require") {
    parsed.searchParams.delete("sslmode");
    safeConn = parsed.toString();
  }
} catch {
  // Keep original connection string
}

const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
const isLocal =
  databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

const pool = new pg.Pool({
  connectionString: safeConn,
  ssl: isLocal
    ? false
    : caCert
      ? { rejectUnauthorized: true, ca: caCert }
      : { rejectUnauthorized: false },
  max: 1,
  connectionTimeoutMillis: 10_000,
});

async function main() {
  const schemaPath = path.join(process.cwd(), "db", "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);

  const tables = [
    "users",
    "vault_credentials",
    "managed_repos",
    "role_profiles",
    "internship_opportunities",
    "copilot_applications",
    "copilot_pairing_tokens",
  ];

  console.log("Aiven PostgreSQL connected and db/schema.sql applied:");
  for (const tbl of tables) {
    const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${tbl}`);
    console.log(`  - ${tbl}: ${res.rows[0].cnt} rows`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error("Failed to initialize Aiven PostgreSQL:", err.message);
  process.exit(1);
});
