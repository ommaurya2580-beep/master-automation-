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
    connectionTimeoutMillis: 8_000,
  });
}

export interface CentralScheduler {
  start(): void;
  refreshSchedules(): Promise<{ githubReposCached: number; mailUsersCached: number }>;
  tickOnce(): Promise<{ githubEnqueued: number; mailEnqueued: number }>;
  stop(): Promise<void>;
}

/**
 * Evaluates IST due slots every 60s against Redis/memory cached schedules, syncing DBs only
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
  const firedRepoSlots = new Set<string>();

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
            userId: String(r.user_id),
            scheduleTimes: combinedTimes.length > 0 ? combinedTimes : ["09:30"],
            scheduleTzOffset:
              typeof r.schedule_tz_offset === "number" ? r.schedule_tz_offset : -330,
            lastAutoSlot: typeof r.last_auto_slot === "string" ? r.last_auto_slot : "",
            dailyCap: Number(r.daily_cap || 15),
          };
        });
    } catch {
      // Retain prior cache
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
        cachedRepos = res.rows.map((r: Record<string, unknown>) => ({
          id: String(r.id),
          userId: String(r.user_id),
          scheduleTimes: Array.isArray(r.schedule_times)
            ? r.schedule_times.map(String)
            : ["09:00"],
          scheduleTzOffset:
            typeof r.schedule_tz_offset === "number" ? r.schedule_tz_offset : -330,
          lastAutoSlot: typeof r.last_auto_slot === "string" ? r.last_auto_slot : "",
          updatedAt: r.updated_at ? new Date(r.updated_at as string | Date).toISOString() : undefined,
        }));
      } catch {
        // Retain prior cache on transient error
      }
    }

    await refreshMailSettingsOnly();

    return {
      githubReposCached: cachedRepos.length,
      mailUsersCached: cachedMailUsers.length,
    };
  }

  async function tickOnce() {
    await refreshMailSettingsOnly();
    let githubEnqueued = 0;
    let mailEnqueued = 0;

    for (const repo of cachedRepos) {
      const slotKey = getDueSlot(repo);
      if (!slotKey) continue;
      const memSlotKey = `${repo.userId}::${repo.id}::${slotKey}`;
      if (firedRepoSlots.has(memSlotKey)) continue;
      // Stagger simultaneous user ticks smoothly (0-120s jitter) to prevent API spikes
      const delayMs = Math.floor(Math.random() * 120_000);
      try {
        await qm.enqueue({
          queue: "github-maintenance",
          name: "scheduled-repo-scan",
          jobId: `gh_${repo.userId}_${repo.id}_${slotKey.replace(/[:\s]+/g, "_")}`,
          delayMs,
          data: {
            userId: repo.userId,
            repoId: repo.id,
            slotKey,
            autoCommit: true,
          },
        });
        if (firedRepoSlots.size > 5000) firedRepoSlots.clear();
        firedRepoSlots.add(memSlotKey);
        repo.lastAutoSlot = slotKey;
        repo.updatedAt = new Date().toISOString();
        githubEnqueued += 1;
      } catch {
        // Skip failed enqueue without crashing central scheduler loop
      }
    }

    for (const u of cachedMailUsers) {
      const slotKey = getDueSlot(u);
      if (!slotKey) continue;
      try {
        await qm.enqueue({
          queue: "email-outreach",
          name: "scheduled-auto-batch",
          jobId: `mail_${u.userId}_${slotKey.replace(/[:\s]+/g, "_")}`,
          data: {
            userId: u.userId,
            slotKey,
            dailyCap: u.dailyCap,
          },
        });
        u.lastAutoSlot = slotKey;
        mailEnqueued += 1;
      } catch {
        // Skip failed enqueue without crashing central scheduler loop
      }
    }

    return { githubEnqueued, mailEnqueued };
  }

  return {
    start() {
      void refreshSchedules()
        .then(() => tickOnce())
        .catch(() => undefined);
      syncTimer = setInterval(() => {
        void refreshSchedules().catch(() => undefined);
      }, WORKER_CONFIG.scheduleSyncIntervalMs);
      tickTimer = setInterval(() => {
        void tickOnce().catch(() => undefined);
      }, 60_000);
    },
    refreshSchedules,
    tickOnce,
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
