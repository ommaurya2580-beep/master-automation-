import Fastify, { type FastifyInstance } from "fastify";
import { JOBS_CONFIG } from "./config.ts";
import {
  crawlOfficialCareerUrl,
  crawlPublicStartupFeeds,
  matchBestRoleProfile,
} from "./crawler.ts";
import { dispatchOpportunityMail, generateEmailWithSlm } from "./mailer.ts";
import { JobsMailStore, type OpportunityRecord } from "./store.ts";

function stripRole(r: ReturnType<JobsMailStore["listRoles"]>[number]) {
  const { resumePath: _p, userId: _u, ...rest } = r;
  return rest;
}

function stripOpp(o: OpportunityRecord) {
  const { userId: _u, ...rest } = o;
  return rest;
}

export function buildJobsMailerApp(dataDir?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const store = new JobsMailStore(dataDir || JOBS_CONFIG.dataDir);

  const getUserId = (headers: Record<string, string | string[] | undefined>) => {
    const hdr = headers["x-user-id"];
    return typeof hdr === "string" && hdr.trim() ? hdr.trim() : "usr_01_om_maurya";
  };

  app.get("/health", async () => ({
    service: "jobs-resume-mailer",
    status: "healthy",
    port: JOBS_CONFIG.port,
    capabilities: ["multi-role-pdf-vault", "startup-official-crawler", "nodemailer-attachment"],
  }));

  app.get("/roles", async (req) => {
    const userId = getUserId(req.headers);
    return { roles: store.listRoles(userId).map(stripRole) };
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
      `Om_Maurya_${roleName.replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;

    const saved = store.saveRoleWithPdf({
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
    const existing = store.listRoles(userId).find((r) => r.id === req.params.id);
    if (!existing) return reply.code(404).send({ error: "Role profile not found" });

    const saved = store.saveRoleWithPdf({
      userId,
      roleId: existing.id,
      roleName: existing.roleName,
      keywords: existing.keywords,
      resumeFileName: req.body?.resumeFileName || existing.resumeFileName,
      pdfBase64: req.body?.pdfBase64,
    });

    // Update queued opportunities using this role
    for (const opp of store.listOpportunities(userId)) {
      if (opp.matchedRoleId === existing.id) {
        store.updateOpportunity(userId, opp.id, {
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
    const updated = store.updateRole(userId, req.params.id, {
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
    return {
      opportunities: store.listOpportunities(userId).map(stripOpp),
    };
  });

  app.post<{ Body: { careerUrl?: string } }>("/discover", async (req) => {
    const userId = getUserId(req.headers);
    const roles = store.listRoles(userId);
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
              name: "Cadence Career & Repo Ops",
              impact: "Built microservices API Gateway, GitHub AST maintainer, and multi-role mail automation.",
              stack: ["Next.js", "TypeScript", "Fastify", "Docker"],
            },
          ],
          atsScore: matchScore,
        },
        emailDraft: draft,
      });
    }

    store.addOpportunities(created);
    return {
      discoveredCount: created.length,
      added: created.map(stripOpp),
      opportunities: store.listOpportunities(userId).map(stripOpp),
    };
  });

  app.patch<{
    Params: { id: string };
    Body: { matchedRoleId?: string; subject?: string; body?: string };
  }>("/opportunities/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const existing = store.findOpportunity(userId, req.params.id);
    if (!existing) return reply.code(404).send({ error: "Opportunity not found" });

    const patch: Partial<OpportunityRecord> = {};
    if (req.body?.matchedRoleId) {
      const rp = store.listRoles(userId).find((r) => r.id === req.body!.matchedRoleId);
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

    const updated = store.updateOpportunity(userId, req.params.id, patch);
    return { opportunity: updated ? stripOpp(updated) : null };
  });

  const handleSendSingle = async (
    userId: string,
    jobId: string
  ) => {
    const opp = store.findOpportunity(userId, jobId);
    if (!opp) return null;
    const roleProfile = store
      .listRoles(userId)
      .find((r) => r.id === opp.matchedRoleId);

    const delivery = await dispatchOpportunityMail({
      userId,
      opportunity: opp,
      roleProfile,
      outboxDir: store.outboxDir,
    });
    const updated = store.updateOpportunity(userId, jobId, {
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
    const all = store.listOpportunities(userId);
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
      opportunities: store.listOpportunities(userId).map(stripOpp),
    };
  });

  return app;
}
