import pg from "pg";
import {
  type EncryptedBlob,
  encryptSecret,
  hashPassword,
  maskSecret,
} from "./crypto.js";
import { type StoredCredential, type StoredUser, VaultStore } from "./store.js";

const { Pool } = pg;

export interface IVaultRepo {
  findUserByEmail(email: string): Promise<StoredUser | undefined>;
  findUserById(id: string): Promise<StoredUser | undefined>;
  ensureExternalUser(id: string, email: string, name: string): Promise<void>;
  listAllUserIds(): Promise<string[]>;
  createUser(user: StoredUser): Promise<StoredUser>;
  listCredentials(
    userId: string
  ): Promise<Omit<StoredCredential, "encryptedSecret">[]>;
  upsertCredential(
    cred: StoredCredential
  ): Promise<Omit<StoredCredential, "encryptedSecret">>;
  disconnectCredential(userId: string, credId: string): Promise<boolean>;
  findRawCredential(
    userId: string,
    credId: string
  ): Promise<StoredCredential | undefined>;
}

const DEFAULT_PROVIDERS = [
  {
    id: "cred-gh",
    provider: "GitHub OAuth / PAT",
    label: "Not connected",
    scopes: ["repo", "workflow", "read:user"],
  },
  {
    id: "cred-gmail",
    provider: "Gmail API (OAuth2 / SMTP)",
    label: "Not connected",
    scopes: ["gmail.send", "gmail.readonly"],
  },
  {
    id: "cred-li",
    provider: "LinkedIn Chrome Extension",
    label: "Pair browser session",
    scopes: ["easy-apply-copilot", "captcha-pause-guard"],
  },
  {
    id: "cred-unstop",
    provider: "Unstop Chrome Extension",
    label: "Pair browser session",
    scopes: ["internships.read", "assisted-apply"],
  },
];

export function createVaultRepository(dataFile: string): IVaultRepo {
  const databaseUrl = process.env.AUTH_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new VaultStore(dataFile);
    return {
      async findUserByEmail(email) {
        return jsonStore.findUserByEmail(email);
      },
      async findUserById(id) {
        return jsonStore.findUserById(id);
      },
      async ensureExternalUser(id, email, name) {
        const isSynthetic =
          !email ||
          email.endsWith("@oauth.user") ||
          email.endsWith("@firebase.user") ||
          email.endsWith("@firebase.local");
        const existing = jsonStore.findUserById(id);
        if (existing) {
          return;
        }
        const safeEmail =
          !isSynthetic && !jsonStore.findUserByEmail(email)
            ? email
            : `${id}@firebase.local`;
        jsonStore.createUser({
          id,
          email: safeEmail,
          name: name || "Developer",
          role: "user",
          passwordHash: hashPassword(id + "_firebase_external"),
          createdAt: new Date().toISOString(),
        });
      },
      async listAllUserIds() {
        return jsonStore.listUserIds();
      },
      async createUser(user) {
        return jsonStore.createUser(user);
      },
      async listCredentials(userId) {
        const list = jsonStore.listCredentials(userId);
        if (list.length === 0) {
          for (const def of DEFAULT_PROVIDERS) {
            jsonStore.upsertCredential({
              id: def.id,
              userId,
              provider: def.provider,
              label: def.label,
              connected: false,
              maskedValue: maskSecret("not_configured"),
              lastVerified: "Not configured yet",
              scopes: def.scopes,
              encryptedSecret: encryptSecret("not_configured"),
            });
          }
          return jsonStore.listCredentials(userId);
        }
        return list;
      },
      async upsertCredential(cred) {
        return jsonStore.upsertCredential(cred);
      },
      async disconnectCredential(userId, credId) {
        return jsonStore.disconnectCredential(userId, credId);
      },
      async findRawCredential(userId, credId) {
        return jsonStore.findRawCredential(userId, credId);
      },
    };
  }

  let safeConn = databaseUrl;
  try {
    const parsedUrl = new URL(databaseUrl);
    if (parsedUrl.searchParams.get("sslmode") === "require") {
      parsedUrl.searchParams.delete("sslmode");
      safeConn = parsedUrl.toString();
    }
  } catch {
    // Keep original connection string if not standard URL
  }
  const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
  const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

  const pool = new Pool({
    connectionString: safeConn,
    ssl: isLocal
      ? false
      : caCert
        ? { rejectUnauthorized: true, ca: caCert }
        : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 1 : 3)),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
  });
  pool.on("error", () => {});

  let initPromise: Promise<void> | null = null;
  async function ensureSchema() {
    if (process.env.SKIP_RUNTIME_SCHEMA === "true") return;
    if (!initPromise) {
      initPromise = pool
        .query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        password_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS vault_credentials (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        label TEXT NOT NULL,
        connected BOOLEAN NOT NULL DEFAULT FALSE,
        masked_value TEXT NOT NULL,
        last_verified TEXT NOT NULL,
        scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
        encrypted_secret JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, id)
      );
    `)
        .then(() => undefined)
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    return initPromise;
  }

  async function seedUserDefaults(userId: string) {
    for (const def of DEFAULT_PROVIDERS) {
      await pool.query(
        `INSERT INTO vault_credentials (id, user_id, provider, label, connected, masked_value, last_verified, scopes, encrypted_secret)
         VALUES ($1, $2, $3, $4, FALSE, $5, $6, $7::jsonb, $8::jsonb)
         ON CONFLICT (user_id, id) DO NOTHING`,
        [
          def.id,
          userId,
          def.provider,
          def.label,
          maskSecret("not_configured"),
          "Not configured yet",
          JSON.stringify(def.scopes),
          JSON.stringify(encryptSecret("not_configured")),
        ]
      );
    }
  }

  return {
    async findUserByEmail(email) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT id, email, name, role, password_hash AS "passwordHash", created_at AS "createdAt" FROM users WHERE LOWER(email) = LOWER($1)`,
        [email]
      );
      return res.rows[0] as StoredUser | undefined;
    },
    async findUserById(id) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT id, email, name, role, password_hash AS "passwordHash", created_at AS "createdAt" FROM users WHERE id = $1`,
        [id]
      );
      return res.rows[0] as StoredUser | undefined;
    },
    async ensureExternalUser(id, email, name) {
      await ensureSchema();
      const isSynthetic =
        !email ||
        email.endsWith("@oauth.user") ||
        email.endsWith("@firebase.user") ||
        email.endsWith("@firebase.local");

      const byId = await pool.query(`SELECT id, email, name FROM users WHERE id = $1`, [id]);
      if (byId.rows.length > 0) {
        const current = byId.rows[0] as { id: string; email: string; name: string };
        const currentIsSynthetic =
          current.email.endsWith("@oauth.user") ||
          current.email.endsWith("@firebase.user") ||
          current.email.endsWith("@firebase.local");
        const nextEmail = !isSynthetic && currentIsSynthetic ? email : current.email;
        const nextName =
          name && (!current.name || current.name === "Developer" || current.name === "User")
            ? name
            : current.name;

        if (nextEmail !== current.email || nextName !== current.name) {
          const emailTaken =
            nextEmail !== current.email
              ? (await pool.query(`SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2`, [nextEmail, id])).rows.length > 0
              : false;
          await pool.query(`UPDATE users SET email = $2, name = $3 WHERE id = $1`, [
            id,
            emailTaken ? current.email : nextEmail,
            nextName || "Developer",
          ]);
        }
        await seedUserDefaults(id);
        return;
      }

      let safeEmail = isSynthetic ? `${id}@firebase.local` : email;
      const emailOwner = await pool.query(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`,
        [safeEmail]
      );
      if (emailOwner.rows.length > 0) {
        safeEmail = `${id}@firebase.local`;
      }

      await pool.query(
        `INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, 'user')
         ON CONFLICT (id) DO NOTHING`,
        [id, safeEmail, name || "Developer"]
      );
      await seedUserDefaults(id);
    },
    async listAllUserIds() {
      await ensureSchema();
      const res = await pool.query(`SELECT id FROM users`);
      return res.rows.map((r) => String(r.id));
    },
    async createUser(user) {
      await ensureSchema();
      await pool.query(
        `INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.id, user.email, user.name, user.role, user.passwordHash, user.createdAt]
      );
      await seedUserDefaults(user.id);
      return user;
    },
    async listCredentials(userId) {
      await ensureSchema();
      await seedUserDefaults(userId);
      const res = await pool.query(
        `SELECT id, user_id AS "userId", provider, label, connected, masked_value AS "maskedValue", last_verified AS "lastVerified", scopes
         FROM vault_credentials WHERE user_id = $1 ORDER BY id`,
        [userId]
      );
      return res.rows as Omit<StoredCredential, "encryptedSecret">[];
    },
    async upsertCredential(cred) {
      await ensureSchema();
      await pool.query(
        `INSERT INTO vault_credentials (id, user_id, provider, label, connected, masked_value, last_verified, scopes, encrypted_secret, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, NOW())
         ON CONFLICT (user_id, id) DO UPDATE SET
           provider = EXCLUDED.provider,
           label = EXCLUDED.label,
           connected = EXCLUDED.connected,
           masked_value = EXCLUDED.masked_value,
           last_verified = EXCLUDED.last_verified,
           scopes = EXCLUDED.scopes,
           encrypted_secret = EXCLUDED.encrypted_secret,
           updated_at = NOW()`,
        [
          cred.id,
          cred.userId,
          cred.provider,
          cred.label,
          cred.connected,
          cred.maskedValue,
          cred.lastVerified,
          JSON.stringify(cred.scopes),
          JSON.stringify(cred.encryptedSecret),
        ]
      );
      const { encryptedSecret: _omit, ...publicFields } = cred;
      return publicFields;
    },
    async disconnectCredential(userId, credId) {
      await ensureSchema();
      const res = await pool.query(
        `UPDATE vault_credentials SET connected = FALSE, last_verified = 'Disconnected', updated_at = NOW()
         WHERE user_id = $1 AND id = $2`,
        [userId, credId]
      );
      return (res.rowCount || 0) > 0;
    },
    async findRawCredential(userId, credId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT id, user_id AS "userId", provider, label, connected, masked_value AS "maskedValue", last_verified AS "lastVerified", scopes, encrypted_secret AS "encryptedSecret"
         FROM vault_credentials WHERE user_id = $1 AND id = $2`,
        [userId, credId]
      );
      const row = res.rows[0];
      if (!row) return undefined;
      return {
        ...row,
        encryptedSecret: row.encryptedSecret as EncryptedBlob,
      } as StoredCredential;
    },
  };
}
