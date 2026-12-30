import pg from "pg";
import { WORKER_CONFIG } from "./config.js";
import type { QueueManager } from "./queues.js";

const { Pool } = pg;

export interface CachedRepoSchedule {
  id: string;
  userId: string;
  scheduleTimes: string[];
  scheduleTzOffset: number;
  lastAutoSlot: string;
  updatedAt?: string;
}

function getDueSlot(meta: {
  scheduleTimes: string[];
  scheduleTzOffset: number;
  lastAutoSlot: string;
  updatedAt?: string;
}): string | null {
  const times = Array.isArray(meta.scheduleTimes) ? meta.scheduleTimes : ["09:00"];
  const tzOffsetMin =
    typeof meta.scheduleTzOffset === "number" ? meta.scheduleTzOffset : -330;
  const nowMs = Date.now();
  const localNow = new Date(nowMs - tzOffsetMin * 60_000);
  const currentMin = localNow.getUTCHours() * 60 + localNow.getUTCMinutes();
  const updatedMs = meta.updatedAt ? Date.parse(meta.updatedAt) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");

  for (const slot of times) {
    if (!/^\d{2}:\d{2}$/.test(slot)) continue;
    const [hh, mm] = slot.split(":").map(Number);
    const slotMin = hh * 60 + mm;
    const elapsedAfter = (currentMin - slotMin + 1440) % 1440;
    if (elapsedAfter < 0 || elapsedAfter > 180) continue;

    const slotUtcMs = nowMs - elapsedAfter * 60_000;
    const slotLocal = new Date(slotUtcMs - tzOffsetMin * 60_000);
    const slotKey = `${slotLocal.getUTCFullYear()}-${pad(slotLocal.getUTCMonth() + 1)}-${pad(slotLocal.getUTCDate())} ${slot}`;
    if (meta.lastAutoSlot === slotKey) continue;
    if (!updatedMs || slotUtcMs + 90_000 >= updatedMs) {
      return slotKey;
    }
  }
  return null;
}

function createPgPool(url: string): pg.Pool | null {
  if (!url) return null;
  let safeConn = url;
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.get("sslmode") === "require") {
      parsed.searchParams.delete("sslmode");
      safeConn = parsed.toString();
    }
  } catch {
    // keep raw url
  }
  const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
  const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
  return new Pool({
    connectionString: safeConn,
    ssl: isLocal
      ? false
      : caCert
        ? { rejectUnauthorized: true, ca: caCert }
        : { rejectUnauthorized: false },
    max: 2,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 15_000,
  });
}

export interface SchedulerStatus {
  githubReposCached: number;
  mailUsersCached: number;
  lastSyncAt: string | null;
  lastTickAt: string | null;
  lastError: string | null;
  totalGithubEnqueued: number;
  totalMailEnqueued: number;
}

export interface CentralScheduler {
  start(): void;
  refreshSchedules(): Promise<{ githubReposCached: number; mailUsersCached: number }>;
  tickOnce(): Promise<{ githubEnqueued: number; mailEnqueued: number }>;
  getStatus(): SchedulerStatus;
  stop(): Promise<void>;
}

/**
 * Evaluates IST due slots every 60s against cached schedules, syncing DBs only
 * on interval (default 15m) so Neon DB-02 can scale to zero cleanly between sync windows.
 */
export function createCentralScheduler(qm: QueueManager): CentralScheduler {
  const ghPool = createPgPool(WORKER_CONFIG.githubDbUrl);
  const jobsPool = createPgPool(WORKER_CONFIG.jobsDbUrl);

  let cachedRepos: CachedRepoSchedule[] = [];
  let cachedMailUsers: {
    userId: string;
    scheduleTimes: string[];
    scheduleTzOffset: number;
    lastAutoSlot: string;
    dailyCap: number;
  }[] = [];

  let syncTimer: NodeJS.Timeout | null = null;
  let tickTimer: NodeJS.Timeout | null = null;
  const firedRepoSlots = new Map<string, number>();
  const slotRetryCounts = new Map<string, number>();
  const firedMailSlots = new Map<string, number>();
  const mailRetryCounts = new Map<string, number>();
  let lastSyncAt: string | null = null;
  let lastTickAt: string | null = null;
  let lastError: string | null = null;
  let lastEmptyRecoveryMs = 0;
  let lastEmptyMailRecoveryMs = 0;
  let totalGithubEnqueued = 0;
  let totalMailEnqueued = 0;

  qm.onJobExhausted((entry) => {
    if (entry.queue === "github-maintenance") {
      const uid = String(entry.payload.userId || "");
      const rid = String(entry.payload.repoId || "");
      const slot = String(entry.payload.slotKey || "");
      if (uid && rid && slot) {
        const key = `${uid}::${rid}::${slot}`;
        firedRepoSlots.delete(key);
        const attempts = slotRetryCounts.get(key) || 1;
        if (attempts < 3) {
          const cached = cachedRepos.find((r) => r.userId === uid && r.id === rid);
          if (cached && cached.lastAutoSlot === slot) {
            cached.lastAutoSlot = "";
          }
        }
      }
    } else if (entry.queue === "email-outreach") {
      const uid = String(entry.payload.userId || "");
      const slot = String(entry.payload.slotKey || "");
      if (uid && slot) {
        const key = `${uid}::${slot}`;
        firedMailSlots.delete(key);
        const attempts = mailRetryCounts.get(key) || 1;
        if (attempts < 2) {
          const cached = cachedMailUsers.find((u) => u.userId === uid);
          if (cached && cached.lastAutoSlot === slot) {
            cached.lastAutoSlot = "";
          }
        }
      }
    }
  });

  async function refreshMailSettingsOnly() {
    if (!jobsPool) return;
    try {
      const res = await jobsPool.query(
        `SELECT m.user_id, m.schedule_mode, m.global_schedule_times, m.schedule_tz_offset, m.last_auto_slot, m.daily_cap, m.approval_mode,
                COALESCE(
                  ARRAY(
                    SELECT DISTINCT t
                    FROM role_profiles r, jsonb_array_elements_text(r.schedule_times) AS t
                    WHERE r.user_id = m.user_id AND r.enabled = TRUE
                  ),
                  ARRAY[]::text[]
                ) AS role_times
         FROM mail_automation_settings m
         WHERE m.enabled = TRUE`
      );
      cachedMailUsers = res.rows
        .filter((r: Record<string, unknown>) => String(r.approval_mode || "auto") !== "pause")
        .map((r: Record<string, unknown>) => {
          const userId = String(r.user_id);
          const dbLastSlot = typeof r.last_auto_slot === "string" ? r.last_auto_slot : "";
          for (const [k, ts] of firedMailSlots) {
            if (k.startsWith(`${userId}::`)) {
              const slotPart = k.slice(`${userId}::`.length);
              if (dbLastSlot !== slotPart && Date.now() - ts > 600_000) {
                if ((mailRetryCounts.get(k) || 0) < 2) {
                  firedMailSlots.delete(k);
                }
              }
            }
          }
          const globalTimes = Array.isArray(r.global_schedule_times)
            ? r.global_schedule_times.map(String)
            : ["09:30"];
          const roleTimes = Array.isArray(r.role_times)
            ? r.role_times.map(String)
            : [];
          const mode = String(r.schedule_mode || "global");
          const combinedTimes =
            mode === "per-role" && roleTimes.length > 0
              ? Array.from(new Set([...roleTimes, ...globalTimes]))
              : globalTimes;
          return {
            userId,
            scheduleTimes: combinedTimes.length > 0 ? combinedTimes : ["09:30"],
            scheduleTzOffset:
              typeof r.schedule_tz_offset === "number" ? r.schedule_tz_offset : -330,
            lastAutoSlot: dbLastSlot,
            dailyCap: Number(r.daily_cap || 15),
          };
        });
    } catch (err) {
      lastError = `jobsPool refresh error: ${err instanceof Error ? err.message : String(err)}`;
      console.error("[scheduler]", lastError);
    }
  }

  async function refreshSchedules() {
    if (ghPool) {
      try {
        const res = await ghPool.query(
          `SELECT id, user_id, schedule_times, schedule_tz_offset, last_auto_slot, updated_at
           FROM managed_repos
           WHERE enabled = TRUE`
        );
        cachedRepos = res.rows.map((r: Record<string, unknown>) => {
          const id = String(r.id);
          const userId = String(r.user_id);
          const dbLastSlot =
            typeof r.last_auto_slot === "string" ? r.last_auto_slot : "";
          // Release optimistic memory guard if DB still didn't lock the slot (retry up to 3x)
          for (const [k, ts] of firedRepoSlots) {
            if (k.startsWith(`${userId}::${id}::`)) {
              const slotPart = k.slice(`${userId}::${id}::`.length);
              if (dbLastSlot !== slotPart && Date.now() - ts > 180_000) {
                if ((slotRetryCounts.get(k) || 0) < 3) {
                  firedRepoSlots.delete(k);
                }
              }
            }
          }
          return {
            id,
            userId,
            scheduleTimes: Array.isArray(r.schedule_times)
              ? r.schedule_times.map(String)
              : ["09:00"],
            scheduleTzOffset:
              typeof r.schedule_tz_offset === "number" ? r.schedule_tz_offset : -330,
            lastAutoSlot: dbLastSlot,
            updatedAt: r.updated_at ? new Date(r.updated_at as string | Date).toISOString() : undefined,
          };
        });
        lastSyncAt = new Date().toISOString();
      } catch (err) {
        lastError = `ghPool refresh error: ${err instanceof Error ? err.message : String(err)}`;
        console.error("[scheduler]", lastError);
      }
    }

    await refreshMailSettingsOnly();

    return {
      githubReposCached: cachedRepos.length,
      mailUsersCached: cachedMailUsers.length,
    };
  }

  async function tickOnce() {
    if (ghPool && cachedRepos.length === 0 && Date.now() - lastEmptyRecoveryMs > 120_000) {
      lastEmptyRecoveryMs = Date.now();
      await refreshSchedules();
    } else if (
      jobsPool &&
      cachedMailUsers.length === 0 &&
      Date.now() - lastEmptyMailRecoveryMs > 120_000
    ) {
      lastEmptyMailRecoveryMs = Date.now();
      await refreshMailSettingsOnly();
    }

    lastTickAt = new Date().toISOString();
    let githubEnqueued = 0;
    let mailEnqueued = 0;

    for (const repo of cachedRepos) {
      const slotKey = getDueSlot(repo);
      if (!slotKey) continue;
      const memSlotKey = `${repo.userId}::${repo.id}::${slotKey}`;
      if (firedRepoSlots.has(memSlotKey)) continue;
      if ((slotRetryCounts.get(memSlotKey) || 0) >= 3) continue;
      // Stagger simultaneous user ticks smoothly (0-120s jitter) to prevent API spikes
      const delayMs = Math.floor(Math.random() * 120_000);
      try {
        const attemptNum = (slotRetryCounts.get(memSlotKey) || 0) + 1;
        await qm.enqueue({
          queue: "github-maintenance",
          name: "scheduled-repo-scan",
          jobId: `gh_${repo.userId}_${repo.id}_${slotKey.replace(/[:\s]+/g, "_")}_a${attemptNum}`,
          delayMs,
          data: {
            userId: repo.userId,
            repoId: repo.id,
            slotKey,
            autoCommit: true,
          },
        });
        if (firedRepoSlots.size > 5000) firedRepoSlots.clear();
        if (slotRetryCounts.size > 5000) slotRetryCounts.clear();
        firedRepoSlots.set(memSlotKey, Date.now());
        slotRetryCounts.set(memSlotKey, attemptNum);
        repo.lastAutoSlot = slotKey;
        githubEnqueued += 1;
        totalGithubEnqueued += 1;
      } catch (err) {
        lastError = `enqueue github error: ${err instanceof Error ? err.message : String(err)}`;
        console.error("[scheduler]", lastError);
      }
    }

    for (const u of cachedMailUsers) {
      const slotKey = getDueSlot(u);
      if (!slotKey) continue;
      const mailMemKey = `${u.userId}::${slotKey}`;
      if (firedMailSlots.has(mailMemKey)) continue;
      const attemptNum = (mailRetryCounts.get(mailMemKey) || 0) + 1;
      if (attemptNum > 2) continue;
      try {
        await qm.enqueue({
          queue: "email-outreach",
          name: "scheduled-auto-batch",
          jobId: `mail_${u.userId}_${slotKey.replace(/[:\s]+/g, "_")}_a${attemptNum}`,
          data: {
            userId: u.userId,
            slotKey,
            dailyCap: u.dailyCap,
          },
        });
        if (firedMailSlots.size > 2000) firedMailSlots.clear();
        if (mailRetryCounts.size > 2000) mailRetryCounts.clear();
        firedMailSlots.set(mailMemKey, Date.now());
        mailRetryCounts.set(mailMemKey, attemptNum);
        u.lastAutoSlot = slotKey;
        mailEnqueued += 1;
        totalMailEnqueued += 1;
      } catch (err) {
        lastError = `enqueue mail error: ${err instanceof Error ? err.message : String(err)}`;
        console.error("[scheduler]", lastError);
      }
    }

    return { githubEnqueued, mailEnqueued };
  }

  return {
    start() {
      void refreshSchedules()
        .then(() => tickOnce())
        .catch((err) => {
          lastError = `startup scheduler error: ${err instanceof Error ? err.message : String(err)}`;
          console.error("[scheduler]", lastError);
        });
      syncTimer = setInterval(() => {
        void refreshSchedules().catch((err) => {
          lastError = `syncTimer error: ${err instanceof Error ? err.message : String(err)}`;
          console.error("[scheduler]", lastError);
        });
      }, WORKER_CONFIG.scheduleSyncIntervalMs);
      tickTimer = setInterval(() => {
        void tickOnce().catch((err) => {
          lastError = `tickTimer error: ${err instanceof Error ? err.message : String(err)}`;
          console.error("[scheduler]", lastError);
        });
      }, 60_000);
    },
    refreshSchedules,
    tickOnce,
    getStatus() {
      return {
        githubReposCached: cachedRepos.length,
        mailUsersCached: cachedMailUsers.length,
        lastSyncAt,
        lastTickAt,
        lastError,
        totalGithubEnqueued,
        totalMailEnqueued,
      };
    },
    async stop() {
      if (syncTimer) clearInterval(syncTimer);
      if (tickTimer) clearInterval(tickTimer);
      await Promise.all([
        ghPool?.end().catch(() => undefined),
        jobsPool?.end().catch(() => undefined),
      ]);
    },
  };
}
