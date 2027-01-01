import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { JOBS_CONFIG } from "./config.js";
import {
  crawlOfficialCareerUrl,
  crawlPublicStartupFeeds,
  matchBestRoleProfile,
  runAutonomousDiscoveryPipeline,
} from "./crawler.js";
import {
  verifyContactEmail,
  isRiskyOutreachAddress,
} from "./contact-verifier.js";
import { cleanAtomicSkills } from "./matching-engine.js";
import { normalizeCompanyName, normalizeDomain } from "./dedup.js";
import { enrichCompanyWebsiteAndHrContacts } from "./search-discovery.js";
import {
  dispatchOpportunityMail,
  ensureFreshOAuthAccessToken,
  fetchMailAuth,
  generateEmailWithSlm,
  inspectMailAuth,
  sendTestMailForUser,
  verifyGmailSmtpCredentials,
} from "./mailer.js";
import {
  extractStructuredProfileHybrid,
  type StructuredResumeProfile,
  validatePdfBuffer,
} from "./pdf-parser.js";
import { createJobsMailRepository, type RoleWithBuffer } from "./pg-store.js";
import {
  buildScopedResumeKey,
  createPresignedObjectUrl,
  getObjectStorageConfig,
  loadResumeBlob,
  removeResumeBlob,
} from "./storage.js";
import type {
  EmailCampaignRecord,
  MailRunRecord,
  OpportunityRecord,
  OpportunityType,
  WorkMode,
} from "./store.js";

function stripMailRun(r: MailRunRecord) {
  const { userId: _u, ...rest } = r;
  return rest;
}

function sanitizeScheduleTimes(times: unknown): string[] {
  if (!Array.isArray(times)) return ["09:30"];
  const valid = times
    .map((t) => String(t).trim())
    .filter((t) => /^\d{2}:\d{2}$/.test(t));
  return valid.length > 0 ? Array.from(new Set(valid)).slice(0, 12) : ["09:30"];
}

function notifyWorkerSchedulerRefresh(): void {
  const workerIngest = process.env.WORKER_INGEST_URL;
  if (!workerIngest) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  void fetch(new URL("/scheduler/refresh", workerIngest).toString(), {
    method: "POST",
    headers: { "x-internal-secret": JOBS_CONFIG.internalSecret },
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

function stripRole(r: RoleWithBuffer) {
  const { resumePath: _p, userId: _u, pdfBuffer: _b, ...rest } = r;
  return rest;
}

function stripOpp(o: OpportunityRecord) {
  const { userId: _u, ...rest } = o;
  return rest;
}

function buildVaultUrl(subPath: string): string {
  const base = JOBS_CONFIG.authVaultUrl.endsWith("/")
    ? JOBS_CONFIG.authVaultUrl
    : `${JOBS_CONFIG.authVaultUrl}/`;
  return new URL(subPath.replace(/^\/+/, ""), base).toString();
}

function signOAuthState(
  payload: Record<string, unknown>,
  secret: string
): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

function verifyOAuthState<T>(state: string, secret: string): T | null {
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(data)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8")
    ) as T & { exp?: number };
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch] || ch
  );
}

function getAllowedOriginsList(): string[] {
  return `${process.env.CORS_ORIGIN || ""},${process.env.PUBLIC_API_ORIGIN || ""}`
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function isAllowedOAuthRedirectUri(rawUri: string): boolean {
  if (!rawUri) return false;
  try {
    const parsed = new URL(rawUri);
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === "localhost" || host === "127.0.0.1";
    const isVercel = host.endsWith(".vercel.app");
    const isPages = host.endsWith(".pages.dev");
    const isRender = host.endsWith(".onrender.com");
    const isSslip = host.endsWith(".sslip.io");
    const matchesConfigured = getAllowedOriginsList().some((o) => parsed.origin === o);
    if (!parsed.pathname.endsWith("/api/v1/mail/oauth/callback")) return false;
    if (parsed.protocol === "https:") {
      return isVercel || isPages || isRender || isSslip || isLocal || matchesConfigured;
    }
    if (parsed.protocol === "http:") return isLocal || matchesConfigured;
    return false;
  } catch {
    return false;
  }
}

function getLocalDateKey(tzOffsetMinutes = -330): string {
  const local = new Date(Date.now() - tzOffsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export function buildJobsMailerApp(dataDir?: string): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 * 1024 });
  const repo = createJobsMailRepository(dataDir || JOBS_CONFIG.dataDir);
  const activeCampaignUsers = new Set<string>();

  const getUserId = (headers: Record<string, string | string[] | undefined>) => {
    const hdr = headers["x-user-id"];
    return typeof hdr === "string" && hdr.trim() ? hdr.trim() : "usr_01_om_maurya";
  };

  app.addHook("preHandler", async (req, reply) => {
    const urlPath = req.url.split("?")[0];
    if (
      urlPath === "/" ||
      urlPath === "/health" ||
      urlPath.startsWith("/oauth/callback")
    ) {
      return;
    }
    if (req.headers["x-internal-secret"] !== JOBS_CONFIG.internalSecret) {
      return reply.code(401).send({ error: "Untrusted internal request" });
    }
  });

  app.get("/", async () => ({
    service: "jobs-resume-mailer",
    status: "healthy",
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
  }));

  app.get("/health", async () => ({
    service: "jobs-resume-mailer",
    status: "healthy",
    port: JOBS_CONFIG.port,
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
    capabilities: [
      "multi-role-pdf-vault",
      "startup-official-crawler",
      "gmail-oauth2-smtp",
    ],
  }));

  // Google Gmail OAuth2 URL for Multi-User SaaS
  app.get<{ Querystring: { redirectUri?: string; frontendOrigin?: string } }>(
    "/oauth/url",
    async (req, reply) => {
      const clientId = process.env.GOOGLE_CLIENT_ID || "";
      if (!clientId) {
        return reply.code(400).send({
          error:
            "GOOGLE_CLIENT_ID not configured on server. You can still paste an email:app_password in Vault.",
        });
      }
      const userId = getUserId(req.headers);
      const redirectUri = (req.query.redirectUri || "").trim();
      if (!isAllowedOAuthRedirectUri(redirectUri)) {
        return reply.code(400).send({
          error: "Invalid redirectUri for Gmail OAuth callback.",
        });
      }
      const allowedList = getAllowedOriginsList();
      const rawOrigin = (req.query.frontendOrigin || "").trim();
      const safeFrontendOrigin =
        rawOrigin &&
        (allowedList.includes(rawOrigin) ||
          rawOrigin.startsWith("http://localhost:") ||
          rawOrigin.startsWith("http://127.0.0.1:") ||
          rawOrigin.endsWith(".pages.dev") ||
          rawOrigin.endsWith(".vercel.app"))
          ? rawOrigin
          : allowedList.find((o) => !o.includes("/api")) || "";
      const state = signOAuthState(
        {
          userId,
          nonce: crypto.randomBytes(8).toString("hex"),
          redirectUri,
          frontendOrigin: safeFrontendOrigin,
          exp: Date.now() + 15 * 60_000,
        },
        JOBS_CONFIG.internalSecret
      );

      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set(
        "scope",
        "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email"
      );
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("include_granted_scopes", "true");
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("state", state);

      return { url: url.toString(), state };
    }
  );

  // Google Gmail OAuth2 Callback
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/oauth/callback",
    async (req, reply) => {
      const { code, state, error: oauthErr } = req.query;
      if (oauthErr) {
        return reply
          .type("text/html")
          .send(
            `<html><body style="font-family:sans-serif;padding:24px;"><h3>Google OAuth Cancelled</h3><p>${escapeHtml(oauthErr)}</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth-error',provider:'gmail',error:${JSON.stringify(oauthErr)}},window.location.origin);window.close();}</script></body></html>`
          );
      }
      const clientId = process.env.GOOGLE_CLIENT_ID || "";
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
      if (!code || !state || !clientId || !clientSecret) {
        return reply.code(400).send({ error: "Missing OAuth code/state/client" });
      }

      const parsedState = verifyOAuthState<{
        userId?: string;
        redirectUri?: string;
        frontendOrigin?: string;
      }>(state, JOBS_CONFIG.internalSecret);
      if (!parsedState?.userId) {
        return reply.code(400).send({ error: "Invalid or expired OAuth state" });
      }
      const userId = parsedState.userId;
      const redirectUri = parsedState.redirectUri || "";

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!tokenData.access_token) {
        return reply.code(400).send({ error: "Failed to exchange Google code" });
      }

      const profileRes = await fetch(
        "https://www.googleapis.com/oauth2/v2/userinfo",
        { headers: { authorization: `Bearer ${tokenData.access_token}` } }
      );
      if (!profileRes.ok) {
        return reply.code(400).send({ error: "Failed to verify Google user profile" });
      }
      const profile = (await profileRes.json()) as { email?: string };
      const email = (profile.email || "").trim().toLowerCase();
      if (!email) {
        return reply.code(400).send({ error: "Google account did not return an email address" });
      }

      // Preserve existing offline refresh_token if Google omitted it on repeat auth
      const existingAuth = await fetchMailAuth(userId);
      const existingRefresh =
        existingAuth?.kind === "oauth2" ? existingAuth.refreshToken : "";
      const refreshToken = tokenData.refresh_token || existingRefresh;
      const expiresAt = new Date(
        Date.now() + Math.max(60, Number(tokenData.expires_in || 3500)) * 1000
      ).toISOString();
      const scopes = (
        tokenData.scope || "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email"
      )
        .split(/\s+/)
        .filter(Boolean);

      const vaultUpsertRes = await fetch(buildVaultUrl("/vault/internal/upsert-oauth"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": JOBS_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          userId,
          id: "cred-gmail",
          provider: "Gmail API (OAuth2)",
          label: email,
          secret: JSON.stringify({
            type: "oauth2",
            email,
            accessToken: tokenData.access_token,
            refreshToken,
            expiresAt,
            scopes,
          }),
          scopes: ["gmail.send", "userinfo.email"],
        }),
      });
      if (!vaultUpsertRes.ok) {
        return reply.code(502).send({ error: "Failed to persist encrypted OAuth token in Vault." });
      }

      const acct = await repo.upsertGmailAccount({
        id: `gmail-${userId}-${email}`,
        userId,
        email,
        providerMode: "oauth2",
        status: "active",
        lastError: "",
      });
      await repo.upsertOAuthTokenMeta({
        id: `tok-${userId}`,
        gmailAccountId: acct.id,
        userId,
        vaultCredId: "cred-gmail",
        expiresAt,
        scopes,
      });
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "gmail.oauth.connected",
        entityType: "gmail_account",
        entityId: email,
        details: { hasRefreshToken: Boolean(refreshToken), expiresAt },
      });

      const targetOriginJs = parsedState.frontendOrigin
        ? JSON.stringify(parsedState.frontendOrigin)
        : "window.location.origin";
      return reply
        .type("text/html")
        .send(
          `<html><body style="font-family:sans-serif;padding:24px;"><h3>Gmail Connected (${escapeHtml(email)})</h3><p>You can close this window and return to Cadence.</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth',provider:'gmail'},${targetOriginJs});window.close();}</script></body></html>`
        );
    }
  );

  app.get("/gmail/status", async (req) => {
    const userId = getUserId(req.headers);
    const status = await inspectMailAuth(userId, repo);
    return {
      ...status,
      oauthConfigured: Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
    };
  });

  app.post("/gmail/refresh", async (req, reply) => {
    const userId = getUserId(req.headers);
    const authCfg = await fetchMailAuth(userId);
    if (!authCfg) {
      return reply.code(400).send({ error: "No connected Gmail account to refresh." });
    }
    if (authCfg.kind === "smtp") {
      const status = await inspectMailAuth(userId, repo);
      return {
        ok: true,
        refreshed: false,
        ...status,
        oauthConfigured: Boolean(
          process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
        ),
      };
    }
    const refreshRes = await ensureFreshOAuthAccessToken({
      userId,
      authCfg,
      repo,
      forceRefresh: true,
    });
    const status = await inspectMailAuth(userId, repo);
    if (!refreshRes.ok) {
      return reply.code(refreshRes.revoked ? 401 : 400).send({
        error: refreshRes.error || "Failed to refresh Gmail OAuth token.",
        status,
      });
    }
    return {
      ok: true,
      refreshed: true,
      ...status,
      oauthConfigured: Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
    };
  });

  app.post("/gmail/disconnect", async (req) => {
    const userId = getUserId(req.headers);
    await fetch(buildVaultUrl("/vault/internal/disconnect"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": JOBS_CONFIG.internalSecret,
      },
      body: JSON.stringify({ userId, credId: "cred-gmail" }),
    }).catch(() => undefined);

    await repo.markGmailAccountStatus(
      userId,
      "disconnected",
      "Disconnected by user"
    );
    await repo.updateMailSettings(userId, { enabled: false });
    await repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "gmail.disconnected",
      entityType: "gmail_account",
      entityId: "cred-gmail",
      details: {},
    });

    const status = await inspectMailAuth(userId, repo);
    return {
      ok: true,
      ...status,
      oauthConfigured: Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
    };
  });

  app.post<{ Body: { email?: string; appPassword?: string } }>(
    "/gmail/connect-smtp",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const cleanEmail = (req.body?.email || "").trim().toLowerCase();
      const cleanPass = (req.body?.appPassword || "").replace(/\s+/g, "").trim();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return reply.code(400).send({ error: "Enter a valid Gmail address." });
      }
      if (cleanPass.length < 8) {
        return reply.code(400).send({
          error: "Enter your 16-character Google App Password (without spaces needed).",
        });
      }

      const verifyRes = await verifyGmailSmtpCredentials({
        email: cleanEmail,
        appPassword: cleanPass,
      });
      if (!verifyRes.ok) {
        return reply.code(400).send({
          error: verifyRes.error || "Could not verify Gmail SMTP credentials.",
        });
      }

      const vaultRes = await fetch(buildVaultUrl("/vault/internal/upsert-oauth"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": JOBS_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          userId,
          id: "cred-gmail",
          provider: "Gmail API (OAuth2 / SMTP)",
          label: cleanEmail,
          secret: JSON.stringify({
            type: "smtp",
            host: "smtp.gmail.com",
            port: 465,
            secure: true,
            user: cleanEmail,
            pass: cleanPass,
          }),
          scopes: ["smtp.send"],
        }),
      });
      if (!vaultRes.ok) {
        return reply.code(502).send({ error: "Failed to save encrypted Gmail credentials in Vault." });
      }
      await repo.upsertGmailAccount({
        id: `gmail-${userId}-${cleanEmail}`,
        userId,
        email: cleanEmail,
        providerMode: "smtp_adapter",
        status: "active",
        lastError: "",
      });
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "gmail.smtp.connected",
        entityType: "gmail_account",
        entityId: cleanEmail,
        details: { providerMode: "smtp_adapter" },
      });
      return {
        ok: true,
        connected: true,
        status: "active",
        mode: "smtp",
        email: cleanEmail,
      };
    }
  );

  app.post<{ Body: { toEmail?: string } }>(
    "/gmail/test-send",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const res = await sendTestMailForUser({
        userId,
        toEmail: req.body?.toEmail,
        repo,
      });
      await repo.insertMailRun({
        id: `mrun-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        opportunityId: "test-self",
        roleId: "",
        roleName: "Verification",
        company: "Self Test",
        recipientEmail: res.to || req.body?.toEmail || "",
        attachedResume: "",
        triggerSource: "test-self",
        status: res.ok ? "sent" : "error",
        deliveryMode: res.deliveryMode || "",
        messageId: res.messageId || "",
        gmailThreadId: res.threadId || "",
        errorMessage: res.error || "",
      });
      if (!res.ok) {
        return reply.code(400).send({ error: res.error || "Test email failed" });
      }
      return res;
    }
  );

  app.get("/mail/settings", async (req) => {
    const userId = getUserId(req.headers);
    const settings = await repo.getMailSettings(userId);
    const { userId: _u, ...rest } = settings;
    return { settings: rest };
  });

  app.patch<{
    Body: {
      enabled?: boolean;
      approvalMode?: "manual" | "auto" | "pause";
      scheduleMode?: "global" | "per-role";
      globalScheduleTimes?: string[];
      scheduleTzOffset?: number;
      dailyCap?: number;
    };
  }>("/mail/settings", async (req) => {
    const userId = getUserId(req.headers);
    const cap =
      typeof req.body?.dailyCap === "number"
        ? Math.max(1, Math.min(100, Math.floor(req.body.dailyCap)))
        : undefined;
    const mode =
      req.body?.approvalMode === "manual" ||
      req.body?.approvalMode === "auto" ||
      req.body?.approvalMode === "pause"
        ? req.body.approvalMode
        : typeof req.body?.enabled === "boolean"
          ? req.body.enabled
            ? "auto"
            : "manual"
          : undefined;
    const saved = await repo.updateMailSettings(userId, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(mode ? { approvalMode: mode } : {}),
      ...(req.body?.scheduleMode === "global" || req.body?.scheduleMode === "per-role"
        ? { scheduleMode: req.body.scheduleMode }
        : {}),
      ...(Array.isArray(req.body?.globalScheduleTimes)
        ? {
            globalScheduleTimes: sanitizeScheduleTimes(req.body.globalScheduleTimes),
            lastAutoSlot: "",
          }
        : {}),
      ...(typeof req.body?.scheduleTzOffset === "number"
        ? { scheduleTzOffset: req.body.scheduleTzOffset }
        : {}),
      ...(cap !== undefined ? { dailyCap: cap } : {}),
    });
    notifyWorkerSchedulerRefresh();
    const { userId: _u, ...rest } = saved;
    return { settings: rest };
  });

  app.get("/mail/runs", async (req) => {
    const userId = getUserId(req.headers);
    const runs = await repo.listMailRuns(userId, 30);
    return { runs: runs.map(stripMailRun) };
  });

  app.get("/resumes", async (req) => {
    const userId = getUserId(req.headers);
    const resumes = await repo.listResumes(userId);
    return {
      resumes: resumes.map(({ userId: _u, storageKey: _k, ...rest }) => rest),
    };
  });

  app.post<{
    Body: {
      resumeId?: string;
      fileName?: string;
      sizeBytes?: number;
    };
  }>("/resumes/presign", async (req, reply) => {
    const userId = getUserId(req.headers);
    const sizeBytes = Number(req.body?.sizeBytes || 0);
    if (sizeBytes > 10 * 1024 * 1024) {
      return reply.code(400).send({ error: "PDF size must be <= 10 MB" });
    }
    const safeFileName =
      (req.body?.fileName || "Resume.pdf")
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "_") || "Resume.pdf";
    const targetId =
      req.body?.resumeId || `res-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const existing = (await repo.listResumes(userId)).find((r) => r.id === targetId);
    const nextVersion = existing ? existing.version + 1 : 1;
    const storageKey = buildScopedResumeKey(userId, targetId, nextVersion);
    const presigned = createPresignedObjectUrl({
      method: "PUT",
      key: storageKey,
      expiresSeconds: 180,
    });
    if (!presigned) {
      return {
        driver: "inline-base64" as const,
        resumeId: targetId,
        version: nextVersion,
        fileName: safeFileName,
      };
    }
    return {
      driver: presigned.driver,
      uploadUrl: presigned.url,
      storageKey,
      resumeId: targetId,
      version: nextVersion,
      fileName: safeFileName,
      expiresInSeconds: 180,
    };
  });

  app.post<{
    Body: {
      resumeId?: string;
      fileName?: string;
      storageKey?: string;
      version?: number;
    };
  }>("/resumes/complete-upload", async (req, reply) => {
    const userId = getUserId(req.headers);
    const storageCfg = getObjectStorageConfig();
    const storageKey = (req.body?.storageKey || "").trim();
    const safeUserPrefix = `resumes/${userId.replace(/[^a-zA-Z0-9_-]/g, "_")}/`;
    if (!storageCfg || !storageKey.startsWith(safeUserPrefix)) {
      return reply
        .code(400)
        .send({ error: "Invalid or unauthorized R2/S3 storageKey for this account." });
    }
    const buffer = await loadResumeBlob({
      storageDriver: storageCfg.driver,
      storageKey,
    });
    if (!buffer || buffer.length === 0) {
      return reply.code(404).send({ error: "Uploaded PDF object not found in bucket." });
    }
    const safeFileName =
      (req.body?.fileName || "Resume.pdf")
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "_") || "Resume.pdf";
    const validation = validatePdfBuffer(buffer, safeFileName);
    if (!validation.ok) {
      await removeResumeBlob({ storageDriver: storageCfg.driver, storageKey });
      return reply.code(400).send({ error: validation.error });
    }
    const hybrid = await extractStructuredProfileHybrid({
      buffer,
      fileName: safeFileName,
      slmRouterUrl: JOBS_CONFIG.slmRouterUrl,
    });
    const saved = await repo.saveNormalizedResume({
      userId,
      resumeId: req.body?.resumeId,
      fileName: safeFileName,
      sha256Hash: validation.sha256,
      buffer,
      parsedProfile: hybrid.parsedProfile,
      preStored: {
        storageDriver: storageCfg.driver,
        storageKey,
        version: Number(req.body?.version || 1),
      },
    });
    await repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "resume.uploaded.r2",
      entityType: "resume",
      entityId: saved.resume.id,
      details: {
        fileName: saved.resume.fileName,
        version: saved.resume.version,
        storageDriver: storageCfg.driver,
        confidenceScore: saved.parsedProfile.confidenceScore,
      },
    });
    const { userId: _ru, storageKey: _sk, ...cleanResume } = saved.resume;
    const { userId: _pu, ...cleanProfile } = saved.parsedProfile;
    return reply.code(201).send({
      resume: {
        ...cleanResume,
        parsedProfile: cleanProfile,
        mappedRoleIds: [],
      },
      parsedProfile: cleanProfile,
      meta: {
        storageDriver: storageCfg.driver,
        pdfType: hybrid.pdfType,
        engineUsed: hybrid.engineUsed,
      },
    });
  });

  app.post<{
    Body: {
      resumeId?: string;
      fileName?: string;
      pdfBase64?: string;
    };
  }>("/resumes/upload", async (req, reply) => {
    const userId = getUserId(req.headers);
    const rawBase64 = (req.body?.pdfBase64 || "").trim();
    if (!rawBase64) {
      return reply.code(400).send({ error: "pdfBase64 payload is required" });
    }
    const cleanB64 = rawBase64.replace(/^data:application\/pdf;base64,/, "");
    const buffer = Buffer.from(cleanB64, "base64");
    const safeFileName =
      (req.body?.fileName || "Resume.pdf")
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "_") || "Resume.pdf";

    const validation = validatePdfBuffer(buffer, safeFileName);
    if (!validation.ok) {
      return reply.code(400).send({ error: validation.error });
    }

    const hybrid = await extractStructuredProfileHybrid({
      buffer,
      fileName: safeFileName,
      slmRouterUrl: JOBS_CONFIG.slmRouterUrl,
    });
    const saved = await repo.saveNormalizedResume({
      userId,
      resumeId: req.body?.resumeId,
      fileName: safeFileName,
      sha256Hash: validation.sha256,
      buffer,
      parsedProfile: hybrid.parsedProfile,
    });

    void repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "resume.uploaded",
      entityType: "resume",
      entityId: saved.resume.id,
      details: {
        fileName: saved.resume.fileName,
        version: saved.resume.version,
        confidenceScore: saved.parsedProfile.confidenceScore,
        pdfType: hybrid.pdfType,
        engineUsed: hybrid.engineUsed,
        embeddedLinksCount: hybrid.embeddedLinksCount,
      },
    });

    const { userId: _ru, storageKey: _sk, ...cleanResume } = saved.resume;
    const { userId: _pu, ...cleanProfile } = saved.parsedProfile;
    return reply.code(201).send({
      resume: {
        ...cleanResume,
        parsedProfile: cleanProfile,
        mappedRoleIds: [],
      },
      parsedProfile: cleanProfile,
      meta: {
        pdfType: hybrid.pdfType,
        engineUsed: hybrid.engineUsed,
        embeddedLinksCount: hybrid.embeddedLinksCount,
      },
    });
  });

  app.patch<{
    Params: { id: string };
    Body: Partial<StructuredResumeProfile> & { verifiedByUser?: boolean };
  }>("/resumes/:id/verify-profile", async (req, reply) => {
    const userId = getUserId(req.headers);
    const updated = await repo.verifyParsedProfile(userId, req.params.id, {
      ...(typeof req.body?.candidateName === "string"
        ? { candidateName: req.body.candidateName.trim() }
        : {}),
      ...(typeof req.body?.email === "string"
        ? { email: req.body.email.trim() }
        : {}),
      ...(typeof req.body?.phone === "string"
        ? { phone: req.body.phone.trim() }
        : {}),
      ...(Array.isArray(req.body?.education)
        ? { education: req.body.education.map((x) => String(x).trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(req.body?.skills)
        ? { skills: req.body.skills.map((x) => String(x).trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(req.body?.experience)
        ? { experience: req.body.experience.map((x) => String(x).trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(req.body?.projects) ? { projects: req.body.projects } : {}),
      ...(typeof req.body?.githubUrl === "string"
        ? { githubUrl: req.body.githubUrl.trim() }
        : {}),
      ...(typeof req.body?.linkedinUrl === "string"
        ? { linkedinUrl: req.body.linkedinUrl.trim() }
        : {}),
      ...(typeof req.body?.portfolioUrl === "string"
        ? { portfolioUrl: req.body.portfolioUrl.trim() }
        : {}),
      ...(typeof req.body?.rawSummary === "string"
        ? { rawSummary: req.body.rawSummary.trim() }
        : {}),
      verifiedByUser: req.body?.verifiedByUser ?? true,
    });
    if (!updated) {
      return reply.code(404).send({ error: "Parsed resume profile not found" });
    }
    await repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "resume.profile.verified",
      entityType: "parsed_profile",
      entityId: req.params.id,
      details: { verifiedByUser: updated.verifiedByUser },
    });
    const { userId: _pu, ...cleanProfile } = updated;
    return { parsedProfile: cleanProfile };
  });

  app.get<{ Params: { id: string } }>(
    "/resumes/:id/download-url",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const found = (await repo.listResumes(userId)).find(
        (r) => r.id === req.params.id
      );
      if (!found) {
        return reply.code(404).send({ error: "Resume not found" });
      }
      if (
        (found.storageDriver === "r2" || found.storageDriver === "s3") &&
        found.storageKey
      ) {
        const signed = createPresignedObjectUrl({
          method: "GET",
          key: found.storageKey,
          expiresSeconds: 60,
        });
        if (signed) {
          return {
            driver: signed.driver,
            downloadUrl: signed.url,
            expiresInSeconds: 60,
          };
        }
      }
      return {
        driver: found.storageDriver,
        downloadUrl: `/api/v1/jobs/resumes/${encodeURIComponent(req.params.id)}/download`,
      };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/resumes/:id/download",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const found = await repo.getResumeWithBuffer(userId, req.params.id);
      if (!found || !found.pdfBuffer) {
        return reply.code(404).send({ error: "Resume PDF not found" });
      }
      const safeName =
        found.resume.fileName.replace(/[^a-zA-Z0-9._-]/g, "_") || "resume.pdf";
      reply.header("content-type", "application/pdf");
      reply.header("content-disposition", `attachment; filename="${safeName}"`);
      return reply.send(found.pdfBuffer);
    }
  );

  app.delete<{ Params: { id: string } }>("/resumes/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const res = await repo.deleteResume(userId, req.params.id);
    if (!res.ok) {
      return reply.code(res.conflict ? 409 : 404).send({ error: res.error });
    }
    void repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "resume.deleted",
      entityType: "resume",
      entityId: req.params.id,
      details: { fileName: res.deleted.fileName },
    });
    return { ok: true };
  });

  app.get("/roles", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repo.listRoles(userId);
    return { roles: list.map(stripRole) };
  });

  app.post<{
    Body: {
      roleName?: string;
      keywords?: string[];
      requiredSkills?: string[];
      resumeId?: string;
      resumeFileName?: string;
      pdfBase64?: string;
      opportunityType?: OpportunityType;
      preferredExperience?: string;
      locationPref?: string;
      workMode?: WorkMode;
      dailyQuota?: number;
      scheduleTimes?: string[];
    };
  }>("/roles", async (req, reply) => {
    const userId = getUserId(req.headers);
    const roleName = (req.body?.roleName || "").trim();
    if (!roleName) {
      return reply.code(400).send({ error: "roleName is required" });
    }
    const skillInput = Array.isArray(req.body?.requiredSkills)
      ? req.body.requiredSkills
      : req.body?.keywords;
    const cleanedSkills = Array.isArray(skillInput) ? cleanAtomicSkills(skillInput) : [];
    const keywords = cleanedSkills.length > 0 ? cleanedSkills : ["Internship", "Software"];

    let existingResume = null;
    if (req.body?.resumeId) {
      existingResume = await repo.getResumeWithBuffer(userId, req.body.resumeId);
      if (!existingResume) {
        return reply.code(404).send({ error: "Selected resume not found in Resume Vault" });
      }
    }

    let validatedBuffer: Buffer | null = null;
    let validatedSha = "";
    const resumeFileName =
      existingResume?.resume.fileName ||
      req.body?.resumeFileName?.trim() ||
      `Resume_${roleName.replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;

    if (req.body?.pdfBase64 && !existingResume) {
      const buf = Buffer.from(
        req.body.pdfBase64.replace(/^data:application\/pdf;base64,/, ""),
        "base64"
      );
      const check = validatePdfBuffer(buf, resumeFileName);
      if (!check.ok) {
        return reply.code(400).send({ error: check.error });
      }
      validatedBuffer = buf;
      validatedSha = check.sha256;
    }

    const oppType: OpportunityType =
      req.body?.opportunityType === "internship" ||
      req.body?.opportunityType === "fulltime" ||
      req.body?.opportunityType === "both"
        ? req.body.opportunityType
        : "both";
    const workMode: WorkMode =
      req.body?.workMode === "remote" ||
      req.body?.workMode === "hybrid" ||
      req.body?.workMode === "onsite" ||
      req.body?.workMode === "any"
        ? req.body.workMode
        : "any";
    const dailyQuota =
      typeof req.body?.dailyQuota === "number"
        ? Math.max(1, Math.min(50, Math.floor(req.body.dailyQuota)))
        : 5;
    const scheduleTimes = Array.isArray(req.body?.scheduleTimes)
      ? sanitizeScheduleTimes(req.body.scheduleTimes)
      : ["09:30"];

    const saved = await repo.saveRoleWithPdf({
      userId,
      roleName,
      keywords,
      resumeFileName,
      pdfBase64: undefined,
      opportunityType: oppType,
      preferredExperience: req.body?.preferredExperience?.trim() || "Fresher / 0-2 yrs",
      locationPref: req.body?.locationPref?.trim() || "Any / Remote",
      workMode,
      dailyQuota,
      scheduleTimes,
    });

    let finalRole = saved;
    if (existingResume) {
      const mapped = await repo.mapRoleToResume(
        userId,
        saved.id,
        existingResume.resume.id
      );
      if (mapped) finalRole = mapped.role;
    } else if (validatedBuffer) {
      const hybrid = await extractStructuredProfileHybrid({
        buffer: validatedBuffer,
        fileName: resumeFileName,
        slmRouterUrl: JOBS_CONFIG.slmRouterUrl,
      });
      const savedResume = await repo.saveNormalizedResume({
        userId,
        fileName: resumeFileName,
        sha256Hash: validatedSha,
        buffer: validatedBuffer,
        parsedProfile: hybrid.parsedProfile,
      });
      const mapped = await repo.mapRoleToResume(
        userId,
        saved.id,
        savedResume.resume.id
      );
      if (mapped) finalRole = mapped.role;
    }

    notifyWorkerSchedulerRefresh();
    return reply.code(201).send({ role: stripRole(finalRole) });
  });

  app.post<{
    Params: { id: string };
    Body: { resumeFileName?: string; pdfBase64?: string };
  }>("/roles/:id/resume", async (req, reply) => {
    const userId = getUserId(req.headers);
    const existing = (await repo.listRoles(userId)).find(
      (r) => r.id === req.params.id
    );
    if (!existing) return reply.code(404).send({ error: "Role profile not found" });

    const targetFileName = req.body?.resumeFileName || existing.resumeFileName;
    if (req.body?.pdfBase64) {
      const buf = Buffer.from(
        req.body.pdfBase64.replace(/^data:application\/pdf;base64,/, ""),
        "base64"
      );
      const check = validatePdfBuffer(buf, targetFileName);
      if (!check.ok) {
        return reply.code(400).send({ error: check.error });
      }
      const hybrid = await extractStructuredProfileHybrid({
        buffer: buf,
        fileName: targetFileName,
        slmRouterUrl: JOBS_CONFIG.slmRouterUrl,
      });
      const savedResume = await repo.saveNormalizedResume({
        userId,
        resumeId: existing.mappedResumeId || undefined,
        fileName: targetFileName,
        sha256Hash: check.sha256,
        buffer: buf,
        parsedProfile: hybrid.parsedProfile,
      });
      const mapped = await repo.mapRoleToResume(
        userId,
        existing.id,
        savedResume.resume.id
      );
      if (mapped) return { role: stripRole(mapped.role) };
    }

    const saved = await repo.saveRoleWithPdf({
      userId,
      roleId: existing.id,
      roleName: existing.roleName,
      keywords: existing.keywords,
      resumeFileName: targetFileName,
      pdfBase64: req.body?.pdfBase64,
    });

    for (const opp of await repo.listOpportunities(userId)) {
      if (opp.matchedRoleId === existing.id) {
        await repo.updateOpportunity(userId, opp.id, {
          attachedResumeName: saved.resumeFileName,
        });
      }
    }

    return { role: stripRole(saved) };
  });

  app.put<{
    Params: { id: string };
    Body: { resumeId?: string };
  }>("/roles/:id/resume-map", async (req, reply) => {
    const userId = getUserId(req.headers);
    const resumeId = (req.body?.resumeId || "").trim();
    if (!resumeId) {
      return reply.code(400).send({ error: "resumeId is required" });
    }
    const mapped = await repo.mapRoleToResume(userId, req.params.id, resumeId);
    if (!mapped) {
      return reply.code(404).send({ error: "Role or resume not found" });
    }
    await repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "role.resume.mapped",
      entityType: "role_resume_mapping",
      entityId: req.params.id,
      details: { resumeId, fileName: mapped.role.resumeFileName },
    });
    return { role: stripRole(mapped.role), mapping: mapped.mapping };
  });

  app.patch<{
    Params: { id: string };
    Body: {
      roleName?: string;
      enabled?: boolean;
      keywords?: string[];
      requiredSkills?: string[];
      opportunityType?: OpportunityType;
      preferredExperience?: string;
      locationPref?: string;
      workMode?: WorkMode;
      dailyQuota?: number;
      scheduleTimes?: string[];
    };
  }>("/roles/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const skillInput = Array.isArray(req.body?.requiredSkills)
      ? req.body.requiredSkills
      : req.body?.keywords;
    const cleanedSkills = Array.isArray(skillInput) ? cleanAtomicSkills(skillInput) : undefined;
    const updated = await repo.updateRole(userId, req.params.id, {
      ...(typeof req.body?.roleName === "string" && req.body.roleName.trim()
        ? { roleName: req.body.roleName.trim() }
        : {}),
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(cleanedSkills && cleanedSkills.length > 0
        ? { keywords: cleanedSkills, requiredSkills: cleanedSkills }
        : {}),
      ...(req.body?.opportunityType === "internship" ||
      req.body?.opportunityType === "fulltime" ||
      req.body?.opportunityType === "both"
        ? { opportunityType: req.body.opportunityType }
        : {}),
      ...(typeof req.body?.preferredExperience === "string"
        ? { preferredExperience: req.body.preferredExperience.trim() }
        : {}),
      ...(typeof req.body?.locationPref === "string"
        ? { locationPref: req.body.locationPref.trim() }
        : {}),
      ...(req.body?.workMode === "remote" ||
      req.body?.workMode === "hybrid" ||
      req.body?.workMode === "onsite" ||
      req.body?.workMode === "any"
        ? { workMode: req.body.workMode }
        : {}),
      ...(typeof req.body?.dailyQuota === "number"
        ? { dailyQuota: Math.max(1, Math.min(50, Math.floor(req.body.dailyQuota))) }
        : {}),
      ...(Array.isArray(req.body?.scheduleTimes)
        ? { scheduleTimes: sanitizeScheduleTimes(req.body.scheduleTimes) }
        : {}),
    });
    if (!updated) return reply.code(404).send({ error: "Role not found" });
    notifyWorkerSchedulerRefresh();
    return { role: stripRole(updated) };
  });

  app.delete<{ Params: { id: string } }>("/roles/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const ok = await repo.deleteRole(userId, req.params.id);
    if (!ok) return reply.code(404).send({ error: "Role not found" });
    notifyWorkerSchedulerRefresh();
    void repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "role.deleted",
      entityType: "role_profile",
      entityId: req.params.id,
      details: {},
    });
    return { ok: true };
  });

  app.get("/opportunities", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repo.listOpportunities(userId);
    return { opportunities: list.map(stripOpp) };
  });

  async function runDiscoveryAndPersist(params: {
    userId: string;
    careerUrl?: string;
    atsTargets?: {
      provider: "greenhouse" | "lever" | "ashby";
      slug: string;
      companyName: string;
      companyDomain: string;
      careersUrl: string;
    }[];
    roundIndex?: number;
  }) {
    const { userId, careerUrl, atsTargets, roundIndex } = params;
    const roles = await repo.listRoles(userId);
    if (roles.length === 0) {
      throw new Error("Add at least one Target Role + PDF Resume before crawling internships.");
    }

    const [existingOpps, suppressions, cursorRows, knownCompanies, mailHistory] =
      await Promise.all([
        repo.listOpportunities(userId),
        repo.listSuppressions(userId),
        repo.getSourceCursors(userId),
        repo.listCompanies(),
        repo.listMailRuns(userId),
      ]);
    const existingHashes = new Set(
      existingOpps.map((o) => o.jobHash || "").filter(Boolean)
    );
    const suppressedEmails = new Set(suppressions.map((s) => s.email.toLowerCase()));
    const suppressedDomains = new Set(
      suppressions.map((s) => s.domain.toLowerCase()).filter(Boolean)
    );

    const sourceCursors: Record<string, number> = {};
    const throttledSources: string[] = [];
    const cursorMap = new Map(cursorRows.map((c) => [c.sourceKey, c]));
    for (const c of cursorRows) {
      const numVal = Number(c.cursorValue || "0");
      sourceCursors[c.sourceKey] = Number.isFinite(numVal) ? numVal : 0;
      if (c.consecutiveEmptyRuns >= 3) {
        throttledSources.push(c.sourceKey);
      }
    }

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const recentlyCheckedCompanyDomains = new Set(
      knownCompanies
        .filter((co) => {
          const ts = Date.parse(co.lastCheckedAt || "");
          return Number.isFinite(ts) && Date.now() - ts < sevenDaysMs;
        })
        .map((co) => co.normalizedDomain)
        .filter(Boolean)
    );

    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const recentOutreachCompanies = new Set<string>();
    for (const mr of mailHistory) {
      const ts = Date.parse(mr.createdAt || "");
      if (
        mr.status === "sent" &&
        Number.isFinite(ts) &&
        Date.now() - ts < fourteenDaysMs
      ) {
        const key = normalizeCompanyName(mr.company);
        if (key) recentOutreachCompanies.add(key);
      }
    }
    for (const o of existingOpps) {
      if (o.mailStatus === "queued" || o.mailStatus === "sent") {
        const key = normalizeCompanyName(o.company);
        if (key) recentOutreachCompanies.add(key);
      }
    }

    const pipelineOut = await runAutonomousDiscoveryPipeline({
      roles,
      careerUrl,
      existingJobHashes: existingHashes,
      suppressedEmails,
      suppressedDomains,
      extraAtsTargets: atsTargets,
      roundIndex,
      sourceCursors,
      throttledSources,
      recentlyCheckedCompanyDomains,
      recentOutreachCompanies,
    });

    const companyIdByDomain = new Map<string, string>();
    for (const comp of pipelineOut.companyEntries) {
      const savedComp = await repo.upsertCompany({
        normalizedName: comp.normalizedName,
        normalizedDomain: comp.normalizedDomain,
        officialWebsite: comp.officialWebsite,
        careersUrl: comp.careersUrl,
        atsProvider: comp.atsProvider,
        atsSlug: comp.atsSlug,
        lastCheckedAt: new Date().toISOString(),
        status: "active",
      });
      companyIdByDomain.set(comp.normalizedDomain, savedComp.id);
    }

    const created: OpportunityRecord[] = await mapWithConcurrency(
      pipelineOut.candidates,
      4,
      async (raw, idx) => {
        const compId = companyIdByDomain.get(raw.companyDomain) || "";
        const oppId = `job-${Date.now()}-${idx}-${Math.floor(Math.random() * 10000)}`;

        if (raw.recipientEmail) {
          await repo.upsertContactWithSource(
            {
              userId,
              companyId: compId,
              opportunityId: oppId,
              roleId: raw.matchedRole.id,
              recruiterName: raw.contactName,
              designation: raw.contactDesignation,
              email: raw.recipientEmail,
              verificationStatus: raw.verificationStatus,
              verificationDetails: raw.verificationDetails,
              verifiedAt: new Date().toISOString(),
            },
            {
              sourceUrl: raw.contactSourceUrl,
              discoveryMethod: raw.contactDiscoveryMethod,
              evidenceSnippet: raw.contactEvidenceSnippet,
            }
          );
        }

        const verifiedProfile = raw.matchedRole.parsedProfile;
        const draft = await generateEmailWithSlm({
          roleName: raw.role,
          targetRoleName: raw.matchedRole.roleName,
          company: raw.company,
          recruiterName: raw.contactName,
          opportunityType: raw.opportunityType,
          location: raw.location,
          techStack: raw.techStack,
          jdSummary: raw.jdSummary,
          resumeFileName: raw.matchedRole.resumeFileName,
          candidateName: verifiedProfile?.candidateName || "Om Maurya",
          verifiedSkills:
            verifiedProfile?.skills && verifiedProfile.skills.length > 0
              ? verifiedProfile.skills
              : raw.matchedRole.keywords,
          verifiedProjects: verifiedProfile?.projects || [],
          education: verifiedProfile?.education || [],
          githubUrl: verifiedProfile?.githubUrl || "",
          linkedinUrl: verifiedProfile?.linkedinUrl || "",
          portfolioUrl: verifiedProfile?.portfolioUrl || "",
          companySummary: raw.companySummary || "",
          industry: raw.industry || "",
        });

        const featuredProjects =
          verifiedProfile && verifiedProfile.projects.length > 0
            ? verifiedProfile.projects.slice(0, 2).map((p) => ({
                name: p.name,
                impact: p.summary,
                stack: p.tech.length > 0 ? p.tech : raw.matchedRole.keywords.slice(0, 3),
              }))
            : [
                {
                  name: "Verified Role Track Portfolio",
                  impact: `Weighted ${raw.matchScore}% match (${raw.matchBreakdown.tier}) with ${raw.matchedRole.roleName}.`,
                  stack: raw.matchedRole.keywords.slice(0, 4),
                },
              ];

        return {
          id: oppId,
          userId,
          role: raw.role,
          company: raw.company,
          location: raw.location,
          stipend: raw.stipend,
          source: raw.source,
          sourceUrl: raw.sourceUrl,
          matchedRoleId: raw.matchedRole.id,
          attachedResumeName: raw.matchedRole.resumeFileName,
          matchScore: raw.matchScore,
          postedAgo: raw.publishedAt ? raw.publishedAt.slice(0, 10) : "Just now",
          techStack: raw.techStack,
          recipientEmail: raw.recipientEmail,
          mailStatus: raw.recipientEmail ? "queued" : "drafted",
          jdSummary: raw.jdSummary,
          opportunityType: raw.opportunityType,
          contactName: raw.contactName,
          verificationStatus: raw.verificationStatus,
          companyId: compId,
          atsProvider: raw.atsProvider,
          atsJobId: raw.atsJobId,
          canonicalUrl: raw.sourceUrl,
          jobHash: raw.jobHash,
          normalizedTitle: raw.normalizedTitle,
          workMode: raw.workMode,
          sourceReferences: raw.sourceReferences,
          matchBreakdown: raw.matchBreakdown,
          opportunityStatus: "active",
          publishedAt: raw.publishedAt,
          applyUrl: raw.applyUrl,
          contactSourceUrl: raw.contactSourceUrl,
          contactCheckedAt: raw.contactCheckedAt,
          contactEvidenceSnippet: raw.contactEvidenceSnippet,
          freshnessDays: raw.freshnessDays,
          sourceConfidence: raw.sourceConfidence,
          eligibilityNotes: raw.matchBreakdown.eligibilityReason,
          tailoredResume: {
            headline: `${raw.matchedRole.roleName} · ${raw.matchedRole.keywords.slice(0, 3).join(", ")}`,
            targetSummary: `Weighted ${raw.matchScore}% (${raw.matchBreakdown.tier}) matched to ${raw.matchedRole.roleName} (${raw.matchedRole.resumeFileName}).`,
            highlightedSkills: verifiedProfile?.verifiedByUser
              ? verifiedProfile.skills.slice(0, 8)
              : raw.matchedRole.keywords,
            featuredProjects,
            atsScore: raw.matchScore,
          },
          emailDraft: draft,
        };
      }
    );

    await repo.addOpportunities(created);
    const runRecord = await repo.insertDiscoveryRun({
      id: `drun-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      triggerSource: careerUrl ? "manual-url" : "autonomous-discovery",
      ...pipelineOut.telemetry,
      status:
        pipelineOut.telemetry.errors.length > 0 && created.length === 0
          ? "partial"
          : "completed",
    });

    // Persist cursor offsets & per-source match yield to paginate forward across runs
    const runCheckedAt = new Date().toISOString();
    const persistedKeys = new Set<string>();
    for (const sEntry of pipelineOut.telemetry.sourceBreakdown || []) {
      const prev = cursorMap.get(sEntry.source);
      const nextCursorVal =
        typeof sEntry.nextCursor === "number"
          ? sEntry.nextCursor
          : pipelineOut.telemetry.nextCursors?.[sEntry.source] ??
            (Number(prev?.cursorValue || "0") || 0);
      const consecutiveEmpty =
        sEntry.status === "skipped_throttled" || sEntry.throttled
          ? prev?.consecutiveEmptyRuns ?? 0
          : sEntry.relevantMatches > 0
            ? 0
            : (prev?.consecutiveEmptyRuns ?? 0) + 1;
      persistedKeys.add(sEntry.source);
      await repo.upsertSourceCursor({
        userId,
        sourceKey: sEntry.source,
        cursorValue: String(nextCursorVal),
        lastScannedAt: runCheckedAt,
        lastListings: sEntry.listingsFound,
        lastMatches: sEntry.relevantMatches,
        lastVerifiedEmails: sEntry.verifiedContacts,
        consecutiveEmptyRuns: consecutiveEmpty,
      });
    }
    for (const [ckKey, ckVal] of Object.entries(pipelineOut.telemetry.nextCursors || {})) {
      if (persistedKeys.has(ckKey)) continue;
      const prev = cursorMap.get(ckKey);
      await repo.upsertSourceCursor({
        userId,
        sourceKey: ckKey,
        cursorValue: String(ckVal),
        lastScannedAt: runCheckedAt,
        lastListings: prev?.lastListings ?? 0,
        lastMatches: prev?.lastMatches ?? 0,
        lastVerifiedEmails: prev?.lastVerifiedEmails ?? 0,
        consecutiveEmptyRuns: prev?.consecutiveEmptyRuns ?? 0,
      });
    }

    await repo.insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userId,
      action: "discovery.run",
      entityType: "discovery_run",
      entityId: runRecord.id,
      details: {
        companiesDiscovered: pipelineOut.telemetry.companiesDiscovered,
        listingsFound: pipelineOut.telemetry.listingsFound,
        relevantMatches: created.length,
        duplicatesRemoved: pipelineOut.telemetry.duplicatesRemoved,
        verifiedContacts: pipelineOut.telemetry.verifiedContacts,
      },
    });

    return { created, runRecord, telemetry: pipelineOut.telemetry };
  }

  app.post<{ Body: { async?: boolean; careerUrl?: string; atsTargets?: { provider: "greenhouse" | "lever" | "ashby"; slug: string; companyName: string; companyDomain: string; careersUrl: string }[] } }>("/discover", async (req, reply) => {
    const userId = getUserId(req.headers);
    const workerIngest = process.env.WORKER_INGEST_URL;
    if (req.body?.async && workerIngest) {
      const enq = await fetch(new URL("/enqueue", workerIngest).toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": JOBS_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          queue: "job-discovery",
          name: "manual-discover",
          data: {
            userId,
            careerUrl: req.body.careerUrl,
            atsTargets: req.body.atsTargets,
          },
        }),
      });
      if (enq.ok) {
        const queued = await enq.json();
        return reply.code(202).send({ queued: true, ...queued });
      }
    }

    let out;
    try {
      out = await runDiscoveryAndPersist({
        userId,
        careerUrl: req.body?.careerUrl,
        atsTargets: Array.isArray(req.body?.atsTargets) ? req.body.atsTargets : undefined,
      });
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : "Discovery blocked or failed",
      });
    }

    const allOpps = await repo.listOpportunities(userId);
    return {
      discoveredCount: out.created.length,
      telemetry: out.runRecord,
      added: out.created.map(stripOpp),
      opportunities: allOpps.map(stripOpp),
    };
  });

  app.get("/companies", async () => {
    const companies = await repo.listCompanies();
    return { companies };
  });

  app.get("/contacts", async (req) => {
    const userId = getUserId(req.headers);
    const contacts = await repo.listContacts(userId);
    return {
      contacts: contacts.map(({ userId: _u, ...rest }) => rest),
    };
  });

  app.post<{ Params: { id: string } }>(
    "/contacts/:id/verify",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const list = await repo.listContacts(userId);
      const target = list.find((c) => c.id === req.params.id);
      if (!target) {
        return reply.code(404).send({ error: "Contact not found" });
      }
      const suppressions = await repo.listSuppressions(userId);
      const suppressedEmails = new Set(suppressions.map((s) => s.email.toLowerCase()));
      const suppressedDomains = new Set(
        suppressions.map((s) => s.domain.toLowerCase()).filter(Boolean)
      );
      const verified = await verifyContactEmail({
        email: target.email,
        isPublishedPublicly: target.sources.length > 0,
        isOfficialDomain: true,
        suppressedEmails,
        suppressedDomains,
      });
      const updated = await repo.updateContactVerification(
        userId,
        target.id,
        verified.status,
        verified.details
      );
      return { contact: updated };
    }
  );

  app.get("/suppression", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repo.listSuppressions(userId);
    return {
      suppressions: list.map(({ userId: _u, ...rest }) => rest),
    };
  });

  app.post<{ Body: { email?: string; reason?: string } }>(
    "/suppression",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const email = (req.body?.email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) {
        return reply.code(400).send({ error: "Valid email is required" });
      }
      const domain = normalizeDomain(email.split("@")[1] || "");
      const saved = await repo.addSuppression({
        userId,
        email,
        domain,
        reason: (req.body?.reason || "user_opt_out").trim(),
        source: "manual",
      });
      // Update any matching contact record immediately
      const contacts = await repo.listContacts(userId);
      for (const c of contacts) {
        if (c.email === email) {
          await repo.updateContactVerification(userId, c.id, "invalid_or_bounced", {
            reason: saved.reason,
          });
        }
      }
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "suppression.added",
        entityType: "suppression",
        entityId: saved.id,
        details: { email, reason: saved.reason },
      });
      return reply.code(201).send({ suppression: saved });
    }
  );

  app.delete<{ Params: { email: string } }>(
    "/suppression/:email",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const ok = await repo.removeSuppression(userId, decodeURIComponent(req.params.email));
      if (!ok) return reply.code(404).send({ error: "Suppression entry not found" });
      return { ok: true };
    }
  );

  app.get("/discovery-runs", async (req) => {
    const userId = getUserId(req.headers);
    const runs = await repo.listDiscoveryRuns(userId, 20);
    return { runs: runs.map(({ userId: _u, ...rest }) => rest) };
  });

  app.patch<{
    Params: { id: string };
    Body: { matchedRoleId?: string; subject?: string; body?: string };
  }>("/opportunities/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const existing = await repo.findOpportunity(userId, req.params.id);
    if (!existing) return reply.code(404).send({ error: "Opportunity not found" });

    const patch: Partial<OpportunityRecord> = {};
    if (req.body?.matchedRoleId) {
      const rp = (await repo.listRoles(userId)).find(
        (r) => r.id === req.body!.matchedRoleId
      );
      if (rp) {
        patch.matchedRoleId = rp.id;
        patch.attachedResumeName = rp.resumeFileName;
      }
    }
    if (typeof req.body?.subject === "string" || typeof req.body?.body === "string") {
      patch.emailDraft = {
        subject: req.body.subject ?? existing.emailDraft.subject,
        body: req.body.body ?? existing.emailDraft.body,
      };
    }

    const updated = await repo.updateOpportunity(userId, req.params.id, patch);
    return { opportunity: updated ? stripOpp(updated) : null };
  });

  const inFlightOpportunitySends = new Set<string>();

  const handleSendSingle = async (
    userId: string,
    jobId: string,
    triggerSource: MailRunRecord["triggerSource"] = "manual-send",
    sendOpts?: { strictVerifiedOnly?: boolean; enforceCooldown?: boolean }
  ) => {
    const lockKey = `${userId}:${jobId}`;
    if (inFlightOpportunitySends.has(lockKey)) {
      throw new Error(`Send already in progress for opportunity ${jobId}.`);
    }
    inFlightOpportunitySends.add(lockKey);
    try {
      const opp = await repo.findOpportunity(userId, jobId);
      if (!opp) return null;

      if (opp.mailStatus === "sent") {
        throw new Error(`Application already sent to ${opp.company} (${opp.recipientEmail}).`);
      }

      if (!opp.recipientEmail || !opp.recipientEmail.includes("@")) {
        throw new Error(
          `No public recruiter email published for ${opp.company}. Apply directly via ${opp.applyUrl || opp.sourceUrl}.`
        );
      }
      if (isRiskyOutreachAddress(opp.recipientEmail)) {
        await repo.updateOpportunity(userId, opp.id, {
          verificationStatus: "risky_contact",
          mailStatus: "skipped",
        });
        throw new Error(
          `Blocked sending to ${opp.recipientEmail}: non-recruiting, accommodation, or group address.`
        );
      }
      if (
        opp.verificationStatus === "invalid_or_bounced" ||
        opp.verificationStatus === "risky_contact" ||
        opp.verificationStatus === "no_public_contact"
      ) {
        throw new Error(
          `Blocked sending to ${opp.recipientEmail}: contact status is "${opp.verificationStatus}".`
        );
      }
      if (
        sendOpts?.strictVerifiedOnly &&
        ((opp.verificationStatus !== "verified_public" &&
          opp.verificationStatus !== "verified") ||
          !opp.contactSourceUrl)
      ) {
        throw new Error(
          `Blocked autonomous sending to ${opp.recipientEmail}: requires verified_public status and public source URL (status="${opp.verificationStatus || "unverified"}").`
        );
      }

      if (sendOpts?.enforceCooldown) {
        const recentlySent = await repo.hasRecentCompanyOutreach(
          userId,
          opp.company,
          opp.recipientEmail,
          14
        );
        if (recentlySent) {
          throw new Error(
            `Skipped duplicate outreach to ${opp.company} (${opp.recipientEmail}) — already contacted within 14 days.`
          );
        }
      }

      const suppressions = await repo.listSuppressions(userId);
      const recipLower = opp.recipientEmail.trim().toLowerCase();
      const recipDomain = normalizeDomain(recipLower.split("@")[1] || "");
      if (
        suppressions.some(
          (s) => s.email === recipLower || (s.domain && s.domain === recipDomain)
        )
      ) {
        throw new Error(
          `Blocked sending to ${opp.recipientEmail}: recipient is in suppression/opt-out list.`
        );
      }

      const roleProfile = (await repo.listRoles(userId)).find(
        (r) => r.id === opp.matchedRoleId
      );

      try {
        const delivery = await dispatchOpportunityMail({
          userId,
          opportunity: opp,
          roleProfile,
          outboxDir: repo.outboxDir,
          repo,
        });
        const updated = await repo.updateOpportunity(userId, jobId, {
          mailStatus: "sent",
        });
        await repo.insertMailRun({
          id: `mrun-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          userId,
          opportunityId: opp.id,
          roleId: roleProfile?.id || opp.matchedRoleId,
          roleName: roleProfile?.roleName || opp.role,
          company: opp.company,
          recipientEmail: opp.recipientEmail,
          attachedResume: delivery.attachedFile,
          triggerSource,
          status: "sent",
          deliveryMode: delivery.deliveryMode,
          messageId: delivery.messageId || "",
          gmailThreadId: delivery.threadId || "",
          errorMessage: "",
        });
        return { delivery, opportunity: updated ? stripOpp(updated) : null };
      } catch (err) {
        await repo.insertMailRun({
          id: `mrun-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          userId,
          opportunityId: opp.id,
          roleId: roleProfile?.id || opp.matchedRoleId,
          roleName: roleProfile?.roleName || opp.role,
          company: opp.company,
          recipientEmail: opp.recipientEmail,
          attachedResume: opp.attachedResumeName,
          triggerSource,
          status: "error",
          deliveryMode: "",
          messageId: "",
          errorMessage: err instanceof Error ? err.message : "Failed to dispatch email",
        });
        throw err;
      }
    } finally {
      inFlightOpportunitySends.delete(lockKey);
    }
  };

  app.post<{ Params: { id: string } }>(
    "/opportunities/:id/approve",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const updated = await repo.updateOpportunity(userId, req.params.id, {
        mailStatus: "queued",
      });
      if (!updated) return reply.code(404).send({ error: "Opportunity not found" });
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "opportunity.approved",
        entityType: "opportunity",
        entityId: req.params.id,
        details: { company: updated.company, role: updated.role },
      });
      return { opportunity: stripOpp(updated), approvalStatus: "approved" };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/opportunities/:id/reject",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const updated = await repo.updateOpportunity(userId, req.params.id, {
        mailStatus: "skipped",
      });
      if (!updated) return reply.code(404).send({ error: "Opportunity not found" });
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "opportunity.rejected",
        entityType: "opportunity",
        entityId: req.params.id,
        details: { company: updated.company },
      });
      return { opportunity: stripOpp(updated), approvalStatus: "rejected" };
    }
  );

  app.post<{ Body: { ids?: string[] } }>(
    "/opportunities/approve-batch",
    async (req) => {
      const userId = getUserId(req.headers);
      const list = await repo.listOpportunities(userId);
      const filterSet = Array.isArray(req.body?.ids)
        ? new Set(req.body.ids)
        : null;
      let approvedCount = 0;
      for (const opp of list) {
        if (opp.mailStatus === "sent" || !opp.recipientEmail) continue;
        if (filterSet && !filterSet.has(opp.id)) continue;
        await repo.updateOpportunity(userId, opp.id, { mailStatus: "queued" });
        approvedCount += 1;
      }
      return { approvedCount };
    }
  );

  app.post<{ Params: { id: string } }>("/send/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    try {
      const result = await handleSendSingle(userId, req.params.id, "manual-send");
      if (!result) return reply.code(404).send({ error: "Opportunity not found" });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Mail dispatch failed";
      const isValidationBlock =
        msg.includes("No public recruiter email") ||
        msg.includes("Application already sent") ||
        msg.includes("Blocked sending to") ||
        msg.includes("Blocked autonomous sending") ||
        msg.includes("cooldown") ||
        msg.includes("valid PDF resume");
      return reply.code(isValidationBlock ? 400 : 502).send({ error: msg });
    }
  });

  app.post<{ Body: { async?: boolean; dailyCap?: number } }>("/send-batch", async (req, reply) => {
    const userId = getUserId(req.headers);
    const settings = await repo.getMailSettings(userId);
    if (settings.approvalMode === "pause") {
      return {
        paused: true,
        dispatchedCount: 0,
        reason: "Mail sending is PAUSED. Turn Auto-Send Active ON first.",
        errors: [],
        deliveries: [],
        opportunities: (await repo.listOpportunities(userId)).map(stripOpp),
      };
    }
    const workerIngest = process.env.WORKER_INGEST_URL;
    if (req.body?.async && workerIngest) {
      const enq = await fetch(new URL("/enqueue", workerIngest).toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": JOBS_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          queue: "email-outreach",
          name: "manual-batch",
          data: { userId, dailyCap: req.body.dailyCap || settings.dailyCap },
        }),
      });
      if (enq.ok) {
        const queued = await enq.json();
        return reply.code(202).send({ queued: true, ...queued });
      }
    }
    const cap = Number(req.body?.dailyCap || settings.dailyCap || 15);
    const sentToday = await repo.countSentToday(userId, settings.scheduleTzOffset);
    const remaining = Math.max(0, cap - sentToday);

    const all = await repo.listOpportunities(userId);
    const unsent = all.filter((o) => o.mailStatus !== "sent" && o.mailStatus !== "skipped");
    const withEmail = unsent.filter(
      (o) =>
        Boolean(o.recipientEmail && o.recipientEmail.includes("@")) &&
        !isRiskyOutreachAddress(o.recipientEmail) &&
        o.verificationStatus !== "invalid_or_bounced" &&
        o.verificationStatus !== "risky_contact" &&
        o.verificationStatus !== "no_public_contact"
    );
    const noEmailCount = unsent.length - withEmail.length;
    const seenBatchCompanies = new Set<string>();
    const uniqueCompanyQueue = withEmail.filter((o) => {
      const ck = normalizeCompanyName(o.company) || o.company.toLowerCase();
      if (seenBatchCompanies.has(ck)) return false;
      seenBatchCompanies.add(ck);
      return true;
    });
    const queued = uniqueCompanyQueue.slice(0, remaining);
    const dispatched = [];
    const errors: string[] = [];
    for (const opp of queued) {
      try {
        const res = await handleSendSingle(userId, opp.id, "manual-batch", {
          strictVerifiedOnly: false,
          enforceCooldown: true,
        });
        if (res) dispatched.push(res.delivery);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed for ${opp.company}`);
      }
    }

    let reason = "";
    if (dispatched.length === 0) {
      if (remaining <= 0) {
        reason = `Daily cap reached (${sentToday}/${cap} sent today). Increase Cap to send more.`;
      } else if (errors.length > 0) {
        reason = errors[0];
      } else if (noEmailCount > 0 && queued.length === 0) {
        reason = `All ${unsent.length} queued items are Apply-Link only (no HR email published). Click Run Auto-Discovery or use Apply Copilot.`;
      } else {
        reason = "No eligible queued emails found. Click Run Auto-Discovery first.";
      }
    }

    return {
      dispatchedCount: dispatched.length,
      remainingQuota: Math.max(0, remaining - dispatched.length),
      noEmailCount,
      errors,
      reason,
      deliveries: dispatched,
      opportunities: (await repo.listOpportunities(userId)).map(stripOpp),
    };
  });

  app.post<{ Params: { id: string } }>(
    "/opportunities/:id/enrich-contact",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const opp = await repo.findOpportunity(userId, req.params.id);
      if (!opp) return reply.code(404).send({ error: "Opportunity not found" });

      const [suppressions, roles] = await Promise.all([
        repo.listSuppressions(userId),
        repo.listRoles(userId),
      ]);
      const suppressedEmails = new Set(suppressions.map((s) => s.email.toLowerCase()));
      const suppressedDomains = new Set(
        suppressions.map((s) => s.domain.toLowerCase()).filter(Boolean)
      );

      const enriched = await enrichCompanyWebsiteAndHrContacts({
        companyName: opp.company,
        applyUrl: opp.applyUrl || opp.sourceUrl,
      });

      const topContact = enriched.contacts[0];
      if (!topContact) {
        return {
          found: false,
          officialWebsite: enriched.officialWebsite,
          careersUrl: enriched.careersUrl,
          message: `Checked ${enriched.pagesChecked} official pages for ${opp.company}; no public HR email published.`,
          opportunity: stripOpp(opp),
        };
      }

      const verified = await verifyContactEmail({
        email: topContact.email,
        isPublishedPublicly: true,
        isOfficialDomain: topContact.isOfficialDomain,
        suppressedEmails,
        suppressedDomains,
      });

      if (verified.status !== "verified_public") {
        return {
          found: false,
          candidateEmail: verified.email,
          verificationStatus: verified.status,
          message: verified.details.reason,
          opportunity: stripOpp(opp),
        };
      }

      const matchedRole = roles.find((r) => r.id === opp.matchedRoleId) || roles[0];
      const verifiedProfile = matchedRole?.parsedProfile;
      const draft = await generateEmailWithSlm({
        roleName: opp.role,
        targetRoleName: matchedRole?.roleName || opp.role,
        company: opp.company,
        recruiterName: topContact.recruiterName,
        opportunityType: opp.opportunityType || "internship",
        location: opp.location,
        techStack: opp.techStack,
        jdSummary: opp.jdSummary,
        resumeFileName: opp.attachedResumeName,
        candidateName: verifiedProfile?.candidateName || "Om Maurya",
        verifiedSkills:
          verifiedProfile?.skills && verifiedProfile.skills.length > 0
            ? verifiedProfile.skills
            : matchedRole?.keywords || opp.techStack,
        verifiedProjects: verifiedProfile?.projects || [],
        education: verifiedProfile?.education || [],
        githubUrl: verifiedProfile?.githubUrl || "",
        linkedinUrl: verifiedProfile?.linkedinUrl || "",
        portfolioUrl: verifiedProfile?.portfolioUrl || "",
        companySummary: enriched.companySummary,
        industry: enriched.industry,
      });

      const updated = await repo.updateOpportunity(userId, opp.id, {
        recipientEmail: verified.email,
        contactName: topContact.recruiterName,
        verificationStatus: verified.status,
        contactSourceUrl: topContact.sourceUrl,
        contactCheckedAt: enriched.checkedAt,
        contactEvidenceSnippet: topContact.evidenceSnippet,
        mailStatus: opp.mailStatus === "sent" ? "sent" : "queued",
        emailDraft: draft,
      });

      return {
        found: true,
        email: verified.email,
        verificationStatus: verified.status,
        sourceUrl: topContact.sourceUrl,
        opportunity: updated ? stripOpp(updated) : stripOpp(opp),
      };
    }
  );

  app.get("/campaign/status", async (req) => {
    const userId = getUserId(req.headers);
    const settings = await repo.getMailSettings(userId);
    const campaignDate = getLocalDateKey(settings.scheduleTzOffset);
    const [campaign, sentToday, allOpps] = await Promise.all([
      repo.getTodayEmailCampaign(userId, campaignDate),
      repo.countSentToday(userId, settings.scheduleTzOffset),
      repo.listOpportunities(userId),
    ]);
    const targetCount = Math.min(10, settings.dailyCap || 10);
    const readyToEmailCount = allOpps.filter(
      (o) =>
        o.mailStatus !== "sent" &&
        o.mailStatus !== "skipped" &&
        Boolean(o.recipientEmail && o.recipientEmail.includes("@")) &&
        !isRiskyOutreachAddress(o.recipientEmail) &&
        o.verificationStatus !== "invalid_or_bounced" &&
        o.verificationStatus !== "risky_contact" &&
        o.verificationStatus !== "no_public_contact"
    ).length;
    const applyLinkCount = allOpps.filter(
      (o) => o.mailStatus !== "sent" && (!o.recipientEmail || !o.recipientEmail.includes("@"))
    ).length;

    return {
      campaign: campaign || {
        id: `camp-${userId}-${campaignDate}`,
        userId,
        campaignDate,
        targetCount,
        sentCount: sentToday,
        failedCount: 0,
        verifiedLeadsFound: readyToEmailCount,
        companiesResearched: 0,
        status: sentToday >= targetCount ? "completed" : "idle",
        summaryLog: [],
        lastError: "",
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
      },
      sentToday,
      targetCount,
      remaining: Math.max(0, targetCount - sentToday),
      readyToEmailCount,
      applyLinkCount,
      isRunning: activeCampaignUsers.has(userId),
    };
  });

  app.post<{
    Body: {
      dailyTarget?: number;
      slotKey?: string;
      triggerSource?: "scheduled-cron" | "manual-batch";
      maxRounds?: number;
      async?: boolean;
    };
  }>("/campaign/run-daily", async (req, reply) => {
    const userId = getUserId(req.headers);
    const settings = await repo.getMailSettings(userId);
    const campaignDate = getLocalDateKey(settings.scheduleTzOffset);
    const triggerSource = req.body?.triggerSource || "manual-batch";
    const slotKey = typeof req.body?.slotKey === "string" ? req.body.slotKey.trim() : "";
    const runAsync = Boolean(req.body?.async);

    if (activeCampaignUsers.has(userId)) {
      if (runAsync) {
        const curCamp = await repo.getTodayEmailCampaign(userId, campaignDate);
        return reply.code(202).send({
          started: true,
          alreadyRunning: true,
          isRunning: true,
          sentToday: curCamp?.sentCount ?? 0,
          targetCount: curCamp?.targetCount ?? 10,
          campaign: curCamp,
        });
      }
      return reply.code(409).send({
        error: "Daily email campaign is already running for this workspace.",
        alreadyRunning: true,
      });
    }

    if (triggerSource === "scheduled-cron" && settings.approvalMode === "pause") {
      return {
        paused: true,
        sentCount: 0,
        reason: "Mail automation is PAUSED. Turn Auto-Send Active ON first.",
      };
    }

    activeCampaignUsers.add(userId);
    const logs: string[] = [];
    const pushLog = (msg: string) => {
      const ts = new Date().toISOString().slice(11, 19);
      logs.push(`[${ts} UTC] ${msg}`);
    };

    const existingCamp = await repo.getTodayEmailCampaign(userId, campaignDate);
    let sentToday = await repo.countSentToday(userId, settings.scheduleTzOffset);
    const requestedTarget = Number(req.body?.dailyTarget || 10);
    const targetCount = Math.max(
      1,
      Math.min(requestedTarget, Number(settings.dailyCap || 50))
    );
    let failedCount = existingCamp?.failedCount || 0;
    let verifiedLeadsFound = existingCamp?.verifiedLeadsFound || 0;
    let companiesResearched = existingCamp?.companiesResearched || 0;

    const persistCampaign = async (
      status: EmailCampaignRecord["status"],
      lastError = ""
    ) =>
      repo.upsertEmailCampaign({
        id: existingCamp?.id || `camp-${userId}-${campaignDate}`,
        userId,
        campaignDate,
        targetCount,
        sentCount: sentToday,
        failedCount,
        verifiedLeadsFound,
        companiesResearched,
        status,
        summaryLog: [...(existingCamp?.summaryLog || []).slice(-20), ...logs],
        lastError,
        startedAt: existingCamp?.startedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt:
          status === "completed" || status === "partial_shortage" || status === "error"
            ? new Date().toISOString()
            : null,
      });

    try {
      const gmail = await inspectMailAuth(userId, repo);
      if (!gmail.connected) {
        const errMsg =
          gmail.lastError ||
          "Gmail is not connected or OAuth expired. Connect Gmail OAuth2 in Internships & Mail.";
        pushLog(`Aborted: ${errMsg}`);
        const saved = await persistCampaign("error", errMsg);
        activeCampaignUsers.delete(userId);
        return reply.code(400).send({ error: errMsg, campaign: saved });
      }

      if (sentToday >= targetCount) {
        pushLog(`Daily target already achieved (${sentToday}/${targetCount} sent today).`);
        if (slotKey) {
          await repo.updateMailSettings(userId, { lastAutoSlot: slotKey });
        }
        const saved = await persistCampaign("completed");
        activeCampaignUsers.delete(userId);
        return {
          completed: true,
          sentToday,
          targetCount,
          dispatchedNow: 0,
          campaign: saved,
        };
      }

      pushLog(
        `Campaign started via ${gmail.email} — Goal: ${targetCount} unique emails (already sent today: ${sentToday}).`
      );
      const initialRunning = await persistCampaign("running");

      const executeCampaign = async () => {
        try {
          let dispatchedNow = 0;

          const drainVerifiedQueue = async () => {
            const all = await repo.listOpportunities(userId);
            const candidates = all.filter(
              (o) =>
                o.mailStatus !== "sent" &&
                o.mailStatus !== "skipped" &&
                Boolean(o.recipientEmail && o.recipientEmail.includes("@")) &&
                Boolean(o.contactSourceUrl) &&
                !isRiskyOutreachAddress(o.recipientEmail) &&
                (o.verificationStatus === "verified_public" ||
                  o.verificationStatus === "verified")
            );
            for (const opp of candidates) {
              if (sentToday >= targetCount) break;
              try {
                const res = await handleSendSingle(userId, opp.id, triggerSource, {
                  strictVerifiedOnly: true,
                  enforceCooldown: true,
                });
                if (res) {
                  sentToday += 1;
                  dispatchedNow += 1;
                  pushLog(
                    `SENT (${sentToday}/${targetCount}): ${opp.company} <${opp.recipientEmail}> [${opp.role}] via ${opp.attachedResumeName} (msgId=${res.delivery.messageId})`
                  );
                }
              } catch (err) {
                const msg = err instanceof Error ? err.message : "Dispatch failed";
                if (!msg.includes("within 14 days") && !msg.includes("already sent")) {
                  failedCount += 1;
                }
                pushLog(`Skipped ${opp.company}: ${msg}`);
              }
            }
          };

          await drainVerifiedQueue();

          if (sentToday < targetCount) {
            const all = await repo.listOpportunities(userId);
            const unenriched = all
              .filter(
                (o) =>
                  o.mailStatus !== "sent" &&
                  o.mailStatus !== "skipped" &&
                  (!o.recipientEmail || !o.recipientEmail.includes("@"))
              )
              .slice(0, 6);
            for (const opp of unenriched) {
              if (sentToday >= targetCount) break;
              const enriched = await enrichCompanyWebsiteAndHrContacts({
                companyName: opp.company,
                applyUrl: opp.applyUrl || opp.sourceUrl,
              });
              companiesResearched += 1;
              const top = enriched.contacts[0];
              if (top) {
                const verified = await verifyContactEmail({
                  email: top.email,
                  isPublishedPublicly: true,
                  isOfficialDomain: top.isOfficialDomain,
                });
                if (verified.status === "verified_public") {
                  verifiedLeadsFound += 1;
                  await repo.updateOpportunity(userId, opp.id, {
                    recipientEmail: verified.email,
                    contactName: top.recruiterName,
                    verificationStatus: verified.status,
                    contactSourceUrl: top.sourceUrl,
                    contactCheckedAt: enriched.checkedAt,
                    contactEvidenceSnippet: top.evidenceSnippet,
                    mailStatus: "queued",
                  });
                  pushLog(`Enriched HR contact for ${opp.company}: ${verified.email} (${verified.status})`);
                }
              }
            }
            await drainVerifiedQueue();
          }

          const maxRounds = Math.max(1, Math.min(4, Number(req.body?.maxRounds || 3)));
          for (let round = 0; round < maxRounds && sentToday < targetCount; round++) {
            pushLog(`Discovery Round ${round + 1}/${maxRounds}: scanning ATS boards, startup directories & HR contacts...`);
            await persistCampaign("running");
            const disc = await runDiscoveryAndPersist({
              userId,
              roundIndex: round + Math.floor(Date.now() / 600_000),
            });
            companiesResearched += disc.telemetry.companiesDiscovered;
            verifiedLeadsFound += disc.telemetry.verifiedContacts;
            pushLog(
              `Round ${round + 1} result: ${disc.telemetry.companiesDiscovered} companies, ${disc.telemetry.listingsFound} listings, ${disc.created.length} matched, ${disc.telemetry.verifiedContacts} verified HR contacts.`
            );
            await drainVerifiedQueue();
          }

          if (slotKey) {
            await repo.updateMailSettings(userId, { lastAutoSlot: slotKey });
          }

          const finalStatus: EmailCampaignRecord["status"] =
            sentToday >= targetCount ? "completed" : "partial_shortage";
          if (sentToday < targetCount) {
            pushLog(
              `Campaign finished with ${sentToday}/${targetCount} verified submissions. All remaining discovered listings lacked verified public HR contacts (never fabricated).`
            );
          } else {
            pushLog(`Daily Target Achieved: ${sentToday}/${targetCount} unique application emails submitted via Gmail.`);
          }

          const saved = await persistCampaign(finalStatus);
          return {
            completed: sentToday >= targetCount,
            sentToday,
            targetCount,
            dispatchedNow,
            campaign: saved,
            opportunities: (await repo.listOpportunities(userId)).map(stripOpp),
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Campaign run failed";
          pushLog(`Campaign error: ${msg}`);
          await persistCampaign("error", msg);
          throw err;
        } finally {
          activeCampaignUsers.delete(userId);
        }
      };

      if (runAsync) {
        void executeCampaign().catch(() => undefined);
        return reply.code(202).send({
          started: true,
          isRunning: true,
          sentToday,
          targetCount,
          dispatchedNow: 0,
          campaign: initialRunning,
        });
      }

      try {
        return await executeCampaign();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Campaign run failed";
        const latestCamp = await repo.getTodayEmailCampaign(userId, campaignDate);
        return reply.code(500).send({ error: msg, campaign: latestCamp });
      }
    } catch (err) {
      activeCampaignUsers.delete(userId);
      const msg = err instanceof Error ? err.message : "Campaign initialization failed";
      return reply.code(500).send({ error: msg });
    }
  });

  return app;
}

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildJobsMailerApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
