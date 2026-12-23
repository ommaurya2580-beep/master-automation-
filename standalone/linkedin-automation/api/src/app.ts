import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { LINKEDIN_CONFIG } from "./config.js";
import {
  generatePairingToken,
  hashPairingToken,
  hashPassword,
  signJwt,
  verifyFirebaseIdToken,
  verifyJwt,
  verifyPassword,
} from "./auth.js";
import {
  mapFormFieldsFromVerifiedData,
  scoreJobAndSelectResume,
  type FormFieldInput,
} from "./matcher.js";
import { StandaloneLinkedInStore } from "./store.js";
import { discoverUnstopPublicOpportunities } from "./unstop-fetcher.js";
import type { ProfileRecord, ScheduleRecord } from "./types.js";

const pendingExtensionRuns = new Map<string, { scheduleIds: Set<string>; expiresAt: number }>();

export function normalizeScheduleTime(raw: string): string | null {
  const m = String(raw || "").trim().match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function getCurrentIstSlot(): { slotKey: string; hhmm: string; minutesNow: number } {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60_000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const min = String(ist.getUTCMinutes()).padStart(2, "0");
  return {
    slotKey: `${yyyy}-${mm}-${dd} ${hh}:${min}`,
    hhmm: `${hh}:${min}`,
    minutesNow: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

export function matchDueSlot(
  schedule: ScheduleRecord,
  slotKey: string,
  minutesNow: number
): string | null {
  if (!schedule.enabled || schedule.mode === "PAUSED") return null;
  const datePrefix = slotKey.slice(0, 10);
  for (const rawTime of schedule.scheduleTimesIst) {
    const t = normalizeScheduleTime(rawTime);
    if (!t) continue;
    const [hStr, mStr] = t.split(":");
    const targetMins = Number(hStr) * 60 + Number(mStr);
    const diff = minutesNow - targetMins;
    if (diff >= 0 && diff <= 20) {
      const candidateSlot = `${datePrefix} ${t}`;
      if (schedule.lastRunSlot !== candidateSlot) {
        return candidateSlot;
      }
    }
  }
  return null;
}

function isScheduleDueNow(schedule: ScheduleRecord, slotKey: string, minutesNow: number): boolean {
  return Boolean(matchDueSlot(schedule, slotKey, minutesNow));
}

export async function ingestJobsForUser(params: {
  store: StandaloneLinkedInStore;
  userId: string;
  schedule: ScheduleRecord | null;
  defaultPlatform?: "LINKEDIN" | "UNSTOP";
  rawJobs: Array<{
    linkedinJobId: string;
    platform?: "LINKEDIN" | "UNSTOP";
    title: string;
    company: string;
    location?: string;
    workMode?: string;
    applyType?: "EASY_APPLY" | "EXTERNAL";
    jobUrl: string;
    description?: string;
    closesAt?: string;
    missingQuestions?: string[];
  }>;
}) {
  const { store, userId, schedule, rawJobs } = params;
  const profile = await store.getProfile(userId);
  const resumes = await store.listResumes(userId);

  let insertedCount = 0;
  let duplicateCount = 0;
  const ingested = [];

  for (const item of rawJobs) {
    if (!item.linkedinJobId || !item.title || !item.company || !item.jobUrl) continue;
    if (item.closesAt) {
      const endMs = Date.parse(item.closesAt);
      if (Number.isFinite(endMs) && endMs <= Date.now()) {
        continue;
      }
    }
    const itemPlatform =
      item.platform === "UNSTOP" || params.defaultPlatform === "UNSTOP"
        ? "UNSTOP"
        : "LINKEDIN";
    const rawId = String(item.linkedinJobId).trim();
    const dedupJobId =
      itemPlatform === "UNSTOP" && !rawId.startsWith("unstop_")
        ? `unstop_${rawId}`
        : rawId;
    const scored = scoreJobAndSelectResume({
      title: item.title,
      description: item.description || "",
      location: item.location || "",
      profile,
      resumes,
      schedule,
    });
    if (!scored.isRelevant) {
      continue;
    }
    const minScore = schedule?.minMatchScore ?? 50;
    const isExternal = item.applyType === "EXTERNAL";
    const status = isExternal
      ? "NEEDS_USER_INPUT"
      : scored.matchScore >= minScore
      ? "MATCHED"
      : "DISCOVERED";
    const defaultMissing =
      Array.isArray(item.missingQuestions) && item.missingQuestions.length > 0
        ? item.missingQuestions
        : isExternal
        ? ["External application link — complete on company site"]
        : [];
    const res = await store.ingestJob({
      userId,
      platform: itemPlatform,
      linkedinJobId: dedupJobId,
      scheduleId: schedule?.id || null,
      title: item.title.trim(),
      company: item.company.trim(),
      location: (item.location || "").trim(),
      workMode: (item.workMode || "").trim(),
      applyType: isExternal ? "EXTERNAL" : "EASY_APPLY",
      jobUrl: item.jobUrl.trim(),
      description: (item.description || "").slice(0, 8000),
      matchScore: scored.matchScore,
      matchedResumeId: scored.matchedResume?.id || null,
      matchedResumeName: scored.matchedResume?.fileName || null,
      status,
      missingQuestions: defaultMissing,
      closesAt: item.closesAt || "",
    });
    if (res.inserted) insertedCount++;
    else duplicateCount++;
    ingested.push(res.job);
  }

  return { insertedCount, duplicateCount, ingested };
}

export async function runUnstopServerDiscoveryForSchedule(
  store: StandaloneLinkedInStore,
  schedule: ScheduleRecord
): Promise<{ found: number; inserted: number; errors: string[] }> {
  if (schedule.platform !== "UNSTOP" && schedule.platform !== "BOTH") {
    return { found: 0, inserted: 0, errors: [] };
  }
  const fetched = await discoverUnstopPublicOpportunities({
    roleKeywords: schedule.roleKeywords,
    locations: schedule.locations,
    jobType: schedule.jobType,
    perRoleLimit: 12,
  });
  if (fetched.jobs.length === 0) {
    return { found: 0, inserted: 0, errors: fetched.errors };
  }
  const ing = await ingestJobsForUser({
    store,
    userId: schedule.userId,
    schedule,
    defaultPlatform: "UNSTOP",
    rawJobs: fetched.jobs,
  });
  return { found: fetched.jobs.length, inserted: ing.insertedCount, errors: fetched.errors };
}

export async function tickScheduledDiscovery(store: StandaloneLinkedInStore): Promise<void> {
  const { slotKey, minutesNow } = getCurrentIstSlot();
  const enabledSchedules = await store.listEnabledSchedules();
  for (const sch of enabledSchedules) {
    const dueSlot = matchDueSlot(sch, slotKey, minutesNow);
    if (!dueSlot) continue;
    try {
      await runUnstopServerDiscoveryForSchedule(store, sch);
      // Mark server-side discovery done for this slot while still allowing Chrome Extension via pendingExtensionRuns
      if (sch.platform === "LINKEDIN" || sch.platform === "BOTH") {
        const entry = pendingExtensionRuns.get(sch.userId) || {
          scheduleIds: new Set<string>(),
          expiresAt: Date.now() + 15 * 60_000,
        };
        entry.scheduleIds.add(sch.id);
        entry.expiresAt = Date.now() + 15 * 60_000;
        pendingExtensionRuns.set(sch.userId, entry);
      }
      await store.upsertSchedule({ ...sch, lastRunSlot: dueSlot });
    } catch (err) {
      console.error(`[linkedin-auto-api] scheduled tick error for ${sch.id}:`, err);
    }
  }
}

export async function buildLinkedInApp(store: StandaloneLinkedInStore): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (
        origin.startsWith("chrome-extension://") ||
        origin.startsWith("http://localhost:") ||
        origin.startsWith("http://127.0.0.1:") ||
        origin.endsWith(".pages.dev") ||
        LINKEDIN_CONFIG.corsOrigins.includes(origin)
      ) {
        return cb(null, true);
      }
      return cb(new Error("CORS origin not allowed"), false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-pairing-token"],
  });

  async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const pairingToken = req.headers["x-pairing-token"];
    if (typeof pairingToken === "string" && pairingToken.trim()) {
      const user = await store.findUserByPairingHash(hashPairingToken(pairingToken.trim()));
      if (!user) {
        reply.code(401).send({ error: "Invalid extension pairing token" });
        return null;
      }
      return user.id;
    }

    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const verified = token ? verifyJwt(token) : null;
    if (verified) {
      return verified.sub;
    }

    if (token && LINKEDIN_CONFIG.firebaseProjectId) {
      const fbUser = await verifyFirebaseIdToken(token, LINKEDIN_CONFIG.firebaseProjectId);
      if (fbUser) {
        const user = await store.findOrCreateFirebaseUser(fbUser);
        return user.id;
      }
    }

    reply.code(401).send({ error: "Unauthorized" });
    return null;
  }

  app.get("/health", async () => ({
    service: "linkedin-auto-api",
    status: "healthy",
    isolated: true,
    storage: store.storageMode,
  }));

  // --- Auth ---
  app.post<{ Body: { email: string; password: string; name?: string } }>(
    "/api/auth/register",
    async (req, reply) => {
      const email = (req.body?.email || "").trim().toLowerCase();
      const password = req.body?.password || "";
      if (!email || !email.includes("@") || password.length < 6) {
        return reply.code(400).send({ error: "Valid email and password (min 6 chars) required" });
      }
      const existing = await store.findUserByEmail(email);
      if (existing) {
        return reply.code(409).send({ error: "Account already exists" });
      }
      const user = await store.createUser({
        email,
        passwordHash: hashPassword(password),
        name: req.body?.name || email.split("@")[0],
      });
      const token = signJwt({ sub: user.id, email: user.email });
      return reply.code(201).send({
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          extensionStatus: user.extensionStatus,
        },
      });
    }
  );

  app.post<{ Body: { email: string; password: string } }>(
    "/api/auth/login",
    async (req, reply) => {
      const email = (req.body?.email || "").trim().toLowerCase();
      const password = req.body?.password || "";
      const user = await store.findUserByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return reply.code(401).send({ error: "Invalid email or password" });
      }
      const token = signJwt({ sub: user.id, email: user.email });
      return {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          extensionStatus: user.extensionStatus,
          extensionLastSeenAt: user.extensionLastSeenAt,
        },
      };
    }
  );

  app.get("/api/auth/me", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const user = await store.findUserById(userId);
    if (!user) return reply.code(404).send({ error: "User not found" });
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      extensionStatus: user.extensionStatus,
      extensionLastSeenAt: user.extensionLastSeenAt,
    };
  });

  // --- Extension Pairing ---
  app.post("/api/pairing/create", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const rawToken = generatePairingToken();
    await store.setPairingTokenHash(userId, hashPairingToken(rawToken));
    return {
      pairingToken: rawToken,
      instructions:
        "Paste this pairing token inside your LinkedIn Copilot Chrome Extension popup to connect your browser session.",
    };
  });

  app.post("/api/pairing/verify", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    await store.updateExtensionHeartbeat(userId, "CONNECTED");
    const user = await store.findUserById(userId);
    return {
      connected: true,
      user: user
        ? { id: user.id, email: user.email, name: user.name, extensionStatus: user.extensionStatus }
        : null,
    };
  });

  // --- Unified Sync from Cadence Internships & Mail Vault ---
  app.post<{
    Body: {
      profile?: Partial<ProfileRecord>;
      resumes?: Array<{
        roleLabel: string;
        fileName: string;
        keywords?: string[];
        summary?: string;
        isDefault?: boolean;
      }>;
      roleKeywords?: string[];
      locations?: string[];
    };
  }>("/api/sync-vault", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;

    const existingProfile = await store.getProfile(userId);
    const p = req.body?.profile || {};
    const profile = await store.upsertProfile({
      userId,
      fullName: p.fullName || existingProfile?.fullName || "",
      email: p.email || existingProfile?.email || "",
      phone: p.phone || existingProfile?.phone || "",
      currentCity: p.currentCity || existingProfile?.currentCity || "",
      linkedinUrl: p.linkedinUrl || existingProfile?.linkedinUrl || "",
      githubUrl: p.githubUrl || existingProfile?.githubUrl || "",
      portfolioUrl: p.portfolioUrl || existingProfile?.portfolioUrl || "",
      college: p.college || existingProfile?.college || "",
      degree: p.degree || existingProfile?.degree || "",
      branch: p.branch || existingProfile?.branch || "",
      graduationYear: p.graduationYear ?? existingProfile?.graduationYear ?? null,
      cgpa: p.cgpa || existingProfile?.cgpa || "",
      skills:
        Array.isArray(p.skills) && p.skills.length > 0
          ? p.skills
          : existingProfile?.skills ?? [],
      experienceYears: Number(p.experienceYears ?? existingProfile?.experienceYears ?? 0),
      noticePeriodDays: Number(p.noticePeriodDays ?? existingProfile?.noticePeriodDays ?? 0),
      workAuthorization: p.workAuthorization || existingProfile?.workAuthorization || "India",
      updatedAt: new Date().toISOString(),
    });

    const syncedResumes =
      Array.isArray(req.body?.resumes) && req.body.resumes.length > 0
        ? await store.syncVaultResumes(
            userId,
            req.body.resumes.map((r, idx) => ({
              roleLabel: r.roleLabel,
              fileName: r.fileName,
              keywords: Array.isArray(r.keywords) ? r.keywords : [],
              summary: r.summary || "",
              storageUrl: "",
              isDefault: idx === 0 || Boolean(r.isDefault),
            }))
          )
        : await store.listResumes(userId);

    const roleKeywords = Array.isArray(req.body?.roleKeywords)
      ? req.body.roleKeywords.map((s) => String(s).trim()).filter(Boolean)
      : [];

    // Re-score pending jobs and prune irrelevant low-relevance rows (e.g., 20% Business Development noise)
    const schedules = await store.listSchedules(userId);
    const primarySchedule = schedules[0] || null;
    if (schedules.length === 0 && roleKeywords.length > 0) {
      await store.upsertSchedule({
        userId,
        name: "Synced Roles Schedule",
        platform: "BOTH",
        roleKeywords,
        locations:
          Array.isArray(req.body?.locations) && req.body.locations.length > 0
            ? req.body.locations
            : ["Noida", "Delhi NCR", "Remote"],
        jobType: "INTERNSHIP",
        easyApplyOnly: true,
        datePosted: "PAST_24H",
        scheduleTimesIst: ["10:00", "18:00"],
        dailyApplyLimit: 15,
        minMatchScore: 50,
        mode: "AUTO",
        enabled: true,
        lastRunSlot: null,
      });
    }

    const currentJobs = await store.listJobs(userId);
    const badIds: string[] = [];
    for (const job of currentJobs) {
      if (job.status === "APPLIED") continue;
      const rescored = scoreJobAndSelectResume({
        title: job.title,
        description: job.description,
        location: job.location,
        profile,
        resumes: syncedResumes,
        schedule: primarySchedule || (roleKeywords.length > 0 ? {
          id: "sync",
          userId,
          name: "Synced",
          platform: "BOTH",
          roleKeywords,
          locations: req.body?.locations || ["India"],
          jobType: "INTERNSHIP",
          easyApplyOnly: true,
          datePosted: "PAST_24H",
          scheduleTimesIst: ["10:00"],
          dailyApplyLimit: 15,
          minMatchScore: 50,
          mode: "AUTO",
          enabled: true,
          lastRunSlot: null,
          createdAt: "",
        } : null),
      });
      if (
        !rescored.isRelevant ||
        (job.closesAt && Number.isFinite(Date.parse(job.closesAt)) && Date.parse(job.closesAt) <= Date.now())
      ) {
        badIds.push(job.id);
      } else if (
        job.status === "DISCOVERED" ||
        job.status === "MATCHED" ||
        job.status === "FORM_FILLED_READY"
      ) {
        const nextStatus =
          job.applyType === "EXTERNAL"
            ? "NEEDS_USER_INPUT"
            : job.status === "FORM_FILLED_READY"
            ? "FORM_FILLED_READY"
            : rescored.matchScore >= (primarySchedule?.minMatchScore ?? 50)
            ? "MATCHED"
            : "DISCOVERED";
        await store.updateJobScoring(userId, job.id, {
          matchScore: rescored.matchScore,
          matchedResumeId: rescored.matchedResume?.id || null,
          matchedResumeName: rescored.matchedResume?.fileName || null,
          status: nextStatus,
        });
      }
    }
    const removedNoise = await store.removeLowRelevanceJobs(userId, badIds);

    return {
      ok: true,
      profile,
      resumesCount: syncedResumes.length,
      removedNoise,
    };
  });

  // --- Profile ---
  app.get("/api/profile", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const profile = await store.getProfile(userId);
    return { profile };
  });

  app.put<{ Body: Partial<ProfileRecord> }>("/api/profile", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const existing = await store.getProfile(userId);
    const body = req.body || {};
    const profile = await store.upsertProfile({
      userId,
      fullName: body.fullName ?? existing?.fullName ?? "",
      email: body.email ?? existing?.email ?? "",
      phone: body.phone ?? existing?.phone ?? "",
      currentCity: body.currentCity ?? existing?.currentCity ?? "",
      linkedinUrl: body.linkedinUrl ?? existing?.linkedinUrl ?? "",
      githubUrl: body.githubUrl ?? existing?.githubUrl ?? "",
      portfolioUrl: body.portfolioUrl ?? existing?.portfolioUrl ?? "",
      college: body.college ?? existing?.college ?? "",
      degree: body.degree ?? existing?.degree ?? "",
      branch: body.branch ?? existing?.branch ?? "",
      graduationYear: body.graduationYear ?? existing?.graduationYear ?? null,
      cgpa: body.cgpa ?? existing?.cgpa ?? "",
      skills: Array.isArray(body.skills) ? body.skills : existing?.skills ?? [],
      experienceYears: Number(body.experienceYears ?? existing?.experienceYears ?? 0),
      noticePeriodDays: Number(body.noticePeriodDays ?? existing?.noticePeriodDays ?? 0),
      workAuthorization: body.workAuthorization ?? existing?.workAuthorization ?? "India",
      updatedAt: new Date().toISOString(),
    });
    return { profile };
  });

  // --- Resumes ---
  app.get("/api/resumes", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    return { resumes: await store.listResumes(userId) };
  });

  app.post<{
    Body: {
      roleLabel: string;
      fileName: string;
      keywords?: string[];
      summary?: string;
      storageUrl?: string;
      isDefault?: boolean;
    };
  }>("/api/resumes", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    if (!req.body?.roleLabel || !req.body?.fileName) {
      return reply.code(400).send({ error: "roleLabel and fileName are required" });
    }
    const resume = await store.addResume({
      userId,
      roleLabel: req.body.roleLabel.trim(),
      fileName: req.body.fileName.trim(),
      keywords: Array.isArray(req.body.keywords) ? req.body.keywords : [],
      summary: req.body.summary || "",
      storageUrl: req.body.storageUrl || "",
      isDefault: Boolean(req.body.isDefault),
    });
    return reply.code(201).send({ resume });
  });

  app.delete<{ Params: { id: string } }>("/api/resumes/:id", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const ok = await store.deleteResume(userId, req.params.id);
    if (!ok) return reply.code(404).send({ error: "Resume not found" });
    return { deleted: true };
  });

  // --- Answer Memory ---
  app.get("/api/answers", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    return { answers: await store.listAnswers(userId) };
  });

  app.post<{
    Body: {
      questionPattern: string;
      answerValue: string;
      fieldType?: "text" | "number" | "select" | "radio" | "checkbox";
    };
  }>("/api/answers", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    if (!req.body?.questionPattern || req.body?.answerValue === undefined) {
      return reply.code(400).send({ error: "questionPattern and answerValue are required" });
    }
    const answer = await store.addAnswer({
      userId,
      questionPattern: req.body.questionPattern.trim(),
      answerValue: String(req.body.answerValue).trim(),
      fieldType: req.body.fieldType || "text",
    });
    return reply.code(201).send({ answer });
  });

  app.delete<{ Params: { id: string } }>("/api/answers/:id", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const ok = await store.deleteAnswer(userId, req.params.id);
    if (!ok) return reply.code(404).send({ error: "Answer not found" });
    return { deleted: true };
  });

  // --- Schedules ---
  app.get("/api/schedules", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    return { schedules: await store.listSchedules(userId) };
  });

  app.post<{ Body: Partial<ScheduleRecord> }>("/api/schedules", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const body = req.body || {};
    if (!body.name || !Array.isArray(body.roleKeywords) || body.roleKeywords.length === 0) {
      return reply.code(400).send({ error: "name and at least one roleKeyword are required" });
    }
    const schedule = await store.upsertSchedule({
      id: body.id,
      userId,
      name: body.name.trim(),
      platform:
        body.platform === "UNSTOP" || body.platform === "BOTH" ? body.platform : "LINKEDIN",
      roleKeywords: body.roleKeywords.map((s) => String(s).trim()).filter(Boolean),
      locations: Array.isArray(body.locations)
        ? body.locations.map((s) => String(s).trim()).filter(Boolean)
        : ["India"],
      jobType: body.jobType || "INTERNSHIP",
      easyApplyOnly: body.easyApplyOnly ?? true,
      datePosted: body.datePosted || "PAST_24H",
      scheduleTimesIst:
        Array.isArray(body.scheduleTimesIst) && body.scheduleTimesIst.length > 0
          ? body.scheduleTimesIst
              .map((t) => normalizeScheduleTime(String(t)))
              .filter((t): t is string => Boolean(t))
              .slice(0, 8)
          : ["10:00", "18:00"],
      dailyApplyLimit: Math.min(25, Math.max(1, Number(body.dailyApplyLimit || 15))),
      minMatchScore: Math.min(100, Math.max(0, Number(body.minMatchScore ?? 50))),
      mode: body.mode || "ASSISTED",
      enabled: body.enabled ?? true,
      lastRunSlot: body.lastRunSlot ?? null,
    });
    return reply.code(201).send({ schedule });
  });

  app.patch<{ Params: { id: string }; Body: Partial<ScheduleRecord> }>(
    "/api/schedules/:id",
    async (req, reply) => {
      const userId = await requireUser(req, reply);
      if (!userId) return;
      const schedules = await store.listSchedules(userId);
      const existing = schedules.find((s) => s.id === req.params.id);
      if (!existing) return reply.code(404).send({ error: "Schedule not found" });

      const body = req.body || {};
      const updatedTimes = Array.isArray(body.scheduleTimesIst)
        ? body.scheduleTimesIst
            .map((t) => normalizeScheduleTime(String(t)))
            .filter((t): t is string => Boolean(t))
            .slice(0, 8)
        : existing.scheduleTimesIst;

      const updated = await store.upsertSchedule({
        ...existing,
        name: body.name ? body.name.trim() : existing.name,
        platform:
          body.platform === "UNSTOP" || body.platform === "BOTH" || body.platform === "LINKEDIN"
            ? body.platform
            : existing.platform,
        roleKeywords:
          Array.isArray(body.roleKeywords) && body.roleKeywords.length > 0
            ? body.roleKeywords.map((s) => String(s).trim()).filter(Boolean)
            : existing.roleKeywords,
        locations:
          Array.isArray(body.locations) && body.locations.length > 0
            ? body.locations.map((s) => String(s).trim()).filter(Boolean)
            : existing.locations,
        scheduleTimesIst: updatedTimes.length > 0 ? updatedTimes : existing.scheduleTimesIst,
        dailyApplyLimit:
          body.dailyApplyLimit != null
            ? Math.min(25, Math.max(1, Number(body.dailyApplyLimit)))
            : existing.dailyApplyLimit,
        mode: body.mode || existing.mode,
        enabled: typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
      });
      return { schedule: updated };
    }
  );

  app.post<{ Params: { id: string } }>("/api/schedules/:id/run", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const schedules = await store.listSchedules(userId);
    const schedule = schedules.find((s) => s.id === req.params.id);
    if (!schedule) return reply.code(404).send({ error: "Schedule not found" });

    const unstopResult = await runUnstopServerDiscoveryForSchedule(store, schedule);
    if (schedule.platform === "LINKEDIN" || schedule.platform === "BOTH") {
      const entry = pendingExtensionRuns.get(userId) || {
        scheduleIds: new Set<string>(),
        expiresAt: Date.now() + 5 * 60_000,
      };
      entry.scheduleIds.add(schedule.id);
      entry.expiresAt = Date.now() + 5 * 60_000;
      pendingExtensionRuns.set(userId, entry);
    }

    const jobs = await store.listJobs(userId);
    return {
      ok: true,
      scheduleId: schedule.id,
      unstopFound: unstopResult.found,
      unstopInserted: unstopResult.inserted,
      queuedForExtension: schedule.platform === "LINKEDIN" || schedule.platform === "BOTH",
      errors: unstopResult.errors,
      jobs,
    };
  });

  app.post("/api/jobs/run-now", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const schedules = (await store.listSchedules(userId)).filter(
      (s) => s.enabled && s.mode !== "PAUSED"
    );
    if (schedules.length === 0) {
      return reply.code(400).send({ error: "No active schedule found. Add or resume a schedule first." });
    }

    let totalFound = 0;
    let totalInserted = 0;
    const errors: string[] = [];
    let queuedForExtension = false;

    for (const sch of schedules) {
      const res = await runUnstopServerDiscoveryForSchedule(store, sch);
      totalFound += res.found;
      totalInserted += res.inserted;
      errors.push(...res.errors);
      if (sch.platform === "LINKEDIN" || sch.platform === "BOTH") {
        queuedForExtension = true;
        const entry = pendingExtensionRuns.get(userId) || {
          scheduleIds: new Set<string>(),
          expiresAt: Date.now() + 5 * 60_000,
        };
        entry.scheduleIds.add(sch.id);
        entry.expiresAt = Date.now() + 5 * 60_000;
        pendingExtensionRuns.set(userId, entry);
      }
    }

    return {
      ok: true,
      schedulesRun: schedules.length,
      unstopFound: totalFound,
      unstopInserted: totalInserted,
      queuedForExtension,
      errors,
      jobs: await store.listJobs(userId),
    };
  });

  app.delete<{ Params: { id: string } }>("/api/schedules/:id", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const ok = await store.deleteSchedule(userId, req.params.id);
    if (!ok) return reply.code(404).send({ error: "Schedule not found" });
    return { deleted: true };
  });

  // --- Jobs Ingestion + Deduplication + Listing ---
  app.get("/api/jobs", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const jobs = await store.listJobs(userId);
    const todayApplied = await store.countTodayApplications(userId);
    return { jobs, todayApplied };
  });

  app.post<{
    Body: {
      scheduleId?: string;
      platform?: "LINKEDIN" | "UNSTOP";
      jobs: Array<{
        linkedinJobId: string;
        platform?: "LINKEDIN" | "UNSTOP";
        title: string;
        company: string;
        location?: string;
        workMode?: string;
        applyType?: "EASY_APPLY" | "EXTERNAL";
        jobUrl: string;
        description?: string;
      }>;
    };
  }>("/api/jobs/ingest", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const rawJobs = Array.isArray(req.body?.jobs) ? req.body.jobs : [];
    const schedules = await store.listSchedules(userId);
    const schedule = req.body?.scheduleId
      ? schedules.find((s) => s.id === req.body.scheduleId) || null
      : null;

    const { insertedCount, duplicateCount, ingested } = await ingestJobsForUser({
      store,
      userId,
      schedule,
      defaultPlatform: req.body?.platform,
      rawJobs,
    });

    if (schedule) {
      const { slotKey, minutesNow } = getCurrentIstSlot();
      const matchedSlot = matchDueSlot(schedule, slotKey, minutesNow);
      if (matchedSlot) {
        await store.upsertSchedule({
          ...schedule,
          lastRunSlot: matchedSlot,
        });
      }
    }

    return {
      insertedCount,
      duplicateCount,
      jobs: ingested,
    };
  });

  app.patch<{
    Params: { id: string };
    Body: { status: "MATCHED" | "SKIPPED" | "APPLIED" | "FORM_FILLED_READY" | "NEEDS_USER_INPUT" };
  }>("/api/jobs/:id/status", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const clearMissing = req.body.status === "MATCHED" ? [] : undefined;
    const job = await store.updateJobStatus(userId, req.params.id, req.body.status, clearMissing);
    if (!job) return reply.code(404).send({ error: "Job not found" });
    return { job };
  });

  // --- Applications History ---
  app.get("/api/applications", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    return { applications: await store.listApplications(userId) };
  });

  // --- Extension Endpoints ---
  app.get<{ Querystring: { force?: string; applyNow?: string; jobId?: string } }>(
    "/api/extension/due-tasks",
    async (req, reply) => {
      const userId = await requireUser(req, reply);
      if (!userId) return;
      await store.updateExtensionHeartbeat(userId, "CONNECTED");

      const schedules = await store.listSchedules(userId);
      const jobs = await store.listJobs(userId);
      const todayApplied = await store.countTodayApplications(userId);
      const { slotKey, minutesNow } = getCurrentIstSlot();
      const force = req.query?.force === "1";
      const applyNow = req.query?.applyNow === "1";
      const targetJobId = (req.query?.jobId || "").trim();
      const pending = pendingExtensionRuns.get(userId);
      const hasValidPending = pending && pending.expiresAt > Date.now();
      if (pending && !hasValidPending) {
        pendingExtensionRuns.delete(userId);
      }

      // Only ask Chrome Extension to scrape LinkedIn when enabled (Unstop discovery already runs on server)
      const dueSchedules = schedules
        .filter((s) => {
          if (!s.enabled || s.mode === "PAUSED") return false;
          if (s.platform === "UNSTOP") return false;
          if (force) return true;
          if (hasValidPending && pending.scheduleIds.has(s.id)) return true;
          return isScheduleDueNow(s, slotKey, minutesNow);
        })
        .map((s) => ({
          ...s,
          platform: "LINKEDIN" as const,
        }));

      if (hasValidPending) {
        pendingExtensionRuns.delete(userId);
      }

      const enabledSchedules = schedules.filter((s) => s.enabled && s.mode !== "PAUSED");
      const autoModeEnabled = applyNow || enabledSchedules.some((s) => s.mode === "AUTO");
      const maxDailyLimit =
        enabledSchedules.length > 0
          ? enabledSchedules.reduce((max, s) => Math.max(max, s.dailyApplyLimit), 1)
          : 15;
      const remainingQuota = Math.max(0, maxDailyLimit - todayApplied);

      let applyQueue: typeof jobs = [];
      if (remainingQuota > 0) {
        if (targetJobId) {
          const explicit = jobs.find(
            (j) =>
              j.id === targetJobId &&
              j.status !== "APPLIED" &&
              j.status !== "SKIPPED"
          );
          if (explicit) applyQueue = [explicit];
        } else if (applyNow || enabledSchedules.length > 0) {
          applyQueue = jobs
            .filter((j) => {
              if (j.closesAt) {
                const ms = Date.parse(j.closesAt);
                if (Number.isFinite(ms) && ms <= Date.now()) return false;
              }
              return (
                j.applyType === "EASY_APPLY" &&
                (j.status === "MATCHED" ||
                  (autoModeEnabled && j.status === "FORM_FILLED_READY"))
              );
            })
            .slice(0, 1);
        }
      }

      return {
        istSlot: slotKey,
        todayApplied,
        remainingQuota,
        autoModeEnabled,
        dueSchedules,
        applyQueue,
      };
    }
  );

  app.post<{
    Body: {
      jobId: string;
      fields: FormFieldInput[];
    };
  }>("/api/extension/fill-plan", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const profile = await store.getProfile(userId);
    const answers = await store.listAnswers(userId);
    const { filled, missing } = mapFormFieldsFromVerifiedData({
      fields: Array.isArray(req.body?.fields) ? req.body.fields : [],
      profile,
      answers,
    });

    if (req.body?.jobId) {
      await store.updateJobStatus(
        userId,
        req.body.jobId,
        missing.length === 0 ? "FORM_FILLED_READY" : "NEEDS_USER_INPUT",
        missing
      );
    }

    return {
      readyToSubmit: missing.length === 0,
      filled,
      missing,
    };
  });

  app.post<{
    Body: {
      jobId: string;
      status: "APPLIED" | "SKIPPED" | "NEEDS_USER_INPUT" | "PAUSED_CAPTCHA" | "FORM_FILLED_READY";
      filledAnswers?: Record<string, string>;
      missingQuestions?: string[];
      notes?: string;
    };
  }>("/api/extension/report", async (req, reply) => {
    const userId = await requireUser(req, reply);
    if (!userId) return;
    const jobs = await store.listJobs(userId);
    const job = jobs.find((j) => j.id === req.body?.jobId);
    if (!job) return reply.code(404).send({ error: "Job not found" });

    if (req.body.status === "PAUSED_CAPTCHA") {
      await store.updateExtensionHeartbeat(userId, "PAUSED_CAPTCHA");
    }

    await store.updateJobStatus(
      userId,
      job.id,
      req.body.status,
      req.body.missingQuestions
    );

    if (req.body.status === "FORM_FILLED_READY") {
      return { ok: true, application: null };
    }

    const application = await store.recordApplication({
      userId,
      platform: job.platform,
      jobId: job.id,
      linkedinJobId: job.linkedinJobId,
      company: job.company,
      title: job.title,
      resumeId: job.matchedResumeId,
      resumeName: job.matchedResumeName,
      status: req.body.status,
      filledAnswers: req.body.filledAnswers || {},
      notes: req.body.notes || "",
    });

    return { ok: true, application };
  });

  return app;
}
