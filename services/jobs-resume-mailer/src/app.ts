import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { JOBS_CONFIG } from "./config.js";
import {
  crawlOfficialCareerUrl,
  crawlPublicStartupFeeds,
  matchBestRoleProfile,
} from "./crawler.js";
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
import type {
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
  return valid.length > 0 ? Array.from(new Set(valid)).slice(0, 6) : ["09:30"];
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

function isAllowedOAuthRedirectUri(rawUri: string): boolean {
  if (!rawUri) return false;
  try {
    const parsed = new URL(rawUri);
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === "localhost" || host === "127.0.0.1";
    const isVercel = host.endsWith(".vercel.app");
    const corsOrigin = process.env.CORS_ORIGIN || "";
    const matchesCors = corsOrigin ? parsed.origin === corsOrigin : false;
    if (!parsed.pathname.endsWith("/api/v1/mail/oauth/callback")) return false;
    if (parsed.protocol === "https:") return isVercel || isLocal || matchesCors;
    if (parsed.protocol === "http:") return isLocal || matchesCors;
    return false;
  } catch {
    return false;
  }
}

export function buildJobsMailerApp(dataDir?: string): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
  const repo = createJobsMailRepository(dataDir || JOBS_CONFIG.dataDir);

  const getUserId = (headers: Record<string, string | string[] | undefined>) => {
    const hdr = headers["x-user-id"];
    return typeof hdr === "string" && hdr.trim() ? hdr.trim() : "usr_01_om_maurya";
  };

  app.addHook("preHandler", async (req, reply) => {
    const fwd = req.headers["x-user-id"];
    if (typeof fwd === "string" && fwd.trim()) {
      if (req.headers["x-internal-secret"] !== JOBS_CONFIG.internalSecret) {
        return reply.code(401).send({ error: "Untrusted forwarded user header" });
      }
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
  app.get<{ Querystring: { redirectUri?: string } }>(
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
      const state = signOAuthState(
        {
          userId,
          nonce: crypto.randomBytes(8).toString("hex"),
          redirectUri,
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

      return reply
        .type("text/html")
        .send(
          `<html><body style="font-family:sans-serif;padding:24px;"><h3>Gmail Connected (${escapeHtml(email)})</h3><p>You can close this window and return to Cadence.</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth',provider:'gmail'},window.location.origin);window.close();}</script></body></html>`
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
    const saved = await repo.updateMailSettings(userId, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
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

    await repo.insertAuditLog({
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
    await repo.insertAuditLog({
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
    const keywords = Array.isArray(skillInput) && skillInput.length > 0
      ? skillInput
      : ["Internship", "Software"];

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
      pdfBase64: existingResume ? undefined : req.body?.pdfBase64,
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
    const updated = await repo.updateRole(userId, req.params.id, {
      ...(typeof req.body?.roleName === "string" && req.body.roleName.trim()
        ? { roleName: req.body.roleName.trim() }
        : {}),
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(Array.isArray(skillInput) ? { keywords: skillInput, requiredSkills: skillInput } : {}),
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
    return { role: stripRole(updated) };
  });

  app.delete<{ Params: { id: string } }>("/roles/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const ok = await repo.deleteRole(userId, req.params.id);
    if (!ok) return reply.code(404).send({ error: "Role not found" });
    await repo.insertAuditLog({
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

  app.post<{ Body: { careerUrl?: string } }>("/discover", async (req, reply) => {
    const userId = getUserId(req.headers);
    const roles = await repo.listRoles(userId);
    if (roles.length === 0) {
      return reply.code(400).send({
        error: "Add at least one Target Role + PDF Resume before crawling internships.",
      });
    }

    const rawList = [];
    if (req.body?.careerUrl && req.body.careerUrl.startsWith("http")) {
      const crawled = await crawlOfficialCareerUrl(req.body.careerUrl);
      if (crawled) rawList.push(crawled);
    }

    if (rawList.length === 0) {
      const feeds = await crawlPublicStartupFeeds();
      rawList.push(...feeds.slice(0, 2));
    }

    const created: OpportunityRecord[] = [];
    for (const raw of rawList) {
      const { roleProfile, matchScore } = matchBestRoleProfile(raw, roles);
      const draft = await generateEmailWithSlm({
        roleName: raw.role,
        company: raw.company,
        jdSummary: raw.jdSummary,
        resumeFileName: roleProfile.resumeFileName,
      });

      created.push({
        id: `job-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        userId,
        role: raw.role,
        company: raw.company,
        location: raw.location,
        stipend: raw.stipend,
        source: raw.source,
        sourceUrl: raw.sourceUrl,
        matchedRoleId: roleProfile.id,
        attachedResumeName: roleProfile.resumeFileName,
        matchScore,
        postedAgo: "Just now",
        techStack: raw.techStack,
        recipientEmail: raw.recipientEmail,
        mailStatus: "queued",
        jdSummary: raw.jdSummary,
        tailoredResume: {
          headline: `${roleProfile.roleName} · ${roleProfile.keywords.slice(0, 3).join(", ")}`,
          targetSummary: `Matched to ${roleProfile.roleName} with dedicated uploaded resume (${roleProfile.resumeFileName}).`,
          highlightedSkills: roleProfile.keywords,
          featuredProjects: [
            {
              name: "Role Portfolio Highlight",
              impact: "Matched against target role keywords and uploaded resume.",
              stack: roleProfile.keywords.slice(0, 4),
            },
          ],
          atsScore: matchScore,
        },
        emailDraft: draft,
      });
    }

    await repo.addOpportunities(created);
    const allOpps = await repo.listOpportunities(userId);
    return {
      discoveredCount: created.length,
      added: created.map(stripOpp),
      opportunities: allOpps.map(stripOpp),
    };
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

  const handleSendSingle = async (
    userId: string,
    jobId: string,
    triggerSource: MailRunRecord["triggerSource"] = "manual-send"
  ) => {
    const opp = await repo.findOpportunity(userId, jobId);
    if (!opp) return null;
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
  };

  app.post<{ Params: { id: string } }>("/send/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    try {
      const result = await handleSendSingle(userId, req.params.id, "manual-send");
      if (!result) return reply.code(404).send({ error: "Opportunity not found" });
      return result;
    } catch (err) {
      return reply.code(502).send({
        error: err instanceof Error ? err.message : "Mail dispatch failed",
      });
    }
  });

  app.post<{ Body: { dailyCap?: number } }>("/send-batch", async (req) => {
    const userId = getUserId(req.headers);
    const settings = await repo.getMailSettings(userId);
    const cap = Number(req.body?.dailyCap || settings.dailyCap || 15);
    const all = await repo.listOpportunities(userId);
    const sentToday = all.filter((o) => o.mailStatus === "sent").length;
    const remaining = Math.max(0, cap - sentToday);

    const queued = all.filter((o) => o.mailStatus !== "sent").slice(0, remaining);
    const dispatched = [];
    for (const opp of queued) {
      try {
        const res = await handleSendSingle(userId, opp.id, "manual-batch");
        if (res) dispatched.push(res.delivery);
      } catch {
        // Error recorded in mail_runs; continue with remaining batch items
      }
    }

    return {
      dispatchedCount: dispatched.length,
      deliveries: dispatched,
      opportunities: (await repo.listOpportunities(userId)).map(stripOpp),
    };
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
