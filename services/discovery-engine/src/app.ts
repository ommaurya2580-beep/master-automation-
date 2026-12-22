import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { DISCOVERY_CONFIG } from "./config.js";
import { timingSafeEqualSecret } from "./security.js";
import { generateDynamicQueries } from "./query-engine.js";
import {
  getSourceCatalog,
  probeCompanyCareerDomain,
  runDiscoveryConnectors,
  type FetchTextFn,
} from "./connectors.js";
import { researchCompanyDomain } from "./intelligence.js";
import { classifyAndScoreOpportunity } from "./matcher.js";
import { verifyPublicContact, type MxLookupFn } from "./contact-verifier.js";
import { DiscoveryScheduler } from "./scheduler.js";
import { DiscoveryStore } from "./store.js";

export async function buildDiscoveryApp(
  store: DiscoveryStore,
  options?: { fetcher?: FetchTextFn; mxLookup?: MxLookupFn; scheduler?: DiscoveryScheduler }
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (
        origin.startsWith("http://localhost:") ||
        origin.startsWith("http://127.0.0.1:") ||
        origin.endsWith(".pages.dev") ||
        DISCOVERY_CONFIG.corsOrigins.includes(origin)
      ) {
        return cb(null, true);
      }
      return cb(new Error("CORS origin not allowed"), false);
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-discovery-secret"],
  });

  function requireDiscoveryAuth(req: FastifyRequest, reply: FastifyReply): boolean {
    const provided = String(req.headers["x-discovery-secret"] || "");
    if (!provided || !timingSafeEqualSecret(provided, DISCOVERY_CONFIG.discoverySecret)) {
      reply.code(403).send({ error: "Forbidden: valid x-discovery-secret required" });
      return false;
    }
    return true;
  }

  app.get("/health", async () => ({
    service: "cadence-discovery-engine",
    status: "healthy",
    isolated: true,
    storage: store.storageMode,
    serperConfigured: Boolean(DISCOVERY_CONFIG.serperApiKey),
  }));

  app.get("/api/discovery/sources", async (_req, _reply) => ({
    sources: getSourceCatalog(),
  }));

  app.post<{
    Body: {
      roles?: string[];
      skills?: string[];
      locations?: string[];
      includeStartupEnquiry?: boolean;
    };
  }>("/api/discovery/queries/preview", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const plan = generateDynamicQueries({
      roles: req.body?.roles || [],
      skills: req.body?.skills || [],
      locations: req.body?.locations || [],
      includeStartupEnquiry: req.body?.includeStartupEnquiry,
    });
    return { plan };
  });

  app.post<{ Body: { domain: string } }>("/api/discovery/probe-domain", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const domain = (req.body?.domain || "").trim();
    if (!domain) return reply.code(400).send({ error: "domain is required" });
    try {
      const probed = await probeCompanyCareerDomain(domain, options?.fetcher);
      return probed;
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : "Probe rejected",
      });
    }
  });

  app.post<{
    Body: {
      userId?: string;
      triggerSource?: string;
      roles?: string[];
      skills?: string[];
      locations?: string[];
      atsTargets?: Array<{ provider: string; slug: string; domain: string; name: string }>;
      careerDomains?: string[];
      includePublicFeeds?: boolean;
    };
  }>("/api/discovery/runs", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const body = req.body || {};
    const queryPlan = generateDynamicQueries({
      roles: body.roles || [],
      skills: body.skills || [],
      locations: body.locations || [],
    });

    const run = await store.createRun({
      userId: body.userId || "system",
      triggerSource: body.triggerSource || "manual",
      queriesGenerated: queryPlan.totalQueries,
    });

    let companiesDiscovered = 0;
    let opportunitiesDiscovered = 0;
    let duplicatesMerged = 0;

    try {
      const connectorResults = await runDiscoveryConnectors({
        roles: body.roles || [],
        atsTargets: body.atsTargets || [],
        careerDomains: body.careerDomains || [],
        includePublicFeeds: body.includePublicFeeds ?? true,
        fetcher: options?.fetcher,
      });

      for (const cr of connectorResults) {
        await store.recordSourceStatus({
          runId: run.id,
          sourceName: cr.sourceName,
          category: cr.category,
          status: cr.status,
          recordsFound: cr.recordsFound,
          errorMessage: cr.errorMessage,
          durationMs: cr.durationMs,
        });

        for (const rawJob of cr.jobs) {
          const res = await store.ingestOpportunity(rawJob);
          if (res.companyInserted) companiesDiscovered++;
          if (res.inserted) opportunitiesDiscovered++;
          else duplicatesMerged++;
        }
      }

      const completed = await store.finishRun(run.id, {
        companiesDiscovered,
        opportunitiesDiscovered,
        duplicatesMerged,
        status: "COMPLETED",
      });
      const coverage = await store.getRunCoverage(run.id);

      return reply.code(201).send({
        run: completed,
        queryPlan,
        coverage,
      });
    } catch (err) {
      await store.finishRun(run.id, {
        companiesDiscovered,
        opportunitiesDiscovered,
        duplicatesMerged,
        status: "FAILED",
      });
      return reply.code(500).send({
        error: err instanceof Error ? err.message : "Discovery run failed",
      });
    }
  });

  app.get("/api/discovery/runs", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    return { runs: await store.listRuns() };
  });

  app.get<{ Params: { id: string } }>(
    "/api/discovery/runs/:id/coverage",
    async (req, reply) => {
      if (!requireDiscoveryAuth(req, reply)) return;
      return { coverage: await store.getRunCoverage(req.params.id) };
    }
  );

  app.get("/api/discovery/companies", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    return { companies: await store.listCompanies() };
  });

  app.get("/api/discovery/opportunities", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    return { opportunities: await store.listOpportunities() };
  });

  app.get<{ Querystring: { companyId?: string } }>(
    "/api/discovery/contacts",
    async (req, reply) => {
      if (!requireDiscoveryAuth(req, reply)) return;
      return { contacts: await store.listContacts(req.query?.companyId) };
    }
  );

  // --- Phase C: Snapshots, Company Intelligence, 40/25/20/10/5 Matcher, 7-Stage Contact Verifier ---
  app.get<{ Querystring: { userId?: string } }>(
    "/api/discovery/snapshots",
    async (req, reply) => {
      if (!requireDiscoveryAuth(req, reply)) return;
      return { snapshots: await store.listSnapshots(req.query?.userId) };
    }
  );

  app.post<{
    Body: {
      userId?: string;
      roleId: string;
      roleName: string;
      resumeId?: string | null;
      resumeLabel?: string;
      skills?: string[];
      projects?: string[];
      experienceYears?: number;
      graduationYear?: number | null;
      locations?: string[];
    };
  }>("/api/discovery/snapshots", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const body = req.body || {};
    if (!body.roleId || !body.roleName) {
      return reply.code(400).send({ error: "roleId and roleName are required" });
    }
    const snapshot = await store.upsertSnapshot({
      userId: (body.userId || "default").trim(),
      roleId: body.roleId.trim(),
      roleName: body.roleName.trim(),
      resumeId: body.resumeId ?? null,
      resumeLabel: (body.resumeLabel || "").trim(),
      skills: Array.isArray(body.skills) ? body.skills : [],
      projects: Array.isArray(body.projects) ? body.projects : [],
      experienceYears: Number(body.experienceYears || 0),
      graduationYear: body.graduationYear ?? null,
      locations: Array.isArray(body.locations) ? body.locations : [],
    });
    return reply.code(201).send({ snapshot });
  });

  app.post<{
    Params: { id: string };
    Body: { createExploratoryIfEmpty?: boolean };
  }>("/api/discovery/companies/:id/research", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const company = await store.findCompanyById(req.params.id);
    if (!company) return reply.code(404).send({ error: "Company not found" });

    const enriched = await researchCompanyDomain(company.domain, options?.fetcher);
    const updated = await store.updateCompanyEnrichment(company.id, enriched);

    const verifiedContacts = [];
    for (const item of enriched.publicEmails) {
      const checked = await verifyPublicContact({
        rawEmail: item.email,
        sourceUrl: item.sourceUrl,
        evidenceSnippet: item.evidenceSnippet,
        mxLookup: options?.mxLookup,
      });
      const saved = await store.upsertVerifiedContact({
        companyId: company.id,
        ...checked,
      });
      verifiedContacts.push(saved);
    }

    let exploratoryOpportunity = null;
    if (req.body?.createExploratoryIfEmpty !== false) {
      const existingOpps = (await store.listOpportunities()).filter(
        (o) => o.companyId === company.id
      );
      if (existingOpps.length === 0 && enriched.researchStatus === "RESEARCHED") {
        const res = await store.ingestOpportunity({
          sourceName: "Company Research Engine",
          sourceCategory: "STARTUP_DIRECTORY",
          sourceUrl: enriched.careersUrl || `https://${company.domain}`,
          companyName: company.name,
          companyDomain: company.domain,
          title: `Exploratory Startup Enquiry (${enriched.industry})`,
          location: "India / Remote",
          opportunityType: "INTERNSHIP",
          isExploratoryStartup: true,
          description: `Company Type: ${enriched.companyType}. Tech Stack: ${enriched.technologyStack.join(", ")}`,
          requiredSkills: enriched.technologyStack,
          applyUrl: enriched.careersUrl || `https://${company.domain}`,
        });
        exploratoryOpportunity = res.opportunity;
      }
    }

    return {
      company: updated,
      contacts: verifiedContacts,
      exploratoryOpportunity,
    };
  });

  app.post<{
    Body: { userId?: string; minScore?: number };
  }>("/api/discovery/match", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const userId = (req.body?.userId || "default").trim();
    const minScore = Number(req.body?.minScore ?? 50);
    const snapshots = await store.listSnapshots(userId);
    if (snapshots.length === 0) {
      return reply.code(400).send({ error: "No candidate snapshots configured for userId" });
    }
    const opportunities = await store.listOpportunities();
    const matches = [];
    for (const opp of opportunities) {
      const evaluated = classifyAndScoreOpportunity(opp, snapshots, minScore);
      if (!evaluated.bestSnapshot) continue;
      const saved = await store.upsertOpportunityMatch({
        opportunityId: opp.id,
        userId,
        roleId: evaluated.bestSnapshot.roleId,
        resumeId: evaluated.bestSnapshot.resumeId,
        matchScore: evaluated.matchScore,
        skillsScore: evaluated.skillsScore,
        projectsScore: evaluated.projectsScore,
        experienceScore: evaluated.experienceScore,
        educationScore: evaluated.educationScore,
        locationScore: evaluated.locationScore,
        eligibilityStatus: evaluated.eligibilityStatus,
        matchReason: evaluated.matchReason,
      });
      matches.push(saved);
    }
    return {
      evaluatedCount: matches.length,
      eligibleCount: matches.filter((m) => m.eligibilityStatus === "ELIGIBLE").length,
      matches,
    };
  });

  app.get<{ Querystring: { userId?: string } }>(
    "/api/discovery/matches",
    async (req, reply) => {
      if (!requireDiscoveryAuth(req, reply)) return;
      return { matches: await store.listMatches(req.query?.userId) };
    }
  );

  app.post<{
    Body: { companyId: string; email: string; sourceUrl: string; evidenceSnippet?: string };
  }>("/api/discovery/contacts/verify", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const { companyId, email, sourceUrl, evidenceSnippet } = req.body || {};
    if (!companyId || !email || !sourceUrl) {
      return reply.code(400).send({ error: "companyId, email, and sourceUrl are required" });
    }
    const company = await store.findCompanyById(companyId);
    if (!company) return reply.code(404).send({ error: "Company not found" });

    const checked = await verifyPublicContact({
      rawEmail: email,
      sourceUrl,
      evidenceSnippet,
      mxLookup: options?.mxLookup,
    });
    const saved = await store.upsertVerifiedContact({ companyId, ...checked });
    return { contact: saved };
  });

  // --- Phase D & E: Scheduler + Idempotent Outreach Handoff ---
  const scheduler =
    options?.scheduler ??
    new DiscoveryScheduler({
      onDueRun: async (slotKey) => {
        const snapshots = await store.listSnapshots();
        const roles = Array.from(new Set(snapshots.map((s) => s.roleName)));
        const run = await store.createRun({
          userId: "system",
          triggerSource: `scheduler:${slotKey}`,
          queriesGenerated: roles.length,
        });
        await runDiscoveryConnectors({
          roles: roles.length > 0 ? roles : ["Backend Developer Intern", "AI ML Intern"],
          includePublicFeeds: true,
          fetcher: options?.fetcher,
        }).then(async (crs) => {
          let cCount = 0;
          let oCount = 0;
          let dCount = 0;
          for (const cr of crs) {
            await store.recordSourceStatus({
              runId: run.id,
              sourceName: cr.sourceName,
              category: cr.category,
              status: cr.status,
              recordsFound: cr.recordsFound,
              errorMessage: cr.errorMessage,
              durationMs: cr.durationMs,
            });
            for (const rawJob of cr.jobs) {
              const r = await store.ingestOpportunity(rawJob);
              if (r.companyInserted) cCount++;
              if (r.inserted) oCount++;
              else dCount++;
            }
          }
          await store.finishRun(run.id, {
            companiesDiscovered: cCount,
            opportunitiesDiscovered: oCount,
            duplicatesMerged: dCount,
            status: "COMPLETED",
          });
        });
      },
    });

  app.get("/api/discovery/schedule", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    return { schedule: scheduler.getStatus() };
  });

  app.put<{ Body: { enabled?: boolean; timesIst?: string[] } }>(
    "/api/discovery/schedule",
    async (req, reply) => {
      if (!requireDiscoveryAuth(req, reply)) return;
      return { schedule: scheduler.updateConfig(req.body || {}) };
    }
  );

  app.get("/api/discovery/handoffs", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    return { handoffs: await store.listHandoffs() };
  });

  app.post<{
    Body: { userId?: string; dryRun?: boolean; limit?: number };
  }>("/api/discovery/handoff", async (req, reply) => {
    if (!requireDiscoveryAuth(req, reply)) return;
    const userId = (req.body?.userId || "default").trim();
    const dryRun = req.body?.dryRun !== false || !DISCOVERY_CONFIG.cadenceJobsApiUrl;
    const limit = Math.min(50, Math.max(1, Number(req.body?.limit || 15)));

    const matches = await store.listMatches(userId);
    const opps = await store.listOpportunities();
    const companies = await store.listCompanies();

    const handedOff = [];
    let skippedDuplicate = 0;
    let skippedNoContact = 0;

    for (const m of matches) {
      if (handedOff.length >= limit) break;
      if (m.eligibilityStatus !== "ELIGIBLE") continue;
      const opp = opps.find((o) => o.id === m.opportunityId);
      if (!opp) continue;
      const company = companies.find((c) => c.id === opp.companyId);
      if (!company) continue;

      const contacts = await store.listContacts(company.id);
      const safeContact = contacts.find(
        (c) =>
          !c.isRoleBlocked &&
          (c.verificationStatus === "verified_public" ||
            c.verificationStatus === "mx_verified" ||
            c.verificationStatus === "domain_valid")
      );
      if (!safeContact) {
        skippedNoContact++;
        continue;
      }

      if (await store.hasHandoff(opp.id, safeContact.id)) {
        skippedDuplicate++;
        continue;
      }

      const payload = {
        userId,
        roleId: m.roleId,
        resumeId: m.resumeId,
        company: {
          companyCode: company.companyCode,
          name: company.name,
          domain: company.domain,
          industry: company.industry,
          technologyStack: company.technologyStack,
        },
        opportunity: {
          id: opp.id,
          title: opp.title,
          location: opp.location,
          applyUrl: opp.applyUrl,
          isExploratoryStartup: opp.isExploratoryStartup,
        },
        contact: {
          email: safeContact.email,
          verificationStatus: safeContact.verificationStatus,
          mxHost: safeContact.mxHost,
        },
        matchScore: m.matchScore,
        matchReason: m.matchReason,
      };

      const targetEndpoint = DISCOVERY_CONFIG.cadenceJobsApiUrl
        ? `${DISCOVERY_CONFIG.cadenceJobsApiUrl.replace(/\/+$/, "")}/internal/ingest-qualified`
        : "DRY_RUN_LOCAL_QUEUE";

      let handoffStatus: "DRY_RUN_QUEUED" | "SENT" | "FAILED" = "DRY_RUN_QUEUED";
      if (!dryRun && DISCOVERY_CONFIG.cadenceJobsApiUrl) {
        try {
          const resp = await fetch(targetEndpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-internal-secret": DISCOVERY_CONFIG.internalMeshSecret,
            },
            body: JSON.stringify(payload),
          });
          handoffStatus = resp.ok ? "SENT" : "FAILED";
        } catch {
          handoffStatus = "FAILED";
        }
      }

      const saved = await store.recordHandoff({
        opportunityId: opp.id,
        matchId: m.id,
        contactId: safeContact.id,
        handoffStatus,
        targetEndpoint,
        payloadJson: payload,
      });
      handedOff.push(saved);
    }

    return {
      handedOffCount: handedOff.length,
      skippedDuplicate,
      skippedNoContact,
      dryRun,
      handoffs: handedOff,
    };
  });

  return app;
}
