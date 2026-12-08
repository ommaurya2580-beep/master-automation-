import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { JOBS_CONFIG } from "./config.js";
import {
  crawlOfficialCareerUrl,
  crawlPublicStartupFeeds,
  matchBestRoleProfile,
} from "./crawler.js";
import { dispatchOpportunityMail, generateEmailWithSlm } from "./mailer.js";
import { createJobsMailRepository, type RoleWithBuffer } from "./pg-store.js";
import type { OpportunityRecord } from "./store.js";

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

export function buildJobsMailerApp(dataDir?: string): FastifyInstance {
  const app = Fastify({ logger: false });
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
      const redirectUri = req.query.redirectUri || "";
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
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("state", state);

      return { url: url.toString(), state };
    }
  );

  // Google Gmail OAuth2 Callback
  app.get<{ Querystring: { code?: string; state?: string } }>(
    "/oauth/callback",
    async (req, reply) => {
      const { code, state } = req.query;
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
      };
      if (!tokenData.access_token) {
        return reply.code(400).send({ error: "Failed to exchange Google code" });
      }

      const profileRes = await fetch(
        "https://www.googleapis.com/oauth2/v2/userinfo",
        { headers: { authorization: `Bearer ${tokenData.access_token}` } }
      );
      const profile = (await profileRes.json()) as { email?: string };
      const email = profile.email || "user@gmail.com";

      await fetch(buildVaultUrl("/vault/internal/upsert-oauth"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": JOBS_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          userId,
          id: "cred-gmail",
          provider: "Gmail API (OAuth2 / SMTP)",
          label: email,
          secret: JSON.stringify({
            type: "oauth2",
            email,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token || tokenData.access_token,
          }),
          scopes: ["gmail.send", "userinfo.email"],
        }),
      });

      return reply
        .type("text/html")
        .send(
          `<html><body style="font-family:sans-serif;padding:24px;"><h3>Gmail Connected (${escapeHtml(email)})</h3><p>You can close this window and return to Cadence.</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth',provider:'gmail'},'*');window.close();}</script></body></html>`
        );
    }
  );

  app.get("/roles", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repo.listRoles(userId);
    return { roles: list.map(stripRole) };
  });

  app.post<{
    Body: {
      roleName?: string;
      keywords?: string[];
      resumeFileName?: string;
      pdfBase64?: string;
    };
  }>("/roles", async (req, reply) => {
    const userId = getUserId(req.headers);
    const roleName = (req.body?.roleName || "").trim();
    if (!roleName) {
      return reply.code(400).send({ error: "roleName is required" });
    }
    const keywords = Array.isArray(req.body?.keywords)
      ? req.body.keywords
      : ["Internship", "Software"];
    const resumeFileName =
      req.body?.resumeFileName?.trim() ||
      `Resume_${roleName.replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;

    const saved = await repo.saveRoleWithPdf({
      userId,
      roleName,
      keywords,
      resumeFileName,
      pdfBase64: req.body?.pdfBase64,
    });
    return reply.code(201).send({ role: stripRole(saved) });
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

    const saved = await repo.saveRoleWithPdf({
      userId,
      roleId: existing.id,
      roleName: existing.roleName,
      keywords: existing.keywords,
      resumeFileName: req.body?.resumeFileName || existing.resumeFileName,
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

  app.patch<{
    Params: { id: string };
    Body: { enabled?: boolean; keywords?: string[] };
  }>("/roles/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const updated = await repo.updateRole(userId, req.params.id, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(Array.isArray(req.body?.keywords)
        ? { keywords: req.body.keywords }
        : {}),
    });
    if (!updated) return reply.code(404).send({ error: "Role not found" });
    return { role: stripRole(updated) };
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

  const handleSendSingle = async (userId: string, jobId: string) => {
    const opp = await repo.findOpportunity(userId, jobId);
    if (!opp) return null;
    const roleProfile = (await repo.listRoles(userId)).find(
      (r) => r.id === opp.matchedRoleId
    );

    const delivery = await dispatchOpportunityMail({
      userId,
      opportunity: opp,
      roleProfile,
      outboxDir: repo.outboxDir,
    });
    const updated = await repo.updateOpportunity(userId, jobId, {
      mailStatus: "sent",
    });
    return { delivery, opportunity: updated ? stripOpp(updated) : null };
  };

  app.post<{ Params: { id: string } }>("/send/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const result = await handleSendSingle(userId, req.params.id);
    if (!result) return reply.code(404).send({ error: "Opportunity not found" });
    return result;
  });

  app.post<{ Body: { dailyCap?: number } }>("/send-batch", async (req) => {
    const userId = getUserId(req.headers);
    const cap = Number(req.body?.dailyCap || 15);
    const all = await repo.listOpportunities(userId);
    const sentToday = all.filter((o) => o.mailStatus === "sent").length;
    const remaining = Math.max(0, cap - sentToday);

    const queued = all.filter((o) => o.mailStatus !== "sent").slice(0, remaining);
    const dispatched = [];
    for (const opp of queued) {
      const res = await handleSendSingle(userId, opp.id);
      if (res) dispatched.push(res.delivery);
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
