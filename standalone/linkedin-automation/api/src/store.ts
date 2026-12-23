import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";
import { LINKEDIN_CONFIG } from "./config.js";
import type {
  AnswerMemoryRecord,
  ApplicationRecord,
  DiscoveredJobRecord,
  ProfileRecord,
  ResumeRecord,
  ScheduleRecord,
  UserRecord,
} from "./types.js";

interface JsonStoreState {
  users: UserRecord[];
  profiles: ProfileRecord[];
  resumes: ResumeRecord[];
  answers: AnswerMemoryRecord[];
  schedules: ScheduleRecord[];
  jobs: DiscoveredJobRecord[];
  applications: ApplicationRecord[];
}

function emptyState(): JsonStoreState {
  return {
    users: [],
    profiles: [],
    resumes: [],
    answers: [],
    schedules: [],
    jobs: [],
    applications: [],
  };
}

export class StandaloneLinkedInStore {
  private pool: pg.Pool | null = null;
  private state: JsonStoreState = emptyState();
  private dataFile: string;

  constructor(options?: { databaseUrl?: string; dataFilePath?: string }) {
    const dbUrl = options?.databaseUrl ?? LINKEDIN_CONFIG.databaseUrl;
    this.dataFile = options?.dataFilePath ?? LINKEDIN_CONFIG.dataFilePath;

    if (dbUrl) {
      this.pool = new pg.Pool({
        connectionString: dbUrl,
        max: 5,
        ssl: dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1")
          ? undefined
          : { rejectUnauthorized: false },
      });
    } else {
      this.loadJson();
    }
  }

  get storageMode(): "postgres" | "json" {
    return this.pool ? "postgres" : "json";
  }

  async init(): Promise<void> {
    if (!this.pool) return;
    const schemaPath = new URL("../schema.sql", import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/,
      "$1"
    );
    const sql = fs.readFileSync(schemaPath, "utf8");
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
  }

  private loadJson(): void {
    try {
      if (fs.existsSync(this.dataFile)) {
        const raw = fs.readFileSync(this.dataFile, "utf8");
        this.state = { ...emptyState(), ...JSON.parse(raw) };
      }
    } catch {
      this.state = emptyState();
    }
  }

  private saveJson(): void {
    const dir = path.dirname(this.dataFile);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.dataFile, JSON.stringify(this.state, null, 2), "utf8");
  }

  // --- Users & Pairing ---
  async createUser(input: { email: string; passwordHash: string; name: string }): Promise<UserRecord> {
    const user: UserRecord = {
      id: `usr_${crypto.randomUUID()}`,
      email: input.email.toLowerCase().trim(),
      passwordHash: input.passwordHash,
      name: input.name.trim(),
      pairingTokenHash: null,
      extensionLastSeenAt: null,
      extensionStatus: "DISCONNECTED",
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_users (id, email, password_hash, name, extension_status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [user.id, user.email, user.passwordHash, user.name, user.extensionStatus, user.createdAt]
      );
      return user;
    }
    this.state.users.push(user);
    this.saveJson();
    return user;
  }

  async findOrCreateFirebaseUser(input: {
    uid: string;
    email: string;
    name: string;
  }): Promise<UserRecord> {
    const email = input.email.toLowerCase().trim();
    const byEmail = await this.findUserByEmail(email);
    if (byEmail) return byEmail;

    const byId = await this.findUserById(input.uid);
    if (byId) return byId;

    const user: UserRecord = {
      id: input.uid || `usr_${crypto.randomUUID()}`,
      email,
      passwordHash: `firebase_sso_${crypto.randomUUID()}`,
      name: input.name || email.split("@")[0],
      pairingTokenHash: null,
      extensionLastSeenAt: null,
      extensionStatus: "DISCONNECTED",
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_users (id, email, password_hash, name, extension_status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (email) DO NOTHING`,
        [user.id, user.email, user.passwordHash, user.name, user.extensionStatus, user.createdAt]
      );
      return (await this.findUserByEmail(email)) || user;
    }
    this.state.users.push(user);
    this.saveJson();
    return user;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const norm = email.toLowerCase().trim();
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM li_users WHERE email = $1`, [norm]);
      return r.rows[0] ? this.mapUser(r.rows[0]) : null;
    }
    return this.state.users.find((u) => u.email === norm) || null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM li_users WHERE id = $1`, [id]);
      return r.rows[0] ? this.mapUser(r.rows[0]) : null;
    }
    return this.state.users.find((u) => u.id === id) || null;
  }

  async findUserByPairingHash(hash: string): Promise<UserRecord | null> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM li_users WHERE pairing_token_hash = $1`, [hash]);
      return r.rows[0] ? this.mapUser(r.rows[0]) : null;
    }
    return this.state.users.find((u) => u.pairingTokenHash === hash) || null;
  }

  async setPairingTokenHash(userId: string, hash: string): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `UPDATE li_users SET pairing_token_hash = $2, extension_status = 'DISCONNECTED' WHERE id = $1`,
        [userId, hash]
      );
      return;
    }
    const u = this.state.users.find((x) => x.id === userId);
    if (u) {
      u.pairingTokenHash = hash;
      u.extensionStatus = "DISCONNECTED";
      this.saveJson();
    }
  }

  async updateExtensionHeartbeat(
    userId: string,
    status: "CONNECTED" | "PAUSED_CAPTCHA" | "DISCONNECTED"
  ): Promise<void> {
    const now = new Date().toISOString();
    if (this.pool) {
      await this.pool.query(
        `UPDATE li_users SET extension_status = $2, extension_last_seen_at = $3 WHERE id = $1`,
        [userId, status, now]
      );
      return;
    }
    const u = this.state.users.find((x) => x.id === userId);
    if (u) {
      u.extensionStatus = status;
      u.extensionLastSeenAt = now;
      this.saveJson();
    }
  }

  // --- Profile ---
  async getProfile(userId: string): Promise<ProfileRecord | null> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM li_profiles WHERE user_id = $1`, [userId]);
      return r.rows[0] ? this.mapProfile(r.rows[0]) : null;
    }
    return this.state.profiles.find((p) => p.userId === userId) || null;
  }

  async upsertProfile(profile: ProfileRecord): Promise<ProfileRecord> {
    const updated = { ...profile, updatedAt: new Date().toISOString() };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_profiles (
          user_id, full_name, email, phone, current_city, linkedin_url, github_url, portfolio_url,
          college, degree, branch, graduation_year, cgpa, skills, experience_years, notice_period_days,
          work_authorization, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18)
        ON CONFLICT (user_id) DO UPDATE SET
          full_name=EXCLUDED.full_name, email=EXCLUDED.email, phone=EXCLUDED.phone,
          current_city=EXCLUDED.current_city, linkedin_url=EXCLUDED.linkedin_url,
          github_url=EXCLUDED.github_url, portfolio_url=EXCLUDED.portfolio_url,
          college=EXCLUDED.college, degree=EXCLUDED.degree, branch=EXCLUDED.branch,
          graduation_year=EXCLUDED.graduation_year, cgpa=EXCLUDED.cgpa,
          skills=EXCLUDED.skills, experience_years=EXCLUDED.experience_years,
          notice_period_days=EXCLUDED.notice_period_days,
          work_authorization=EXCLUDED.work_authorization, updated_at=EXCLUDED.updated_at`,
        [
          updated.userId, updated.fullName, updated.email, updated.phone, updated.currentCity,
          updated.linkedinUrl, updated.githubUrl, updated.portfolioUrl, updated.college,
          updated.degree, updated.branch, updated.graduationYear, updated.cgpa,
          JSON.stringify(updated.skills), updated.experienceYears, updated.noticePeriodDays,
          updated.workAuthorization, updated.updatedAt,
        ]
      );
      return updated;
    }
    const idx = this.state.profiles.findIndex((p) => p.userId === updated.userId);
    if (idx >= 0) this.state.profiles[idx] = updated;
    else this.state.profiles.push(updated);
    this.saveJson();
    return updated;
  }

  // --- Resumes ---
  async listResumes(userId: string): Promise<ResumeRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_resumes WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return r.rows.map((row) => this.mapResume(row));
    }
    return this.state.resumes.filter((r) => r.userId === userId);
  }

  async addResume(
    input: Omit<ResumeRecord, "id" | "createdAt">
  ): Promise<ResumeRecord> {
    const rec: ResumeRecord = {
      ...input,
      id: `res_${crypto.randomUUID()}`,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      if (rec.isDefault) {
        await this.pool.query(`UPDATE li_resumes SET is_default = FALSE WHERE user_id = $1`, [rec.userId]);
      }
      await this.pool.query(
        `INSERT INTO li_resumes (id, user_id, role_label, file_name, keywords, summary, storage_url, is_default, created_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)`,
        [
          rec.id, rec.userId, rec.roleLabel, rec.fileName,
          JSON.stringify(rec.keywords), rec.summary, rec.storageUrl, rec.isDefault, rec.createdAt,
        ]
      );
      return rec;
    }
    if (rec.isDefault) {
      this.state.resumes.forEach((r) => {
        if (r.userId === rec.userId) r.isDefault = false;
      });
    }
    this.state.resumes.unshift(rec);
    this.saveJson();
    return rec;
  }

  async syncVaultResumes(
    userId: string,
    incoming: Array<Omit<ResumeRecord, "id" | "userId" | "createdAt">>
  ): Promise<ResumeRecord[]> {
    const clean = incoming
      .filter((r) => r.roleLabel.trim() && r.fileName.trim())
      .slice(0, 12);
    const now = new Date().toISOString();
    const records: ResumeRecord[] = clean.map((r, idx) => ({
      ...r,
      id: `res_sync_${userId.slice(0, 12)}_${idx}_${crypto
        .createHash("sha1")
        .update(`${r.roleLabel}:${r.fileName}`)
        .digest("hex")
        .slice(0, 8)}`,
      userId,
      isDefault: idx === 0 || Boolean(r.isDefault),
      createdAt: now,
    }));

    if (this.pool) {
      await this.pool.query(`DELETE FROM li_resumes WHERE user_id = $1`, [userId]);
      for (const rec of records) {
        await this.pool.query(
          `INSERT INTO li_resumes (id, user_id, role_label, file_name, keywords, summary, storage_url, is_default, created_at)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)`,
          [
            rec.id,
            rec.userId,
            rec.roleLabel,
            rec.fileName,
            JSON.stringify(rec.keywords),
            rec.summary,
            rec.storageUrl,
            rec.isDefault,
            rec.createdAt,
          ]
        );
      }
      return records;
    }

    this.state.resumes = [
      ...records,
      ...this.state.resumes.filter((r) => r.userId !== userId),
    ];
    this.saveJson();
    return records;
  }

  async deleteResume(userId: string, id: string): Promise<boolean> {
    if (this.pool) {
      const r = await this.pool.query(`DELETE FROM li_resumes WHERE user_id = $1 AND id = $2`, [userId, id]);
      return (r.rowCount || 0) > 0;
    }
    const before = this.state.resumes.length;
    this.state.resumes = this.state.resumes.filter((r) => !(r.userId === userId && r.id === id));
    if (this.state.resumes.length !== before) {
      this.saveJson();
      return true;
    }
    return false;
  }

  // --- Answer Memory ---
  async listAnswers(userId: string): Promise<AnswerMemoryRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_answer_memory WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return r.rows.map((row) => this.mapAnswer(row));
    }
    return this.state.answers.filter((a) => a.userId === userId);
  }

  async addAnswer(
    input: Omit<AnswerMemoryRecord, "id" | "createdAt">
  ): Promise<AnswerMemoryRecord> {
    const rec: AnswerMemoryRecord = {
      ...input,
      id: `ans_${crypto.randomUUID()}`,
      createdAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_answer_memory (id, user_id, question_pattern, answer_value, field_type, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [rec.id, rec.userId, rec.questionPattern, rec.answerValue, rec.fieldType, rec.createdAt]
      );
      return rec;
    }
    this.state.answers.unshift(rec);
    this.saveJson();
    return rec;
  }

  async deleteAnswer(userId: string, id: string): Promise<boolean> {
    if (this.pool) {
      const r = await this.pool.query(`DELETE FROM li_answer_memory WHERE user_id = $1 AND id = $2`, [userId, id]);
      return (r.rowCount || 0) > 0;
    }
    const before = this.state.answers.length;
    this.state.answers = this.state.answers.filter((a) => !(a.userId === userId && a.id === id));
    if (this.state.answers.length !== before) {
      this.saveJson();
      return true;
    }
    return false;
  }

  // --- Schedules ---
  async listEnabledSchedules(): Promise<ScheduleRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_schedules WHERE enabled = TRUE AND mode <> 'PAUSED' ORDER BY created_at DESC`
      );
      return r.rows.map((row) => this.mapSchedule(row));
    }
    return this.state.schedules.filter((s) => s.enabled && s.mode !== "PAUSED");
  }

  async listSchedules(userId: string): Promise<ScheduleRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_schedules WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return r.rows.map((row) => this.mapSchedule(row));
    }
    return this.state.schedules.filter((s) => s.userId === userId);
  }

  async upsertSchedule(
    input: Omit<ScheduleRecord, "id" | "createdAt"> & { id?: string }
  ): Promise<ScheduleRecord> {
    const id = input.id || `sch_${crypto.randomUUID()}`;
    const existing = input.id
      ? (await this.listSchedules(input.userId)).find((s) => s.id === input.id)
      : undefined;
    const rec: ScheduleRecord = {
      ...input,
      id,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_schedules (
          id, user_id, name, platform, role_keywords, locations, job_type, easy_apply_only, date_posted,
          schedule_times_ist, daily_apply_limit, min_match_score, mode, enabled, last_run_slot, created_at
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16)
        ON CONFLICT (id) DO UPDATE SET
          name=EXCLUDED.name, platform=EXCLUDED.platform, role_keywords=EXCLUDED.role_keywords, locations=EXCLUDED.locations,
          job_type=EXCLUDED.job_type, easy_apply_only=EXCLUDED.easy_apply_only,
          date_posted=EXCLUDED.date_posted, schedule_times_ist=EXCLUDED.schedule_times_ist,
          daily_apply_limit=EXCLUDED.daily_apply_limit, min_match_score=EXCLUDED.min_match_score,
          mode=EXCLUDED.mode, enabled=EXCLUDED.enabled, last_run_slot=EXCLUDED.last_run_slot`,
        [
          rec.id, rec.userId, rec.name, rec.platform, JSON.stringify(rec.roleKeywords),
          JSON.stringify(rec.locations), rec.jobType, rec.easyApplyOnly, rec.datePosted,
          JSON.stringify(rec.scheduleTimesIst), rec.dailyApplyLimit, rec.minMatchScore,
          rec.mode, rec.enabled, rec.lastRunSlot, rec.createdAt,
        ]
      );
      return rec;
    }
    const idx = this.state.schedules.findIndex((s) => s.id === id && s.userId === rec.userId);
    if (idx >= 0) this.state.schedules[idx] = rec;
    else this.state.schedules.unshift(rec);
    this.saveJson();
    return rec;
  }

  async deleteSchedule(userId: string, id: string): Promise<boolean> {
    if (this.pool) {
      const r = await this.pool.query(`DELETE FROM li_schedules WHERE user_id = $1 AND id = $2`, [userId, id]);
      return (r.rowCount || 0) > 0;
    }
    const before = this.state.schedules.length;
    this.state.schedules = this.state.schedules.filter((s) => !(s.userId === userId && s.id === id));
    if (this.state.schedules.length !== before) {
      this.saveJson();
      return true;
    }
    return false;
  }

  // --- Jobs (Deduplicated by userId + linkedinJobId) ---
  async listJobs(userId: string): Promise<DiscoveredJobRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_jobs WHERE user_id = $1 ORDER BY discovered_at DESC LIMIT 250`,
        [userId]
      );
      return r.rows.map((row) => this.mapJob(row));
    }
    return this.state.jobs.filter((j) => j.userId === userId);
  }

  async ingestJob(
    input: Omit<DiscoveredJobRecord, "id" | "discoveredAt">
  ): Promise<{ job: DiscoveredJobRecord; inserted: boolean }> {
    if (this.pool) {
      const normalizedCompany = input.company.trim().toLowerCase().replace(/\s+/g, " ");
      const normalizedTitle = input.title.trim().toLowerCase().replace(/\s+/g, " ");
      const existing = await this.pool.query(
        `SELECT * FROM li_jobs
         WHERE user_id = $1
           AND (
             linkedin_job_id = $2
             OR (
               platform = $3
               AND LOWER(TRIM(company)) = $4
               AND LOWER(TRIM(title)) = $5
             )
           )
         LIMIT 1`,
        [input.userId, input.linkedinJobId, input.platform, normalizedCompany, normalizedTitle]
      );
      if (existing.rows[0]) {
        return { job: this.mapJob(existing.rows[0]), inserted: false };
      }
      const rec: DiscoveredJobRecord = {
        ...input,
        id: `job_${crypto.randomUUID()}`,
        discoveredAt: new Date().toISOString(),
      };
      await this.pool.query(
        `INSERT INTO li_jobs (
          id, user_id, platform, linkedin_job_id, schedule_id, title, company, location, work_mode,
          apply_type, job_url, description, match_score, matched_resume_id, matched_resume_name,
          status, missing_questions, closes_at, discovered_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19)`,
        [
          rec.id, rec.userId, rec.platform, rec.linkedinJobId, rec.scheduleId, rec.title, rec.company,
          rec.location, rec.workMode, rec.applyType, rec.jobUrl, rec.description,
          rec.matchScore, rec.matchedResumeId, rec.matchedResumeName, rec.status,
          JSON.stringify(rec.missingQuestions), rec.closesAt || "", rec.discoveredAt,
        ]
      );
      return { job: rec, inserted: true };
    }

    const normalizedCompany = input.company.trim().toLowerCase().replace(/\s+/g, " ");
    const normalizedTitle = input.title.trim().toLowerCase().replace(/\s+/g, " ");
    const dup = this.state.jobs.find(
      (j) =>
        j.userId === input.userId &&
        (j.linkedinJobId === input.linkedinJobId ||
          (j.platform === input.platform &&
            j.company.trim().toLowerCase().replace(/\s+/g, " ") === normalizedCompany &&
            j.title.trim().toLowerCase().replace(/\s+/g, " ") === normalizedTitle))
    );
    if (dup) return { job: dup, inserted: false };
    const rec: DiscoveredJobRecord = {
      ...input,
      id: `job_${crypto.randomUUID()}`,
      discoveredAt: new Date().toISOString(),
    };
    this.state.jobs.unshift(rec);
    this.saveJson();
    return { job: rec, inserted: true };
  }

  async removeLowRelevanceJobs(userId: string, badIds: string[]): Promise<number> {
    if (badIds.length === 0) return 0;
    if (this.pool) {
      const r = await this.pool.query(
        `DELETE FROM li_jobs
         WHERE user_id = $1 AND id = ANY($2::text[]) AND status IN ('DISCOVERED','MATCHED','SKIPPED')`,
        [userId, badIds]
      );
      return r.rowCount || 0;
    }
    const before = this.state.jobs.length;
    const badSet = new Set(badIds);
    this.state.jobs = this.state.jobs.filter(
      (j) =>
        !(
          j.userId === userId &&
          badSet.has(j.id) &&
          (j.status === "DISCOVERED" || j.status === "MATCHED" || j.status === "SKIPPED")
        )
    );
    const removed = before - this.state.jobs.length;
    if (removed > 0) this.saveJson();
    return removed;
  }

  async updateJobScoring(
    userId: string,
    jobId: string,
    patch: {
      matchScore: number;
      matchedResumeId: string | null;
      matchedResumeName: string | null;
      status: DiscoveredJobRecord["status"];
    }
  ): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `UPDATE li_jobs
         SET match_score = $3, matched_resume_id = $4, matched_resume_name = $5, status = $6
         WHERE user_id = $1 AND id = $2`,
        [userId, jobId, patch.matchScore, patch.matchedResumeId, patch.matchedResumeName, patch.status]
      );
      return;
    }
    const job = this.state.jobs.find((j) => j.userId === userId && j.id === jobId);
    if (job) {
      job.matchScore = patch.matchScore;
      job.matchedResumeId = patch.matchedResumeId;
      job.matchedResumeName = patch.matchedResumeName;
      job.status = patch.status;
      this.saveJson();
    }
  }

  async updateJobStatus(
    userId: string,
    jobId: string,
    status: DiscoveredJobRecord["status"],
    missingQuestions?: string[]
  ): Promise<DiscoveredJobRecord | null> {
    if (this.pool) {
      const r = await this.pool.query(
        `UPDATE li_jobs SET status = $3, missing_questions = COALESCE($4::jsonb, missing_questions)
         WHERE user_id = $1 AND id = $2 RETURNING *`,
        [userId, jobId, status, missingQuestions ? JSON.stringify(missingQuestions) : null]
      );
      return r.rows[0] ? this.mapJob(r.rows[0]) : null;
    }
    const job = this.state.jobs.find((j) => j.userId === userId && j.id === jobId);
    if (!job) return null;
    job.status = status;
    if (missingQuestions) job.missingQuestions = missingQuestions;
    this.saveJson();
    return job;
  }

  // --- Applications ---
  async listApplications(userId: string): Promise<ApplicationRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM li_applications WHERE user_id = $1 ORDER BY applied_at DESC LIMIT 250`,
        [userId]
      );
      return r.rows.map((row) => this.mapApp(row));
    }
    return this.state.applications.filter((a) => a.userId === userId);
  }

  async countTodayApplications(userId: string): Promise<number> {
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM li_applications
         WHERE user_id = $1 AND status = 'APPLIED' AND applied_at >= $2`,
        [userId, startOfUtcDay.toISOString()]
      );
      return r.rows[0]?.cnt || 0;
    }
    const cutoff = startOfUtcDay.getTime();
    return this.state.applications.filter(
      (a) =>
        a.userId === userId &&
        a.status === "APPLIED" &&
        new Date(a.appliedAt).getTime() >= cutoff
    ).length;
  }

  async recordApplication(
    input: Omit<ApplicationRecord, "id" | "appliedAt">
  ): Promise<ApplicationRecord> {
    const rec: ApplicationRecord = {
      ...input,
      id: `app_${crypto.randomUUID()}`,
      appliedAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO li_applications (
          id, user_id, platform, job_id, linkedin_job_id, company, title, resume_id, resume_name,
          status, filled_answers, notes, applied_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)`,
        [
          rec.id, rec.userId, rec.platform, rec.jobId, rec.linkedinJobId, rec.company, rec.title,
          rec.resumeId, rec.resumeName, rec.status, JSON.stringify(rec.filledAnswers),
          rec.notes, rec.appliedAt,
        ]
      );
      return rec;
    }
    this.state.applications.unshift(rec);
    this.saveJson();
    return rec;
  }

  // --- Row Mappers ---
  private mapUser(r: Record<string, unknown>): UserRecord {
    return {
      id: String(r.id),
      email: String(r.email),
      passwordHash: String(r.password_hash),
      name: String(r.name || ""),
      pairingTokenHash: r.pairing_token_hash ? String(r.pairing_token_hash) : null,
      extensionLastSeenAt: r.extension_last_seen_at ? new Date(String(r.extension_last_seen_at)).toISOString() : null,
      extensionStatus: (String(r.extension_status || "DISCONNECTED") as UserRecord["extensionStatus"]),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapProfile(r: Record<string, unknown>): ProfileRecord {
    return {
      userId: String(r.user_id),
      fullName: String(r.full_name || ""),
      email: String(r.email || ""),
      phone: String(r.phone || ""),
      currentCity: String(r.current_city || ""),
      linkedinUrl: String(r.linkedin_url || ""),
      githubUrl: String(r.github_url || ""),
      portfolioUrl: String(r.portfolio_url || ""),
      college: String(r.college || ""),
      degree: String(r.degree || ""),
      branch: String(r.branch || ""),
      graduationYear: r.graduation_year != null ? Number(r.graduation_year) : null,
      cgpa: String(r.cgpa || ""),
      skills: Array.isArray(r.skills) ? (r.skills as string[]) : [],
      experienceYears: Number(r.experience_years || 0),
      noticePeriodDays: Number(r.notice_period_days || 0),
      workAuthorization: String(r.work_authorization || "India"),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    };
  }

  private mapResume(r: Record<string, unknown>): ResumeRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      roleLabel: String(r.role_label),
      fileName: String(r.file_name),
      keywords: Array.isArray(r.keywords) ? (r.keywords as string[]) : [],
      summary: String(r.summary || ""),
      storageUrl: String(r.storage_url || ""),
      isDefault: Boolean(r.is_default),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapAnswer(r: Record<string, unknown>): AnswerMemoryRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      questionPattern: String(r.question_pattern),
      answerValue: String(r.answer_value),
      fieldType: String(r.field_type || "text") as AnswerMemoryRecord["fieldType"],
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapSchedule(r: Record<string, unknown>): ScheduleRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      name: String(r.name),
      platform: String(r.platform || "LINKEDIN") as ScheduleRecord["platform"],
      roleKeywords: Array.isArray(r.role_keywords) ? (r.role_keywords as string[]) : [],
      locations: Array.isArray(r.locations) ? (r.locations as string[]) : [],
      jobType: String(r.job_type || "INTERNSHIP") as ScheduleRecord["jobType"],
      easyApplyOnly: Boolean(r.easy_apply_only),
      datePosted: String(r.date_posted || "PAST_24H") as ScheduleRecord["datePosted"],
      scheduleTimesIst: Array.isArray(r.schedule_times_ist) ? (r.schedule_times_ist as string[]) : ["10:00"],
      dailyApplyLimit: Number(r.daily_apply_limit || 15),
      minMatchScore: Number(r.min_match_score || 60),
      mode: String(r.mode || "ASSISTED") as ScheduleRecord["mode"],
      enabled: Boolean(r.enabled),
      lastRunSlot: r.last_run_slot ? String(r.last_run_slot) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapJob(r: Record<string, unknown>): DiscoveredJobRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      platform: String(r.platform || "LINKEDIN") as DiscoveredJobRecord["platform"],
      linkedinJobId: String(r.linkedin_job_id),
      scheduleId: r.schedule_id ? String(r.schedule_id) : null,
      title: String(r.title),
      company: String(r.company),
      location: String(r.location || ""),
      workMode: String(r.work_mode || ""),
      applyType: String(r.apply_type || "EASY_APPLY") as DiscoveredJobRecord["applyType"],
      jobUrl: String(r.job_url),
      description: String(r.description || ""),
      matchScore: Number(r.match_score || 0),
      matchedResumeId: r.matched_resume_id ? String(r.matched_resume_id) : null,
      matchedResumeName: r.matched_resume_name ? String(r.matched_resume_name) : null,
      status: String(r.status || "DISCOVERED") as DiscoveredJobRecord["status"],
      missingQuestions: Array.isArray(r.missing_questions) ? (r.missing_questions as string[]) : [],
      closesAt: r.closes_at ? String(r.closes_at) : "",
      discoveredAt: new Date(String(r.discovered_at)).toISOString(),
    };
  }

  private mapApp(r: Record<string, unknown>): ApplicationRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      platform: String(r.platform || "LINKEDIN") as ApplicationRecord["platform"],
      jobId: String(r.job_id),
      linkedinJobId: String(r.linkedin_job_id),
      company: String(r.company),
      title: String(r.title),
      resumeId: r.resume_id ? String(r.resume_id) : null,
      resumeName: r.resume_name ? String(r.resume_name) : null,
      status: String(r.status) as ApplicationRecord["status"],
      filledAnswers: (r.filled_answers as Record<string, string>) || {},
      notes: String(r.notes || ""),
      appliedAt: new Date(String(r.applied_at)).toISOString(),
    };
  }
}
