import crypto from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { AUTH_CONFIG } from "./config.js";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskSecret,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyPassword,
  verifyRefreshToken,
} from "./crypto.js";
import { createVaultRepository } from "./pg-store.js";

async function resolveUserIdentity(req: FastifyRequest): Promise<{
  userId: string;
  email: string;
  name: string;
} | null> {
  const forwardedUserId = req.headers["x-user-id"];
  const internalSecret = req.headers["x-internal-secret"];
  if (
    typeof forwardedUserId === "string" &&
    forwardedUserId.trim() &&
    internalSecret === AUTH_CONFIG.internalSecret
  ) {
    const email =
      typeof req.headers["x-user-email"] === "string"
        ? req.headers["x-user-email"]
        : "";
    const name =
      typeof req.headers["x-user-name"] === "string"
        ? req.headers["x-user-name"]
        : "Developer";
    return { userId: forwardedUserId.trim(), email, name };
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    try {
      const claims = await verifyAccessToken(authHeader.slice(7));
      return { userId: claims.sub, email: claims.email, name: claims.name };
    } catch {
      return null;
    }
  }
  return null;
}

export function buildAuthVaultApp(dataFile?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const repo = createVaultRepository(dataFile || AUTH_CONFIG.dataFile);

  app.get("/", async () => ({
    service: "auth-vault-service",
    status: "healthy",
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
  }));

  app.get("/health", async () => ({
    service: "auth-vault-service",
    status: "healthy",
    port: AUTH_CONFIG.port,
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
    crypto: "HS256/Firebase-JWKS + AES-256-GCM",
    timestamp: new Date().toISOString(),
  }));

  app.post<{
    Body: { email?: string; password?: string; name?: string };
  }>("/auth/register", async (req, reply) => {
    const email = (req.body?.email || "").trim().toLowerCase();
    const password = req.body?.password || "";
    const name = (req.body?.name || email.split("@")[0] || "Developer").trim();

    if (!email || password.length < 6) {
      return reply.code(400).send({
        error: "Valid email and password (min 6 chars) are required",
      });
    }

    if (await repo.findUserByEmail(email)) {
      return reply.code(409).send({ error: "User already registered" });
    }

    const user = await repo.createUser({
      id: `usr_${crypto.randomBytes(6).toString("hex")}`,
      email,
      name,
      role: "user",
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });

    const accessToken = await signAccessToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    const refreshToken = await signRefreshToken(user.id);

    return reply.code(201).send({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      accessToken,
      refreshToken,
      expiresIn: AUTH_CONFIG.accessTtl,
    });
  });

  app.post<{
    Body: { email?: string; password?: string };
  }>("/auth/login", async (req, reply) => {
    const email = (req.body?.email || "").trim().toLowerCase();
    const password = req.body?.password || "";
    const user = await repo.findUserByEmail(email);

    if (!user || !verifyPassword(password, user.passwordHash)) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    const accessToken = await signAccessToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    const refreshToken = await signRefreshToken(user.id);

    return {
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      accessToken,
      refreshToken,
      expiresIn: AUTH_CONFIG.accessTtl,
    };
  });

  app.post<{ Body: { refreshToken?: string } }>(
    "/auth/refresh",
    async (req, reply) => {
      const token = req.body?.refreshToken || "";
      try {
        const sub = await verifyRefreshToken(token);
        const user = await repo.findUserById(sub);
        if (!user) {
          return reply.code(401).send({ error: "User no longer exists" });
        }
        const accessToken = await signAccessToken({
          sub: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        });
        return { accessToken, expiresIn: AUTH_CONFIG.accessTtl };
      } catch {
        return reply.code(401).send({ error: "Invalid or expired refresh token" });
      }
    }
  );

  app.get("/auth/verify", async (req, reply) => {
    const identity = await resolveUserIdentity(req);
    if (!identity) {
      return reply.code(401).send({ valid: false, error: "Invalid or missing token" });
    }
    await repo.ensureExternalUser(identity.userId, identity.email, identity.name);
    return {
      valid: true,
      user: {
        id: identity.userId,
        email: identity.email,
        name: identity.name,
        role: "user",
      },
      claims: {
        sub: identity.userId,
        email: identity.email,
        name: identity.name,
        role: "user",
      },
    };
  });

  app.get("/vault/credentials", async (req, reply) => {
    const identity = await resolveUserIdentity(req);
    if (!identity) return reply.code(401).send({ error: "Unauthorized" });
    await repo.ensureExternalUser(identity.userId, identity.email, identity.name);
    return { credentials: await repo.listCredentials(identity.userId) };
  });

  app.post<{
    Body: {
      id?: string;
      provider?: string;
      label?: string;
      secret?: string;
      scopes?: string[];
    };
  }>("/vault/credentials", async (req, reply) => {
    const identity = await resolveUserIdentity(req);
    if (!identity) return reply.code(401).send({ error: "Unauthorized" });
    await repo.ensureExternalUser(identity.userId, identity.email, identity.name);

    const { id, provider, label, secret, scopes } = req.body || {};
    if (!id || !provider || !secret) {
      return reply
        .code(400)
        .send({ error: "id, provider, and secret are required" });
    }

    const updated = await repo.upsertCredential({
      id,
      userId: identity.userId,
      provider,
      label: label || provider,
      connected: true,
      maskedValue: maskSecret(secret),
      lastVerified: `Verified at ${new Date().toISOString().slice(11, 19)} UTC`,
      scopes: Array.isArray(scopes) ? scopes : ["default"],
      encryptedSecret: encryptSecret(secret),
    });

    return reply.code(200).send({ credential: updated });
  });

  app.delete<{ Params: { id: string } }>(
    "/vault/credentials/:id",
    async (req, reply) => {
      const identity = await resolveUserIdentity(req);
      if (!identity) return reply.code(401).send({ error: "Unauthorized" });
      const ok = await repo.disconnectCredential(identity.userId, req.params.id);
      if (!ok) return reply.code(404).send({ error: "Credential not found" });
      return { disconnected: true, id: req.params.id };
    }
  );

  // Internal mesh-only endpoints for downstream microservices & cron
  app.get("/vault/internal/users", async (req, reply) => {
    if (req.headers["x-internal-secret"] !== AUTH_CONFIG.internalSecret) {
      return reply.code(403).send({ error: "Forbidden internal call" });
    }
    return { userIds: await repo.listAllUserIds() };
  });

  app.post<{
    Body: {
      userId?: string;
      id?: string;
      provider?: string;
      label?: string;
      secret?: string;
      scopes?: string[];
    };
  }>("/vault/internal/upsert-oauth", async (req, reply) => {
    if (req.headers["x-internal-secret"] !== AUTH_CONFIG.internalSecret) {
      return reply.code(403).send({ error: "Forbidden internal call" });
    }
    const { userId, id, provider, label, secret, scopes } = req.body || {};
    if (!userId || !id || !provider || !secret) {
      return reply.code(400).send({ error: "Missing OAuth vault fields" });
    }
    await repo.ensureExternalUser(userId, `${userId}@oauth.user`, label || "User");
    const updated = await repo.upsertCredential({
      id,
      userId,
      provider,
      label: label || provider,
      connected: true,
      maskedValue: maskSecret(secret),
      lastVerified: `OAuth connected at ${new Date().toISOString().slice(11, 19)} UTC`,
      scopes: Array.isArray(scopes) ? scopes : ["oauth"],
      encryptedSecret: encryptSecret(secret),
    });
    return { credential: updated };
  });

  app.post<{ Body: { userId?: string; credId?: string } }>(
    "/vault/internal/decrypt",
    async (req, reply) => {
      const secretHeader = req.headers["x-internal-secret"];
      if (secretHeader !== AUTH_CONFIG.internalSecret) {
        return reply.code(403).send({ error: "Forbidden internal call" });
      }
      const { userId, credId } = req.body || {};
      if (!userId || !credId) {
        return reply.code(400).send({ error: "userId and credId required" });
      }
      const record = await repo.findRawCredential(userId, credId);
      if (!record || !record.connected) {
        return reply.code(404).send({ error: "Connected credential not found" });
      }
      try {
        return {
          id: record.id,
          provider: record.provider,
          plaintext: decryptSecret(record.encryptedSecret),
        };
      } catch {
        return reply.code(409).send({
          error:
            "Credential could not be decrypted with current VAULT_MASTER_KEY; reconnect provider.",
        });
      }
    }
  );

  app.post<{ Body: { userId?: string; credId?: string } }>(
    "/vault/internal/disconnect",
    async (req, reply) => {
      if (req.headers["x-internal-secret"] !== AUTH_CONFIG.internalSecret) {
        return reply.code(403).send({ error: "Forbidden internal call" });
      }
      const { userId, credId } = req.body || {};
      if (!userId || !credId) {
        return reply.code(400).send({ error: "userId and credId required" });
      }
      const ok = await repo.disconnectCredential(userId, credId);
      return { disconnected: ok, id: credId };
    }
  );

  return app;
}

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildAuthVaultApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
