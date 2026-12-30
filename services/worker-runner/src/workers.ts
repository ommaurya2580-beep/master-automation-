import { Worker, type ConnectionOptions, type Job } from "bullmq";
import { WORKER_CONFIG } from "./config.js";
import { generateValidatedEmailDraft } from "./ai-writer-p4.js";
import type { CadenceQueueName, QueueManager } from "./queues.js";

function joinUrl(base: string, subPath: string): string {
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return new URL(subPath.replace(/^\/+/, ""), normalizedBase).toString();
}

async function callInternalService(
  baseUrl: string,
  subPath: string,
  userId: string,
  body?: Record<string, unknown>,
  method = "POST",
  timeoutMs = 90_000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(joinUrl(baseUrl, subPath), {
    method,
    headers: {
      "content-type": "application/json",
      "x-user-id": userId,
      "x-internal-secret": WORKER_CONFIG.internalSecret,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: parsed };
}

export async function processQueueJob(
  queue: CadenceQueueName,
  job: Pick<Job, "id" | "name" | "data" | "attemptsMade">
): Promise<Record<string, unknown>> {
  const data = (job.data || {}) as Record<string, unknown>;
  const userId = String(data.userId || "").trim();
  if (!userId && queue !== "ai-processing") {
    throw new Error(`Missing userId on ${queue} job ${job.id}`);
  }

  switch (queue) {
    case "github-maintenance": {
      const repoId = typeof data.repoId === "string" ? data.repoId : undefined;
      const autoCommit = Boolean(data.autoCommit ?? true);
      const slotKey = typeof data.slotKey === "string" ? data.slotKey : undefined;
      const res = await callInternalService(
        WORKER_CONFIG.githubServiceUrl,
        "/repos/scan",
        userId,
        { repoId, autoCommit, scheduledOnly: Boolean(slotKey), slotKey }
      );
      if (!res.ok) {
        throw new Error(String(res.data.error || `GitHub worker HTTP ${res.status}`));
      }
      return res.data;
    }

    case "job-discovery": {
      const res = await callInternalService(
        WORKER_CONFIG.jobsMailUrl,
        "/discover",
        userId,
        {
          careerUrl: data.careerUrl,
          atsTargets: data.atsTargets,
        }
      );
      if (!res.ok) {
        throw new Error(String(res.data.error || `Discovery worker HTTP ${res.status}`));
      }
      return res.data;
    }

    case "resume-processing": {
      const storageKey = String(data.storageKey || "");
      const fileName = String(data.fileName || "Resume.pdf");
      const resumeId = typeof data.resumeId === "string" ? data.resumeId : undefined;
      const version = Number(data.version || 1);
      const res = await callInternalService(
        WORKER_CONFIG.jobsMailUrl,
        "/resumes/complete-upload",
        userId,
        { resumeId, fileName, storageKey, version }
      );
      if (!res.ok) {
        throw new Error(String(res.data.error || `Resume worker HTTP ${res.status}`));
      }
      return res.data;
    }

    case "ai-processing": {
      if (job.name === "draft-email-p4") {
        const draft = await generateValidatedEmailDraft({
          candidateName: String(data.candidateName || "Candidate"),
          verifiedSkills: Array.isArray(data.verifiedSkills)
            ? data.verifiedSkills.map(String)
            : [],
          verifiedProjects: Array.isArray(data.verifiedProjects)
            ? (data.verifiedProjects as { name: string; summary: string }[])
            : [],
          companyName: String(data.companyName || "Company"),
          recruiterName:
            typeof data.recruiterName === "string" ? data.recruiterName : undefined,
          roleName: String(data.roleName || "Developer Intern"),
          jdSummary: String(data.jdSummary || ""),
          resumeFileName: String(data.resumeFileName || "Resume.pdf"),
          slmRouterUrl: WORKER_CONFIG.slmRouterUrl,
          internalSecret: WORKER_CONFIG.internalSecret,
        });
        if (typeof data.opportunityId === "string" && userId) {
          await callInternalService(
            WORKER_CONFIG.jobsMailUrl,
            `/opportunities/${encodeURIComponent(data.opportunityId)}`,
            userId,
            { subject: draft.subject, body: draft.body },
            "PATCH"
          );
        }
        return draft as unknown as Record<string, unknown>;
      }
      const res = await callInternalService(
        WORKER_CONFIG.slmRouterUrl,
        "/analyze-code",
        userId || "system",
        data
      );
      return res.data;
    }

    case "email-outreach": {
      // Single opportunity dispatch or rate-controlled batch dispatch
      if (typeof data.opportunityId === "string") {
        const res = await callInternalService(
          WORKER_CONFIG.jobsMailUrl,
          `/send/${encodeURIComponent(data.opportunityId)}`,
          userId,
          {}
        );
        // Never blindly retry ambiguous timeout failures (status 504) or permanent 400 validation blocks
        if (res.status === 400 || res.status === 504) {
          return { skippedOrAmbiguous: true, status: res.status, ...res.data };
        }
        if (!res.ok) {
          throw new Error(String(res.data.error || `Email dispatch HTTP ${res.status}`));
        }
        return res.data;
      }

      // Scheduled campaign: run autonomous multi-round Daily 10 Campaign Engine
      if (job.name === "scheduled-auto-batch") {
        const res = await callInternalService(
          WORKER_CONFIG.jobsMailUrl,
          "/campaign/run-daily",
          userId,
          {
            dailyTarget: Math.min(10, Math.max(1, Number(data.dailyCap || 10))),
            slotKey: typeof data.slotKey === "string" ? data.slotKey : "",
            triggerSource: "scheduled-cron",
          },
          "POST",
          180_000
        );
        if (!res.ok) {
          throw new Error(String(res.data.error || `Daily campaign HTTP ${res.status}`));
        }
        return res.data;
      }

      const res = await callInternalService(
        WORKER_CONFIG.jobsMailUrl,
        "/send-batch",
        userId,
        { dailyCap: Number(data.dailyCap || 10) },
        "POST",
        120_000
      );
      if (!res.ok) {
        throw new Error(String(res.data.error || `Batch email HTTP ${res.status}`));
      }
      return res.data;
    }

    case "copilot-tasks": {
      const res = await callInternalService(
        WORKER_CONFIG.copilotUrl,
        "/run-batch",
        userId,
        { limit: Number(data.limit || 1) }
      );
      if (!res.ok) {
        throw new Error(String(res.data.error || `Copilot worker HTTP ${res.status}`));
      }
      return res.data;
    }
  }
}

export function startConsolidatedWorkers(qm: QueueManager): {
  workers: Worker[];
  activeWorkerCount: number;
} {
  // Always wire the in-process durable executor so scheduled/enqueued jobs run with
  // zero idle Redis BZPOPMIN polling and automatic failover if Redis hits 500K/mo cap.
  qm.setDirectExecutor(
    async (queue, job) => processQueueJob(queue, job),
    {
      "github-maintenance": WORKER_CONFIG.concurrency.github,
      "job-discovery": WORKER_CONFIG.concurrency.discovery,
      "resume-processing": WORKER_CONFIG.concurrency.resume,
      "ai-processing": WORKER_CONFIG.concurrency.ai,
      "email-outreach": WORKER_CONFIG.concurrency.email,
      "copilot-tasks": WORKER_CONFIG.concurrency.copilot,
    }
  );

  if (!qm.redis || !WORKER_CONFIG.bullmqPollingWorkers) {
    return { workers: [], activeWorkerCount: 6 };
  }
  const connection = qm.redis as unknown as ConnectionOptions;

  const specs: {
    name: CadenceQueueName;
    concurrency: number;
    limiter?: { max: number; duration: number };
  }[] = [
    { name: "github-maintenance", concurrency: WORKER_CONFIG.concurrency.github },
    { name: "job-discovery", concurrency: WORKER_CONFIG.concurrency.discovery },
    { name: "resume-processing", concurrency: WORKER_CONFIG.concurrency.resume },
    { name: "ai-processing", concurrency: WORKER_CONFIG.concurrency.ai },
    {
      name: "email-outreach",
      concurrency: WORKER_CONFIG.concurrency.email,
      limiter: { max: 1, duration: 5_000 },
    },
    { name: "copilot-tasks", concurrency: WORKER_CONFIG.concurrency.copilot },
  ];

  const workers: Worker[] = [];
  for (const spec of specs) {
    const worker = new Worker(
      spec.name,
      async (job) => processQueueJob(spec.name, job),
      {
        connection,
        concurrency: spec.concurrency,
        limiter: spec.limiter,
        lockDuration: 120_000,
        drainDelay: Math.max(5, Number(process.env.WORKER_DRAIN_DELAY_SEC || 60)),
        stalledInterval: Math.max(30_000, Number(process.env.WORKER_STALLED_INTERVAL_MS || 300_000)),
      }
    );

    worker.on("error", (err) => {
      console.error(`[worker:${spec.name}] Redis worker error:`, err.message);
    });

    worker.on("failed", (job, err) => {
      if (!job) return;
      const maxAttempts = job.opts.attempts || 1;
      if (job.attemptsMade >= maxAttempts) {
        void qm.recordDlq({
          queue: spec.name,
          jobId: String(job.id || ""),
          userId: String((job.data as Record<string, unknown>)?.userId || ""),
          error: err.message,
          failedAt: new Date().toISOString(),
          payload: (job.data || {}) as Record<string, unknown>,
        });
      }
    });

    workers.push(worker);
  }

  return { workers, activeWorkerCount: workers.length };
}
