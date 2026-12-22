import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";
import { DISCOVERY_CONFIG } from "./config.js";
import {
  computeCanonicalJobHash,
  normalizeDomain,
  normalizeJobTitle,
} from "./security.js";
import type {
  CandidateSnapshotRecord,
  OpportunityMatchRecord,
} from "./matcher.js";
import type {
  CompanyRecord,
  ContactRecord,
  DiscoveryRunRecord,
  OpportunityRecord,
  OpportunitySourceRecord,
  OutreachHandoffRecord,
  RawDiscoveredJob,
  SourceStatusRecord,
} from "./types.js";

interface DiscoveryJsonState {
  companySeq: number;
  snapshots: CandidateSnapshotRecord[];
  companies: CompanyRecord[];
  opportunities: OpportunityRecord[];
  opportunitySources: OpportunitySourceRecord[];
  contacts: ContactRecord[];
  matches: OpportunityMatchRecord[];
  handoffs: OutreachHandoffRecord[];
  runs: DiscoveryRunRecord[];
  sourceStatuses: SourceStatusRecord[];
}

function emptyState(): DiscoveryJsonState {
  return {
    companySeq: 0,
    snapshots: [],
    companies: [],
    opportunities: [],
    opportunitySources: [],
    contacts: [],
    matches: [],
    handoffs: [],
    runs: [],
    sourceStatuses: [],
  };
}

const BLOCKED_ROLE_PREFIXES = ["sales", "support", "noreply", "no-reply", "marketing", "billing"];

export class DiscoveryStore {
  private pool: pg.Pool | null = null;
  private state: DiscoveryJsonState = emptyState();
  private dataFile: string;

  constructor(options?: { databaseUrl?: string; dataFilePath?: string }) {
    const dbUrl = options?.databaseUrl ?? DISCOVERY_CONFIG.databaseUrl;
    this.dataFile = options?.dataFilePath ?? DISCOVERY_CONFIG.dataFilePath;
    if (dbUrl) {
      this.pool = new pg.Pool({
        connectionString: dbUrl,
        max: 5,
        ssl:
          dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1")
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
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    fs.writeFileSync(this.dataFile, JSON.stringify(this.state, null, 2), "utf8");
  }

  private formatCompanyCode(seqNum: number): string {
    return `CMP-${String(seqNum).padStart(6, "0")}`;
  }

  async upsertCompany(input: {
    domain: string;
    name: string;
    careersUrl?: string;
    atsProvider?: string;
    atsBoardSlug?: string;
  }): Promise<{ company: CompanyRecord; inserted: boolean }> {
    const domain = normalizeDomain(input.domain);
    const now = new Date().toISOString();

    if (this.pool) {
      const existing = await this.pool.query(
        `SELECT * FROM companies WHERE domain = $1`,
        [domain]
      );
      if (existing.rows[0]) {
        const row = this.mapCompany(existing.rows[0]);
        if (
          (input.careersUrl && !row.careersUrl) ||
          (input.atsProvider && !row.atsProvider)
        ) {
          await this.pool.query(
            `UPDATE companies SET careers_url = COALESCE(NULLIF($2,''), careers_url),
             ats_provider = COALESCE(NULLIF($3,''), ats_provider),
             ats_board_slug = COALESCE(NULLIF($4,''), ats_board_slug)
             WHERE id = $1`,
            [row.id, input.careersUrl || "", input.atsProvider || "", input.atsBoardSlug || ""]
          );
        }
        return { company: row, inserted: false };
      }
      const seqRes = await this.pool.query(`SELECT nextval('seq_company_code')::int AS n`);
      const code = this.formatCompanyCode(Number(seqRes.rows[0].n));
      const rec: CompanyRecord = {
        id: `cmp_${crypto.randomUUID()}`,
        companyCode: code,
        domain,
        name: input.name.trim() || domain,
        industry: "",
        companyType: "",
        products: [],
        services: [],
        technologyStack: [],
        careersUrl: input.careersUrl || "",
        atsProvider: input.atsProvider || "",
        atsBoardSlug: input.atsBoardSlug || "",
        researchStatus: "PENDING",
        lastResearchedAt: null,
        createdAt: now,
      };
      await this.pool.query(
        `INSERT INTO companies (
          id, company_code, domain, name, industry, company_type, products, services,
          technology_stack, careers_url, ats_provider, ats_board_slug, research_status, created_at
        ) VALUES ($1,$2,$3,$4,'','','[]'::jsonb,'[]'::jsonb,'[]'::jsonb,$5,$6,$7,'PENDING',$8)`,
        [
          rec.id, rec.companyCode, rec.domain, rec.name, rec.careersUrl,
          rec.atsProvider, rec.atsBoardSlug, rec.createdAt,
        ]
      );
      return { company: rec, inserted: true };
    }

    const existing = this.state.companies.find((c) => c.domain === domain);
    if (existing) {
      if (input.careersUrl && !existing.careersUrl) existing.careersUrl = input.careersUrl;
      if (input.atsProvider && !existing.atsProvider) existing.atsProvider = input.atsProvider;
      if (input.atsBoardSlug && !existing.atsBoardSlug) existing.atsBoardSlug = input.atsBoardSlug;
      this.saveJson();
      return { company: existing, inserted: false };
    }
    this.state.companySeq += 1;
    const rec: CompanyRecord = {
      id: `cmp_${crypto.randomUUID()}`,
      companyCode: this.formatCompanyCode(this.state.companySeq),
      domain,
      name: input.name.trim() || domain,
      industry: "",
      companyType: "",
      products: [],
      services: [],
      technologyStack: [],
      careersUrl: input.careersUrl || "",
      atsProvider: input.atsProvider || "",
      atsBoardSlug: input.atsBoardSlug || "",
      researchStatus: "PENDING",
      lastResearchedAt: null,
      createdAt: now,
    };
    this.state.companies.unshift(rec);
    this.saveJson();
    return { company: rec, inserted: true };
  }

  async ingestOpportunity(raw: RawDiscoveredJob): Promise<{
    company: CompanyRecord;
    companyInserted: boolean;
    opportunity: OpportunityRecord;
    inserted: boolean;
  }> {
    const { company, inserted: companyInserted } = await this.upsertCompany({
      domain: raw.companyDomain,
      name: raw.companyName,
      careersUrl: raw.careersUrl,
      atsProvider: raw.atsProvider,
      atsBoardSlug: raw.atsBoardSlug,
    });

    const canonicalHash = computeCanonicalJobHash(company.domain, raw.title, raw.location);
    const now = new Date().toISOString();

    if (this.pool) {
      const existing = await this.pool.query(
        `SELECT * FROM opportunities WHERE canonical_hash = $1`,
        [canonicalHash]
      );
      let opp: OpportunityRecord;
      let inserted = false;
      if (existing.rows[0]) {
        opp = this.mapOpportunity(existing.rows[0]);
        await this.pool.query(`UPDATE opportunities SET last_verified_at = $2 WHERE id = $1`, [
          opp.id,
          now,
        ]);
      } else {
        inserted = true;
        opp = {
          id: `opp_${crypto.randomUUID()}`,
          companyId: company.id,
          canonicalHash,
          title: raw.title.trim(),
          normalizedTitle: normalizeJobTitle(raw.title),
          location: raw.location.trim(),
          workMode: raw.workMode || "",
          opportunityType: raw.opportunityType || "INTERNSHIP",
          isExploratoryStartup: Boolean(raw.isExploratoryStartup),
          description: (raw.description || "").slice(0, 10_000),
          requiredSkills: raw.requiredSkills || [],
          applyUrl: raw.applyUrl,
          status: "ACTIVE",
          firstSeenAt: now,
          lastVerifiedAt: now,
        };
        await this.pool.query(
          `INSERT INTO opportunities (
            id, company_id, canonical_hash, title, normalized_title, location, work_mode,
            opportunity_type, is_exploratory_startup, description, required_skills, apply_url,
            status, first_seen_at, last_verified_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,'ACTIVE',$13,$14)`,
          [
            opp.id, opp.companyId, opp.canonicalHash, opp.title, opp.normalizedTitle,
            opp.location, opp.workMode, opp.opportunityType, opp.isExploratoryStartup,
            opp.description, JSON.stringify(opp.requiredSkills), opp.applyUrl, now, now,
          ]
        );
      }

      await this.pool.query(
        `INSERT INTO opportunity_sources (id, opportunity_id, source_name, source_url, external_job_id, discovered_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (opportunity_id, source_url) DO NOTHING`,
        [`osrc_${crypto.randomUUID()}`, opp.id, raw.sourceName, raw.sourceUrl, raw.externalJobId || "", now]
      );

      if (Array.isArray(raw.publicEmails)) {
        for (const email of raw.publicEmails) {
          await this.recordPublicContact(company.id, email, raw.sourceUrl);
        }
      }

      return { company, companyInserted, opportunity: opp, inserted };
    }

    let opp = this.state.opportunities.find((o) => o.canonicalHash === canonicalHash);
    let inserted = false;
    if (opp) {
      opp.lastVerifiedAt = now;
    } else {
      inserted = true;
      opp = {
        id: `opp_${crypto.randomUUID()}`,
        companyId: company.id,
        canonicalHash,
        title: raw.title.trim(),
        normalizedTitle: normalizeJobTitle(raw.title),
        location: raw.location.trim(),
        workMode: raw.workMode || "",
        opportunityType: raw.opportunityType || "INTERNSHIP",
        isExploratoryStartup: Boolean(raw.isExploratoryStartup),
        description: (raw.description || "").slice(0, 10_000),
        requiredSkills: raw.requiredSkills || [],
        applyUrl: raw.applyUrl,
        status: "ACTIVE",
        firstSeenAt: now,
        lastVerifiedAt: now,
      };
      this.state.opportunities.unshift(opp);
    }

    const srcDup = this.state.opportunitySources.find(
      (s) => s.opportunityId === opp!.id && s.sourceUrl === raw.sourceUrl
    );
    if (!srcDup) {
      this.state.opportunitySources.push({
        id: `osrc_${crypto.randomUUID()}`,
        opportunityId: opp.id,
        sourceName: raw.sourceName,
        sourceUrl: raw.sourceUrl,
        externalJobId: raw.externalJobId || "",
        discoveredAt: now,
      });
    }

    if (Array.isArray(raw.publicEmails)) {
      for (const email of raw.publicEmails) {
        await this.recordPublicContact(company.id, email, raw.sourceUrl);
      }
    }

    this.saveJson();
    return { company, companyInserted, opportunity: opp, inserted };
  }

  async recordPublicContact(
    companyId: string,
    rawEmail: string,
    sourceUrl: string
  ): Promise<ContactRecord> {
    const email = rawEmail.trim().toLowerCase();
    const localPart = email.split("@")[0] || "";
    const blocked = BLOCKED_ROLE_PREFIXES.some(
      (p) => localPart === p || localPart.startsWith(`${p}.`)
    );
    const verificationStatus: ContactRecord["verificationStatus"] = blocked
      ? "sales_only"
      : "verified_public";

    if (this.pool) {
      const existing = await this.pool.query(
        `SELECT * FROM contacts WHERE company_id = $1 AND email = $2`,
        [companyId, email]
      );
      if (existing.rows[0]) {
        return this.mapContact(existing.rows[0]);
      }
      const rec: ContactRecord = {
        id: `cnt_${crypto.randomUUID()}`,
        companyId,
        email,
        fullName: "",
        designation: "",
        verificationStatus,
        mxHost: "",
        isRoleBlocked: blocked,
        createdAt: new Date().toISOString(),
      };
      await this.pool.query(
        `INSERT INTO contacts (id, company_id, email, verification_status, is_role_blocked, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [rec.id, rec.companyId, rec.email, rec.verificationStatus, rec.isRoleBlocked, rec.createdAt]
      );
      await this.pool.query(
        `INSERT INTO contact_sources (id, contact_id, source_url, evidence_snippet, discovered_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [`csrc_${crypto.randomUUID()}`, rec.id, sourceUrl, "Extracted from public careers/contact page", rec.createdAt]
      );
      return rec;
    }

    const dup = this.state.contacts.find((c) => c.companyId === companyId && c.email === email);
    if (dup) return dup;
    const rec: ContactRecord = {
      id: `cnt_${crypto.randomUUID()}`,
      companyId,
      email,
      fullName: "",
      designation: "",
      verificationStatus,
      mxHost: "",
      isRoleBlocked: blocked,
      createdAt: new Date().toISOString(),
    };
    this.state.contacts.unshift(rec);
    this.saveJson();
    return rec;
  }

  async createRun(input: {
    userId: string;
    triggerSource: string;
    queriesGenerated: number;
  }): Promise<DiscoveryRunRecord> {
    const rec: DiscoveryRunRecord = {
      id: `run_${crypto.randomUUID()}`,
      userId: input.userId,
      triggerSource: input.triggerSource,
      queriesGenerated: input.queriesGenerated,
      companiesDiscovered: 0,
      opportunitiesDiscovered: 0,
      duplicatesMerged: 0,
      qualifiedMatches: 0,
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO discovery_runs (id, user_id, trigger_source, queries_generated, status, started_at)
         VALUES ($1,$2,$3,$4,'RUNNING',$5)`,
        [rec.id, rec.userId, rec.triggerSource, rec.queriesGenerated, rec.startedAt]
      );
      return rec;
    }
    this.state.runs.unshift(rec);
    this.saveJson();
    return rec;
  }

  async finishRun(
    runId: string,
    stats: {
      companiesDiscovered: number;
      opportunitiesDiscovered: number;
      duplicatesMerged: number;
      status: "COMPLETED" | "FAILED";
    }
  ): Promise<DiscoveryRunRecord | null> {
    const now = new Date().toISOString();
    if (this.pool) {
      const r = await this.pool.query(
        `UPDATE discovery_runs SET companies_discovered = $2, opportunities_discovered = $3,
         duplicates_merged = $4, status = $5, completed_at = $6 WHERE id = $1 RETURNING *`,
        [
          runId,
          stats.companiesDiscovered,
          stats.opportunitiesDiscovered,
          stats.duplicatesMerged,
          stats.status,
          now,
        ]
      );
      return r.rows[0] ? this.mapRun(r.rows[0]) : null;
    }
    const run = this.state.runs.find((r) => r.id === runId);
    if (!run) return null;
    run.companiesDiscovered = stats.companiesDiscovered;
    run.opportunitiesDiscovered = stats.opportunitiesDiscovered;
    run.duplicatesMerged = stats.duplicatesMerged;
    run.status = stats.status;
    run.completedAt = now;
    this.saveJson();
    return run;
  }

  async recordSourceStatus(
    input: Omit<SourceStatusRecord, "id" | "checkedAt">
  ): Promise<SourceStatusRecord> {
    const rec: SourceStatusRecord = {
      ...input,
      id: `src_${crypto.randomUUID()}`,
      checkedAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO discovery_source_status (
          id, run_id, source_name, category, status, records_found, error_message, duration_ms, checked_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          rec.id, rec.runId, rec.sourceName, rec.category, rec.status,
          rec.recordsFound, rec.errorMessage, rec.durationMs, rec.checkedAt,
        ]
      );
      return rec;
    }
    this.state.sourceStatuses.unshift(rec);
    this.saveJson();
    return rec;
  }

  async listRuns(): Promise<DiscoveryRunRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM discovery_runs ORDER BY started_at DESC LIMIT 50`);
      return r.rows.map((row) => this.mapRun(row));
    }
    return this.state.runs.slice(0, 50);
  }

  async getRunCoverage(runId: string): Promise<SourceStatusRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM discovery_source_status WHERE run_id = $1 ORDER BY checked_at ASC`,
        [runId]
      );
      return r.rows.map((row) => this.mapSourceStatus(row));
    }
    return this.state.sourceStatuses.filter((s) => s.runId === runId);
  }

  async listCompanies(): Promise<CompanyRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM companies ORDER BY created_at DESC LIMIT 200`);
      return r.rows.map((row) => this.mapCompany(row));
    }
    return this.state.companies.slice(0, 200);
  }

  async listOpportunities(): Promise<Array<OpportunityRecord & { companyName?: string; companyCode?: string; sources?: OpportunitySourceRecord[] }>> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT o.*, c.name AS company_name, c.company_code
         FROM opportunities o JOIN companies c ON c.id = o.company_id
         ORDER BY o.last_verified_at DESC LIMIT 200`
      );
      return r.rows.map((row) => ({
        ...this.mapOpportunity(row),
        companyName: String(row.company_name || ""),
        companyCode: String(row.company_code || ""),
      }));
    }
    return this.state.opportunities.slice(0, 200).map((o) => {
      const c = this.state.companies.find((x) => x.id === o.companyId);
      const sources = this.state.opportunitySources.filter((s) => s.opportunityId === o.id);
      return { ...o, companyName: c?.name, companyCode: c?.companyCode, sources };
    });
  }

  async listContacts(companyId?: string): Promise<ContactRecord[]> {
    if (this.pool) {
      const r = companyId
        ? await this.pool.query(`SELECT * FROM contacts WHERE company_id = $1 ORDER BY created_at DESC`, [companyId])
        : await this.pool.query(`SELECT * FROM contacts ORDER BY created_at DESC LIMIT 200`);
      return r.rows.map((row) => this.mapContact(row));
    }
    return companyId
      ? this.state.contacts.filter((c) => c.companyId === companyId)
      : this.state.contacts.slice(0, 200);
  }

  async findCompanyById(id: string): Promise<CompanyRecord | null> {
    if (this.pool) {
      const r = await this.pool.query(`SELECT * FROM companies WHERE id = $1`, [id]);
      return r.rows[0] ? this.mapCompany(r.rows[0]) : null;
    }
    return this.state.companies.find((c) => c.id === id) || null;
  }

  async updateCompanyEnrichment(
    companyId: string,
    enrichment: {
      industry: string;
      companyType: string;
      products: string[];
      services: string[];
      technologyStack: string[];
      careersUrl?: string;
      researchStatus: "RESEARCHED" | "PARTIAL";
    }
  ): Promise<CompanyRecord | null> {
    const now = new Date().toISOString();
    if (this.pool) {
      const r = await this.pool.query(
        `UPDATE companies SET
          industry = $2, company_type = $3, products = $4::jsonb, services = $5::jsonb,
          technology_stack = $6::jsonb, careers_url = COALESCE(NULLIF($7,''), careers_url),
          research_status = $8, last_researched_at = $9
         WHERE id = $1 RETURNING *`,
        [
          companyId,
          enrichment.industry,
          enrichment.companyType,
          JSON.stringify(enrichment.products),
          JSON.stringify(enrichment.services),
          JSON.stringify(enrichment.technologyStack),
          enrichment.careersUrl || "",
          enrichment.researchStatus,
          now,
        ]
      );
      return r.rows[0] ? this.mapCompany(r.rows[0]) : null;
    }
    const c = this.state.companies.find((x) => x.id === companyId);
    if (!c) return null;
    c.industry = enrichment.industry;
    c.companyType = enrichment.companyType;
    c.products = enrichment.products;
    c.services = enrichment.services;
    c.technologyStack = enrichment.technologyStack;
    if (enrichment.careersUrl) c.careersUrl = enrichment.careersUrl;
    c.researchStatus = enrichment.researchStatus;
    c.lastResearchedAt = now;
    this.saveJson();
    return c;
  }

  async upsertVerifiedContact(input: {
    companyId: string;
    email: string;
    verificationStatus: ContactRecord["verificationStatus"];
    mxHost: string;
    isRoleBlocked: boolean;
    sourceUrl: string;
    evidenceSnippet: string;
  }): Promise<ContactRecord> {
    const email = input.email.trim().toLowerCase();
    const now = new Date().toISOString();
    if (this.pool) {
      const r = await this.pool.query(
        `INSERT INTO contacts (id, company_id, email, verification_status, mx_host, is_role_blocked, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (company_id, email) DO UPDATE SET
           verification_status = EXCLUDED.verification_status,
           mx_host = EXCLUDED.mx_host,
           is_role_blocked = EXCLUDED.is_role_blocked
         RETURNING *`,
        [
          `cnt_${crypto.randomUUID()}`,
          input.companyId,
          email,
          input.verificationStatus,
          input.mxHost,
          input.isRoleBlocked,
          now,
        ]
      );
      const contact = this.mapContact(r.rows[0]);
      await this.pool.query(
        `INSERT INTO contact_sources (id, contact_id, source_url, evidence_snippet, discovered_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [`csrc_${crypto.randomUUID()}`, contact.id, input.sourceUrl, input.evidenceSnippet, now]
      );
      return contact;
    }

    const existing = this.state.contacts.find(
      (c) => c.companyId === input.companyId && c.email === email
    );
    if (existing) {
      existing.verificationStatus = input.verificationStatus;
      existing.mxHost = input.mxHost;
      existing.isRoleBlocked = input.isRoleBlocked;
      this.saveJson();
      return existing;
    }
    const rec: ContactRecord = {
      id: `cnt_${crypto.randomUUID()}`,
      companyId: input.companyId,
      email,
      fullName: "",
      designation: "",
      verificationStatus: input.verificationStatus,
      mxHost: input.mxHost,
      isRoleBlocked: input.isRoleBlocked,
      createdAt: now,
    };
    this.state.contacts.unshift(rec);
    this.saveJson();
    return rec;
  }

  async upsertSnapshot(
    input: Omit<CandidateSnapshotRecord, "id" | "syncedAt">
  ): Promise<CandidateSnapshotRecord> {
    const now = new Date().toISOString();
    const rec: CandidateSnapshotRecord = {
      ...input,
      id: `snp_${crypto.randomUUID()}`,
      syncedAt: now,
    };
    if (this.pool) {
      const r = await this.pool.query(
        `INSERT INTO discovery_candidate_snapshots (
          id, user_id, role_id, role_name, resume_id, resume_label, skills, projects,
          experience_years, graduation_year, locations, synced_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11::jsonb,$12)
        ON CONFLICT (user_id, role_id) DO UPDATE SET
          role_name = EXCLUDED.role_name, resume_id = EXCLUDED.resume_id,
          resume_label = EXCLUDED.resume_label, skills = EXCLUDED.skills,
          projects = EXCLUDED.projects, experience_years = EXCLUDED.experience_years,
          graduation_year = EXCLUDED.graduation_year, locations = EXCLUDED.locations,
          synced_at = EXCLUDED.synced_at
        RETURNING *`,
        [
          rec.id, rec.userId, rec.roleId, rec.roleName, rec.resumeId, rec.resumeLabel,
          JSON.stringify(rec.skills), JSON.stringify(rec.projects), rec.experienceYears,
          rec.graduationYear, JSON.stringify(rec.locations), now,
        ]
      );
      return this.mapSnapshot(r.rows[0]);
    }

    const idx = this.state.snapshots.findIndex(
      (s) => s.userId === input.userId && s.roleId === input.roleId
    );
    if (idx >= 0) {
      rec.id = this.state.snapshots[idx].id;
      this.state.snapshots[idx] = rec;
    } else {
      this.state.snapshots.unshift(rec);
    }
    this.saveJson();
    return rec;
  }

  async listSnapshots(userId?: string): Promise<CandidateSnapshotRecord[]> {
    if (this.pool) {
      const r = userId
        ? await this.pool.query(`SELECT * FROM discovery_candidate_snapshots WHERE user_id = $1`, [userId])
        : await this.pool.query(`SELECT * FROM discovery_candidate_snapshots`);
      return r.rows.map((row) => this.mapSnapshot(row));
    }
    return userId ? this.state.snapshots.filter((s) => s.userId === userId) : this.state.snapshots;
  }

  async upsertOpportunityMatch(
    input: Omit<OpportunityMatchRecord, "id" | "evaluatedAt">
  ): Promise<OpportunityMatchRecord> {
    const now = new Date().toISOString();
    const rec: OpportunityMatchRecord = {
      ...input,
      id: `mat_${crypto.randomUUID()}`,
      evaluatedAt: now,
    };
    if (this.pool) {
      const r = await this.pool.query(
        `INSERT INTO opportunity_matches (
          id, opportunity_id, user_id, role_id, resume_id, match_score, skills_score,
          projects_score, experience_score, education_score, location_score,
          eligibility_status, match_reason, evaluated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (opportunity_id, user_id, role_id) DO UPDATE SET
          resume_id = EXCLUDED.resume_id, match_score = EXCLUDED.match_score,
          skills_score = EXCLUDED.skills_score, projects_score = EXCLUDED.projects_score,
          experience_score = EXCLUDED.experience_score, education_score = EXCLUDED.education_score,
          location_score = EXCLUDED.location_score, eligibility_status = EXCLUDED.eligibility_status,
          match_reason = EXCLUDED.match_reason, evaluated_at = EXCLUDED.evaluated_at
        RETURNING *`,
        [
          rec.id, rec.opportunityId, rec.userId, rec.roleId, rec.resumeId, rec.matchScore,
          rec.skillsScore, rec.projectsScore, rec.experienceScore, rec.educationScore,
          rec.locationScore, rec.eligibilityStatus, rec.matchReason, now,
        ]
      );
      return this.mapMatch(r.rows[0]);
    }
    const idx = this.state.matches.findIndex(
      (m) =>
        m.opportunityId === input.opportunityId &&
        m.userId === input.userId &&
        m.roleId === input.roleId
    );
    if (idx >= 0) {
      rec.id = this.state.matches[idx].id;
      this.state.matches[idx] = rec;
    } else {
      this.state.matches.unshift(rec);
    }
    this.saveJson();
    return rec;
  }

  async listMatches(userId?: string): Promise<Array<OpportunityMatchRecord & { title?: string; companyName?: string; companyCode?: string; applyUrl?: string }>> {
    if (this.pool) {
      const r = userId
        ? await this.pool.query(
            `SELECT m.*, o.title, o.apply_url, c.name AS company_name, c.company_code
             FROM opportunity_matches m
             JOIN opportunities o ON o.id = m.opportunity_id
             JOIN companies c ON c.id = o.company_id
             WHERE m.user_id = $1
             ORDER BY m.match_score DESC`,
            [userId]
          )
        : await this.pool.query(
            `SELECT m.*, o.title, o.apply_url, c.name AS company_name, c.company_code
             FROM opportunity_matches m
             JOIN opportunities o ON o.id = m.opportunity_id
             JOIN companies c ON c.id = o.company_id
             ORDER BY m.match_score DESC`
          );
      return r.rows.map((row) => ({
        ...this.mapMatch(row),
        title: String(row.title || ""),
        companyName: String(row.company_name || ""),
        companyCode: String(row.company_code || ""),
        applyUrl: String(row.apply_url || ""),
      }));
    }
    return this.state.matches
      .filter((m) => !userId || m.userId === userId)
      .sort((a, b) => b.matchScore - a.matchScore)
      .map((m) => {
        const opp = this.state.opportunities.find((o) => o.id === m.opportunityId);
        const comp = opp ? this.state.companies.find((c) => c.id === opp.companyId) : undefined;
        return {
          ...m,
          title: opp?.title,
          companyName: comp?.name,
          companyCode: comp?.companyCode,
          applyUrl: opp?.applyUrl,
        };
      });
  }

  private mapSnapshot(r: Record<string, unknown>): CandidateSnapshotRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      roleId: String(r.role_id),
      roleName: String(r.role_name),
      resumeId: r.resume_id ? String(r.resume_id) : null,
      resumeLabel: String(r.resume_label || ""),
      skills: Array.isArray(r.skills) ? (r.skills as string[]) : [],
      projects: Array.isArray(r.projects) ? (r.projects as string[]) : [],
      experienceYears: Number(r.experience_years || 0),
      graduationYear: r.graduation_year != null ? Number(r.graduation_year) : null,
      locations: Array.isArray(r.locations) ? (r.locations as string[]) : [],
      syncedAt: new Date(String(r.synced_at)).toISOString(),
    };
  }

  private mapMatch(r: Record<string, unknown>): OpportunityMatchRecord {
    return {
      id: String(r.id),
      opportunityId: String(r.opportunity_id),
      userId: String(r.user_id),
      roleId: String(r.role_id),
      resumeId: r.resume_id ? String(r.resume_id) : null,
      matchScore: Number(r.match_score || 0),
      skillsScore: Number(r.skills_score || 0),
      projectsScore: Number(r.projects_score || 0),
      experienceScore: Number(r.experience_score || 0),
      educationScore: Number(r.education_score || 0),
      locationScore: Number(r.location_score || 0),
      eligibilityStatus: String(r.eligibility_status || "ELIGIBLE") as OpportunityMatchRecord["eligibilityStatus"],
      matchReason: String(r.match_reason || ""),
      evaluatedAt: new Date(String(r.evaluated_at)).toISOString(),
    };
  }

  private mapCompany(r: Record<string, unknown>): CompanyRecord {
    return {
      id: String(r.id),
      companyCode: String(r.company_code),
      domain: String(r.domain),
      name: String(r.name),
      industry: String(r.industry || ""),
      companyType: String(r.company_type || ""),
      products: Array.isArray(r.products) ? (r.products as string[]) : [],
      services: Array.isArray(r.services) ? (r.services as string[]) : [],
      technologyStack: Array.isArray(r.technology_stack) ? (r.technology_stack as string[]) : [],
      careersUrl: String(r.careers_url || ""),
      atsProvider: String(r.ats_provider || ""),
      atsBoardSlug: String(r.ats_board_slug || ""),
      researchStatus: String(r.research_status || "PENDING") as CompanyRecord["researchStatus"],
      lastResearchedAt: r.last_researched_at ? new Date(String(r.last_researched_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapOpportunity(r: Record<string, unknown>): OpportunityRecord {
    return {
      id: String(r.id),
      companyId: String(r.company_id),
      canonicalHash: String(r.canonical_hash),
      title: String(r.title),
      normalizedTitle: String(r.normalized_title),
      location: String(r.location || ""),
      workMode: String(r.work_mode || ""),
      opportunityType: String(r.opportunity_type || "INTERNSHIP") as OpportunityRecord["opportunityType"],
      isExploratoryStartup: Boolean(r.is_exploratory_startup),
      description: String(r.description || ""),
      requiredSkills: Array.isArray(r.required_skills) ? (r.required_skills as string[]) : [],
      applyUrl: String(r.apply_url),
      status: String(r.status || "ACTIVE") as OpportunityRecord["status"],
      firstSeenAt: new Date(String(r.first_seen_at)).toISOString(),
      lastVerifiedAt: new Date(String(r.last_verified_at)).toISOString(),
    };
  }

  private mapContact(r: Record<string, unknown>): ContactRecord {
    return {
      id: String(r.id),
      companyId: String(r.company_id),
      email: String(r.email),
      fullName: String(r.full_name || ""),
      designation: String(r.designation || ""),
      verificationStatus: String(r.verification_status || "syntax_valid") as ContactRecord["verificationStatus"],
      mxHost: String(r.mx_host || ""),
      isRoleBlocked: Boolean(r.is_role_blocked),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapRun(r: Record<string, unknown>): DiscoveryRunRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id || "system"),
      triggerSource: String(r.trigger_source || "manual"),
      queriesGenerated: Number(r.queries_generated || 0),
      companiesDiscovered: Number(r.companies_discovered || 0),
      opportunitiesDiscovered: Number(r.opportunities_discovered || 0),
      duplicatesMerged: Number(r.duplicates_merged || 0),
      qualifiedMatches: Number(r.qualified_matches || 0),
      status: String(r.status || "RUNNING") as DiscoveryRunRecord["status"],
      startedAt: new Date(String(r.started_at)).toISOString(),
      completedAt: r.completed_at ? new Date(String(r.completed_at)).toISOString() : null,
    };
  }

  private mapSourceStatus(r: Record<string, unknown>): SourceStatusRecord {
    return {
      id: String(r.id),
      runId: String(r.run_id),
      sourceName: String(r.source_name),
      category: String(r.category) as SourceStatusRecord["category"],
      status: String(r.status) as SourceStatusRecord["status"],
      recordsFound: Number(r.records_found || 0),
      errorMessage: String(r.error_message || ""),
      durationMs: Number(r.duration_ms || 0),
      checkedAt: new Date(String(r.checked_at)).toISOString(),
    };
  }

  async hasHandoff(opportunityId: string, contactId: string): Promise<boolean> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT 1 FROM outreach_handoffs WHERE opportunity_id = $1 AND contact_id = $2 LIMIT 1`,
        [opportunityId, contactId]
      );
      return (r.rowCount || 0) > 0;
    }
    return this.state.handoffs.some(
      (h) => h.opportunityId === opportunityId && h.contactId === contactId
    );
  }

  async recordHandoff(
    input: Omit<OutreachHandoffRecord, "id" | "handedOffAt">
  ): Promise<OutreachHandoffRecord> {
    const rec: OutreachHandoffRecord = {
      ...input,
      id: `hnd_${crypto.randomUUID()}`,
      handedOffAt: new Date().toISOString(),
    };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO outreach_handoffs (
          id, opportunity_id, match_id, contact_id, handoff_status, target_endpoint, payload_json, handed_off_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
        [
          rec.id,
          rec.opportunityId,
          rec.matchId,
          rec.contactId,
          rec.handoffStatus,
          rec.targetEndpoint,
          JSON.stringify(rec.payloadJson),
          rec.handedOffAt,
        ]
      );
      return rec;
    }
    this.state.handoffs.unshift(rec);
    this.saveJson();
    return rec;
  }

  async listHandoffs(): Promise<OutreachHandoffRecord[]> {
    if (this.pool) {
      const r = await this.pool.query(
        `SELECT * FROM outreach_handoffs ORDER BY handed_off_at DESC LIMIT 200`
      );
      return r.rows.map((row) => ({
        id: String(row.id),
        opportunityId: String(row.opportunity_id),
        matchId: row.match_id ? String(row.match_id) : null,
        contactId: row.contact_id ? String(row.contact_id) : null,
        handoffStatus: String(row.handoff_status) as OutreachHandoffRecord["handoffStatus"],
        targetEndpoint: String(row.target_endpoint || ""),
        payloadJson: (row.payload_json as Record<string, unknown>) || {},
        handedOffAt: new Date(String(row.handed_off_at)).toISOString(),
      }));
    }
    return this.state.handoffs.slice(0, 200);
  }
}
