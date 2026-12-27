import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { GITHUB_CONFIG } from "./config.js";
import {
  commitOrOpenPrOnGitHub,
  fetchRepoCandidateFilesWithStatus,
  fetchRepoReadmeFile,
  fetchUserGitHubPat,
  isValidGitHubSlug,
  listUserGitHubRepos,
} from "./github-client.js";
import { createGitHubRepository } from "./pg-store.js";
import {
  type AutomationRunRecord,
  type MaintenanceMode,
  type ManagedRepoRecord,
} from "./store.js";

function sanitizeScheduleTimes(times?: unknown): string[] {
  if (!Array.isArray(times)) return ["09:00"];
  const valid = Array.from(
    new Set(
      times
        .map((t) => String(t).trim())
        .filter((t) => /^\d{2}:\d{2}$/.test(t))
    )
  ).slice(0, 12);
  return valid.length > 0 ? valid : ["09:00"];
}

function notifyWorkerSchedulerRefresh(): void {
  const workerIngest = process.env.WORKER_INGEST_URL;
  if (!workerIngest) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  void fetch(new URL("/scheduler/refresh", workerIngest).toString(), {
    method: "POST",
    headers: { "x-internal-secret": GITHUB_CONFIG.internalSecret },
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

function getDueSlotForRepo(repo: {
  scheduleTimes: string[];
  scheduleTzOffset: number;
  lastAutoSlot?: string;
  updatedAt?: string;
}): string | null {
  const times = sanitizeScheduleTimes(repo.scheduleTimes);
  const tzOffsetMin =
    typeof repo.scheduleTzOffset === "number" ? repo.scheduleTzOffset : -330;
  const nowMs = Date.now();
  const localNow = new Date(nowMs - tzOffsetMin * 60_000);
  const currentMin = localNow.getUTCHours() * 60 + localNow.getUTCMinutes();
  const repoUpdatedMs = repo.updatedAt ? Date.parse(repo.updatedAt) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");

  for (const slot of times) {
    const [hh, mm] = slot.split(":").map(Number);
    const slotMin = hh * 60 + mm;
    const elapsedAfter = (currentMin - slotMin + 1440) % 1440;
    if (elapsedAfter < 0 || elapsedAfter > 180) continue;

    const slotUtcMs = nowMs - elapsedAfter * 60_000;
    const slotLocal = new Date(slotUtcMs - tzOffsetMin * 60_000);
    const slotKey = `${slotLocal.getUTCFullYear()}-${pad(slotLocal.getUTCMonth() + 1)}-${pad(slotLocal.getUTCDate())} ${slot}`;
    if (repo.lastAutoSlot === slotKey) continue;

    // Fire if scheduled before/at this slot (allow 90s grace if user saved mid-minute)
    if (!repoUpdatedMs || slotUtcMs + 90_000 >= repoUpdatedMs) {
      return slotKey;
    }
  }
  return null;
}

function spliceReadmeAuditSection(existing: string, noteBlock: string): string {
  const startMarker = "<!-- cadence-audit:start -->";
  const endMarker = "<!-- cadence-audit:end -->";
  const block = `${startMarker}\n## Cadence Maintenance Notes\n${noteBlock}\n${endMarker}`;
  const startIdx = existing.indexOf(startMarker);
  const endIdx = existing.indexOf(endMarker);
  if (startIdx >= 0 && endIdx > startIdx) {
    return (
      existing.slice(0, startIdx) +
      block +
      existing.slice(endIdx + endMarker.length)
    );
  }
  const base = existing.trimEnd();
  return `${base ? `${base}\n\n` : ""}${block}\n`;
}

function buildLineDiff(
  oldText: string,
  newText: string
): ManagedRepoRecord["latestPatch"]["lines"] {
  const oldLines = oldText.replace(/\r\n/g, "\n").split("\n");
  const newLines = newText.replace(/\r\n/g, "\n").split("\n");
  const out: ManagedRepoRecord["latestPatch"]["lines"] = [];
  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      out.push({
        type: "context",
        lineNumberOld: i + 1,
        lineNumberNew: j + 1,
        content: oldLines[i],
      });
      i += 1;
      j += 1;
    } else if (i < oldLines.length) {
      out.push({ type: "removed", lineNumberOld: i + 1, content: oldLines[i] });
      i += 1;
    } else if (j < newLines.length) {
      out.push({ type: "added", lineNumberNew: j + 1, content: newLines[j] });
      j += 1;
    }
  }
  return out.slice(-40);
}

function sanitizeCustomPrompt(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, 600)
    : "";
}

function clampCommitCount(value: unknown, fallback = 1): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.floor(num)));
}

function sanitizeCommitBounds(
  minRaw: unknown,
  maxRaw: unknown
): { minCommitsPerRun: number; maxCommitsPerRun: number } {
  const minCommitsPerRun = clampCommitCount(minRaw, 1);
  const maxCommitsPerRun = Math.max(
    minCommitsPerRun,
    clampCommitCount(maxRaw, minCommitsPerRun)
  );
  return { minCommitsPerRun, maxCommitsPerRun };
}

function stripInternal(repo: ManagedRepoRecord) {
  const { sampleSource: _s, userId: _u, ...publicFields } = repo;
  return publicFields;
}

function stripRunInternal(run: AutomationRunRecord) {
  const { userId: _u, ...publicFields } = run;
  return publicFields;
}

function buildVaultUrl(subPath: string): string {
  const base = GITHUB_CONFIG.authVaultUrl.endsWith("/")
    ? GITHUB_CONFIG.authVaultUrl
    : `${GITHUB_CONFIG.authVaultUrl}/`;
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

function detectDbLabel(): string {
  const url = process.env.GITHUB_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) return "local-json";
  if (url.includes("neon.tech")) return "neon-postgresql";
  if (url.includes("aivencloud.com")) return "aiven-postgresql";
  return "postgresql";
}

export function buildGitHubMaintainerApp(dataFile?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const repoStore = createGitHubRepository(dataFile || GITHUB_CONFIG.dataFile);
  const inFlightSlotKeys = new Set<string>();
  const slotAttemptTracker = new Map<string, number>();

  const schedulerState = {
    active: true,
    intervalMinutes: 60,
    lastTickAt: new Date().toISOString(),
    totalScheduledRuns: 0,
  };

  const getUserId = (headers: Record<string, string | string[] | undefined>) => {
    const hdr = headers["x-user-id"];
    return typeof hdr === "string" && hdr.trim() ? hdr.trim() : "usr_01_om_maurya";
  };

  app.addHook("preHandler", async (req, reply) => {
    const fwd = req.headers["x-user-id"];
    if (typeof fwd === "string" && fwd.trim()) {
      if (req.headers["x-internal-secret"] !== GITHUB_CONFIG.internalSecret) {
        return reply.code(401).send({ error: "Untrusted forwarded user header" });
      }
    }
  });

  app.get("/", async () => ({
    service: "github-maintainer",
    status: "healthy",
    database: detectDbLabel(),
    endpoints: ["/health", "/repos", "/remote-repos", "/repos/scan", "/oauth/url"],
  }));

  app.get("/health", async () => ({
    service: "github-maintainer",
    status: "healthy",
    port: GITHUB_CONFIG.port,
    database: detectDbLabel(),
    scheduler: schedulerState,
  }));

  // GitHub OAuth Connect URL for Multi-User SaaS
  app.get<{ Querystring: { redirectUri?: string; frontendOrigin?: string } }>(
    "/oauth/url",
    async (req, reply) => {
      const clientId = process.env.GITHUB_CLIENT_ID || "";
      if (!clientId) {
        return reply.code(400).send({
          error: "GITHUB_CLIENT_ID not configured on server. You can still paste a GitHub PAT in Vault.",
        });
      }
      const userId = getUserId(req.headers);
      const corsList = (process.env.CORS_ORIGIN || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const rawOrigin = (req.query.frontendOrigin || "").trim();
      const safeFrontendOrigin =
        rawOrigin &&
        (corsList.includes(rawOrigin) ||
          rawOrigin.startsWith("http://localhost:") ||
          rawOrigin.startsWith("http://127.0.0.1:") ||
          rawOrigin.endsWith(".pages.dev") ||
          rawOrigin.endsWith(".vercel.app"))
          ? rawOrigin
          : corsList[0] || "";
      const state = signOAuthState(
        {
          userId,
          nonce: crypto.randomBytes(8).toString("hex"),
          redirectUri: req.query.redirectUri || "",
          frontendOrigin: safeFrontendOrigin,
          exp: Date.now() + 15 * 60_000,
        },
        GITHUB_CONFIG.internalSecret
      );

      const callbackUrl = req.query.redirectUri || "";
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("scope", "repo read:user");
      url.searchParams.set("state", state);
      if (callbackUrl) url.searchParams.set("redirect_uri", callbackUrl);

      return { url: url.toString(), state };
    }
  );

  // GitHub OAuth Callback
  app.get<{ Querystring: { code?: string; state?: string } }>(
    "/oauth/callback",
    async (req, reply) => {
      const { code, state } = req.query;
      const clientId = process.env.GITHUB_CLIENT_ID || "";
      const clientSecret = process.env.GITHUB_CLIENT_SECRET || "";
      if (!code || !state || !clientId || !clientSecret) {
        return reply.code(400).send({ error: "Missing OAuth code/state/client" });
      }

      const parsedState = verifyOAuthState<{ userId?: string; frontendOrigin?: string }>(
        state,
        GITHUB_CONFIG.internalSecret
      );
      if (!parsedState?.userId) {
        return reply.code(400).send({ error: "Invalid or expired OAuth state" });
      }
      const userId = parsedState.userId;

      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
        }),
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        return reply.code(400).send({ error: "Failed to exchange GitHub OAuth code" });
      }

      const userRes = await fetch("https://api.github.com/user", {
        headers: {
          authorization: `Bearer ${tokenData.access_token}`,
          "user-agent": "cadence-github-maintainer",
        },
      });
      const ghUser = (await userRes.json()) as { login?: string };

      await fetch(buildVaultUrl("/vault/internal/upsert-oauth"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": GITHUB_CONFIG.internalSecret,
        },
        body: JSON.stringify({
          userId,
          id: "cred-gh",
          provider: "GitHub OAuth / PAT",
          label: ghUser.login ? `github.com/${ghUser.login}` : "GitHub Connected",
          secret: tokenData.access_token,
          scopes: ["repo", "read:user"],
        }),
      });

      const targetOriginJs = parsedState.frontendOrigin
        ? JSON.stringify(parsedState.frontendOrigin)
        : "window.location.origin";
      return reply
        .type("text/html")
        .send(
          `<html><body style="font-family:sans-serif;padding:24px;"><h3>GitHub Connected (${escapeHtml(ghUser.login || "OK")})</h3><p>You can close this window and return to Cadence.</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth',provider:'github'},${targetOriginJs});window.close();}</script></body></html>`
        );
    }
  );

  // List authenticated user's actual GitHub repositories
  app.get("/remote-repos", async (req, reply) => {
    const userId = getUserId(req.headers);
    const pat = await fetchUserGitHubPat(userId);
    if (!pat) {
      return reply.code(400).send({
        error: "Connect GitHub in Gateway & Vault before importing repositories.",
      });
    }
    const result = await listUserGitHubRepos(pat);
    if (!result.ok) {
      return reply.code(502).send({ error: result.error || "GitHub API error" });
    }
    return { remoteRepos: result.repos };
  });

  app.get("/repos", async (req) => {
    const userId = getUserId(req.headers);
    const list = await repoStore.listForUser(userId);
    return {
      repos: list.map(stripInternal),
      scheduler: schedulerState,
    };
  });

  app.post<{
    Body: {
      fullName?: string;
      category?: "leetcode" | "javascript" | "react" | "fullstack";
      branch?: string;
      commitPolicy?: "pr-review" | "direct-commit";
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      minCommitsPerRun?: number;
      maxCommitsPerRun?: number;
      scheduleCron?: string;
      scheduleTimes?: string[];
      scheduleTzOffset?: number;
    };
  }>("/repos", async (req, reply) => {
    const userId = getUserId(req.headers);
    const fullName = (req.body?.fullName || "").trim();
    if (!isValidGitHubSlug(fullName)) {
      return reply
        .code(400)
        .send({ error: "fullName must be a valid owner/repo slug" });
    }
    const existing = (await repoStore.listForUser(userId)).find(
      (r) => r.fullName.toLowerCase() === fullName.toLowerCase()
    );
    if (existing) {
      return reply.code(409).send({ error: "Repository already added" });
    }
    const category = req.body?.category || "fullstack";
    const scheduleTimes = sanitizeScheduleTimes(req.body?.scheduleTimes);
    const bounds = sanitizeCommitBounds(
      req.body?.minCommitsPerRun,
      req.body?.maxCommitsPerRun
    );
    const repo: ManagedRepoRecord = {
      id: `repo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId,
      fullName,
      category,
      branch: req.body?.branch || "main",
      enabled: true,
      commitPolicy: req.body?.commitPolicy || "pr-review",
      maintenanceMode: req.body?.maintenanceMode || "replace-fix",
      customPrompt: sanitizeCustomPrompt(req.body?.customPrompt),
      minCommitsPerRun: bounds.minCommitsPerRun,
      maxCommitsPerRun: bounds.maxCommitsPerRun,
      scheduleCron: req.body?.scheduleCron || "0 9 * * *",
      scheduleTimes,
      scheduleTzOffset:
        typeof req.body?.scheduleTzOffset === "number"
          ? req.body.scheduleTzOffset
          : -330,
      lastCommitAt: "Pending first scan",
      lastCommitSha: "-------",
      openIssuesDetected: 1,
      commitsThisWeek: 0,
      rules: [
        `Daily ${category} AST & quality checks`,
        "Verify docs and error boundaries",
      ],
      sampleSource: `export function checkHealth(val: any) {\n  var status = val == true;\n  return status;\n}`,
      latestPatch: {
        filePath: "src/index.ts",
        summary: "Pending initial SLM maintenance scan",
        reason: "Click Run Daily Scan Now to inspect repository files.",
        slmModel: "qwen2.5-coder:7b",
        status: "pending-review",
        lines: [
          { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "// Ready for scan" },
        ],
      },
    };
    await repoStore.addRepo(repo);
    notifyWorkerSchedulerRefresh();
    return reply.code(201).send({ repo: stripInternal(repo) });
  });

  app.patch<{
    Params: { id: string };
    Body: {
      enabled?: boolean;
      commitPolicy?: "pr-review" | "direct-commit";
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      minCommitsPerRun?: number;
      maxCommitsPerRun?: number;
      scheduleCron?: string;
      scheduleTimes?: string[];
      scheduleTzOffset?: number;
    };
  }>("/repos/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const existing = await repoStore.findById(userId, req.params.id);
    if (!existing) return reply.code(404).send({ error: "Repo not found" });
    const hasBounds =
      req.body?.minCommitsPerRun !== undefined ||
      req.body?.maxCommitsPerRun !== undefined;
    const bounds = hasBounds
      ? sanitizeCommitBounds(
          req.body?.minCommitsPerRun ?? existing.minCommitsPerRun,
          req.body?.maxCommitsPerRun ?? existing.maxCommitsPerRun
        )
      : undefined;
    const updated = await repoStore.updateRepo(userId, req.params.id, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(req.body?.commitPolicy ? { commitPolicy: req.body.commitPolicy } : {}),
      ...(req.body?.maintenanceMode
        ? { maintenanceMode: req.body.maintenanceMode }
        : {}),
      ...(typeof req.body?.customPrompt === "string"
        ? { customPrompt: sanitizeCustomPrompt(req.body.customPrompt) }
        : {}),
      ...(bounds ?? {}),
      ...(req.body?.scheduleCron ? { scheduleCron: req.body.scheduleCron } : {}),
      ...(Array.isArray(req.body?.scheduleTimes)
        ? {
            scheduleTimes: sanitizeScheduleTimes(req.body.scheduleTimes),
            lastAutoSlot: "",
          }
        : {}),
      ...(typeof req.body?.scheduleTzOffset === "number"
        ? { scheduleTzOffset: req.body.scheduleTzOffset }
        : {}),
    });
    if (!updated) return reply.code(404).send({ error: "Repo not found" });
    notifyWorkerSchedulerRefresh();
    return { repo: stripInternal(updated) };
  });

  app.delete<{ Params: { id: string } }>("/repos/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const removed = await repoStore.deleteRepo(userId, req.params.id);
    if (!removed) return reply.code(404).send({ error: "Repo not found" });
    return { ok: true, id: req.params.id };
  });

  app.post("/repos/enable-all", async (req) => {
    const userId = getUserId(req.headers);
    const repos = await repoStore.enableAllForUser(userId);
    notifyWorkerSchedulerRefresh();
    return { repos: repos.map(stripInternal) };
  });

  app.post<{
    Body: {
      enabled?: boolean;
      commitPolicy?: "pr-review" | "direct-commit";
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      minCommitsPerRun?: number;
      maxCommitsPerRun?: number;
      scheduleTimes?: string[];
      scheduleTzOffset?: number;
    };
  }>("/repos/bulk-update", async (req) => {
    const userId = getUserId(req.headers);
    const hasBounds =
      req.body?.minCommitsPerRun !== undefined ||
      req.body?.maxCommitsPerRun !== undefined;
    const bounds = hasBounds
      ? sanitizeCommitBounds(
          req.body?.minCommitsPerRun,
          req.body?.maxCommitsPerRun
        )
      : undefined;
    const repos = await repoStore.bulkUpdateForUser(userId, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(req.body?.commitPolicy ? { commitPolicy: req.body.commitPolicy } : {}),
      ...(req.body?.maintenanceMode
        ? { maintenanceMode: req.body.maintenanceMode }
        : {}),
      ...(typeof req.body?.customPrompt === "string"
        ? { customPrompt: sanitizeCustomPrompt(req.body.customPrompt) }
        : {}),
      ...(bounds ?? {}),
      ...(Array.isArray(req.body?.scheduleTimes)
        ? {
            scheduleTimes: sanitizeScheduleTimes(req.body.scheduleTimes),
            lastAutoSlot: "",
          }
        : {}),
      ...(typeof req.body?.scheduleTzOffset === "number"
        ? { scheduleTzOffset: req.body.scheduleTzOffset }
        : {}),
    });
    notifyWorkerSchedulerRefresh();
    return { repos: repos.map(stripInternal) };
  });

  app.get("/repos/runs", async (req) => {
    const userId = getUserId(req.headers);
    const runs = await repoStore.listRunsForUser(userId, 30);
    return { runs: runs.map(stripRunInternal) };
  });

  const executeRepoPipeline = async (opts: {
    userId: string;
    repo: ManagedRepoRecord;
    pat: string | null;
    model?: string;
    autoCommit: boolean;
    triggerSource: AutomationRunRecord["triggerSource"];
    dueSlot: string | null;
  }): Promise<{
    updated: ManagedRepoRecord | null;
    pushedCount: number;
    hadError: boolean;
  }> => {
    const { userId, repo, pat, model, autoCommit, triggerSource, dueSlot } = opts;
    const { minCommitsPerRun, maxCommitsPerRun } = sanitizeCommitBounds(
      repo.minCommitsPerRun,
      repo.maxCommitsPerRun
    );
    const targetCount = autoCommit
      ? minCommitsPerRun === maxCommitsPerRun
        ? minCommitsPerRun
        : minCommitsPerRun +
          Math.floor(Math.random() * (maxCommitsPerRun - minCommitsPerRun + 1))
      : 1;

    const mode = repo.maintenanceMode || "replace-fix";
    const candidateLimit =
      autoCommit && mode !== "readme-only" ? Math.max(targetCount + 3, 5) : targetCount;

    const remoteRes = pat
      ? await fetchRepoCandidateFilesWithStatus(
          pat,
          repo.fullName,
          repo.branch,
          repo.category,
          candidateLimit,
          repo.latestPatch.filePath
        )
      : { files: [] };

    if (pat && remoteRes.authError && remoteRes.files.length === 0) {
      await repoStore.insertRun({
        id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        repoId: repo.id,
        repoFullName: repo.fullName,
        triggerSource,
        scheduledSlot: dueSlot || "",
        maintenanceMode: mode,
        filePath: repo.latestPatch.filePath,
        commitPolicy: repo.commitPolicy,
        status: "error",
        commitSha: "",
        prUrl: "",
        summary: "GitHub API authentication failed",
        errorMessage: remoteRes.authError,
      });
      return { updated: null, pushedCount: 0, hadError: true };
    }

    const candidates =
      remoteRes.files.length > 0
        ? remoteRes.files
        : [
            {
              filePath: repo.latestPatch.filePath,
              content: repo.sampleSource,
              sha: undefined as string | undefined,
            },
          ];

    const slmBase = GITHUB_CONFIG.slmRouterUrl.endsWith("/")
      ? GITHUB_CONFIG.slmRouterUrl
      : `${GITHUB_CONFIG.slmRouterUrl}/`;

    let lastUpdated: ManagedRepoRecord | null = null;
    let pushedCount = 0;
    let hadError = false;
    let deferredIdenticalSkip: { filePath: string; summary: string } | null = null;
    const readmeNotes: string[] = [];
    let lastSummary = repo.latestPatch.summary;
    let lastReason = repo.latestPatch.reason;
    let lastSlmModel = model || "ast-local-fallback";

    for (const candidate of candidates) {
      if (autoCommit && mode !== "readme-only" && pushedCount >= targetCount) {
        break;
      }
      const filePath = candidate.filePath;
      const content = candidate.content;
      const remoteSha = candidate.sha;
      let analysis: {
        summary: string;
        reason: string;
        patchedContent: string;
        slmModel: string;
        engineUsed?: string;
        lines: ManagedRepoRecord["latestPatch"]["lines"];
      };

      try {
        const slmRes = await fetch(new URL("analyze-code", slmBase).toString(), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-internal-secret": GITHUB_CONFIG.internalSecret,
          },
          body: JSON.stringify({
            category: repo.category,
            filePath,
            content,
            model,
            maintenanceMode: mode,
            customPrompt: repo.customPrompt || "",
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (slmRes.ok) {
          analysis = (await slmRes.json()) as typeof analysis;
        } else {
          throw new Error(`SLM router HTTP ${slmRes.status}`);
        }
      } catch (err) {
        hadError = true;
        analysis = {
          summary: repo.latestPatch.summary,
          reason: err instanceof Error ? err.message : repo.latestPatch.reason,
          patchedContent: content,
          slmModel: model || "ast-local-fallback",
          lines: repo.latestPatch.lines,
        };
      }

      lastSummary = analysis.summary;
      lastReason = analysis.reason;
      lastSlmModel =
        analysis.engineUsed === "ast-rule-engine"
          ? "static-ast-engine (no LLM key)"
          : analysis.slmModel;

      if (mode === "readme-only") {
        readmeNotes.push(analysis.patchedContent);
        if (readmeNotes.length >= targetCount) break;
        continue;
      }

      let nextStatus: ManagedRepoRecord["latestPatch"]["status"] = "pending-review";
      let nextCommitAt = "Scanned just now";
      let nextSha = repo.lastCommitSha;
      let nextPrUrl = repo.latestPatch.prUrl;

      if (autoCommit) {
        if (!pat) {
          await repoStore.insertRun({
            id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            userId,
            repoId: repo.id,
            repoFullName: repo.fullName,
            triggerSource,
            scheduledSlot: dueSlot || "",
            maintenanceMode: mode,
            filePath,
            commitPolicy: repo.commitPolicy,
            status: "skipped",
            commitSha: "",
            prUrl: "",
            summary: analysis.summary,
            errorMessage: "GitHub OAuth / PAT not connected in Vault",
          });
        } else if (!analysis.patchedContent || analysis.patchedContent === content) {
          // Record only if none of the candidate files yield a non-identical patch
          deferredIdenticalSkip = { filePath, summary: analysis.summary };
          continue;
        } else {
          const ghRes = await commitOrOpenPrOnGitHub({
            pat,
            fullName: repo.fullName,
            branch: repo.branch,
            filePath,
            fileSha: remoteSha,
            updatedContent: analysis.patchedContent,
            commitMessage: `chore(${repo.category}): ${analysis.summary}`,
            prTitle: `[Cadence] ${analysis.summary}`,
            prBody: `Automated maintenance via Cadence.\n\n${analysis.reason}`,
            policy: repo.commitPolicy,
          });
          if (ghRes.ok) {
            pushedCount += 1;
            nextStatus = repo.commitPolicy === "pr-review" ? "pr-opened" : "pushed";
            nextCommitAt = "Just now";
            nextSha = ghRes.sha;
            nextPrUrl = ghRes.prUrl;
            await repoStore.insertRun({
              id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              userId,
              repoId: repo.id,
              repoFullName: repo.fullName,
              triggerSource,
              scheduledSlot: dueSlot || "",
              maintenanceMode: mode,
              filePath,
              commitPolicy: repo.commitPolicy,
              status: nextStatus,
              commitSha: ghRes.sha || "",
              prUrl: ghRes.prUrl || "",
              summary: analysis.summary,
              errorMessage: "",
            });
          } else {
            hadError = true;
            await repoStore.insertRun({
              id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              userId,
              repoId: repo.id,
              repoFullName: repo.fullName,
              triggerSource,
              scheduledSlot: dueSlot || "",
              maintenanceMode: mode,
              filePath,
              commitPolicy: repo.commitPolicy,
              status: "error",
              commitSha: "",
              prUrl: "",
              summary: analysis.summary,
              errorMessage: ghRes.error || "GitHub commit/PR failed",
            });
          }
        }
      }

      lastUpdated = await repoStore.updateRepo(userId, repo.id, {
        lastCommitAt: nextCommitAt,
        lastCommitSha: nextSha,
        commitsThisWeek: repo.commitsThisWeek + pushedCount,
        ...(autoCommit && pushedCount > 0 && dueSlot
          ? { lastAutoSlot: dueSlot }
          : {}),
        latestPatch: {
          filePath,
          summary: analysis.summary,
          reason: analysis.reason,
          slmModel: lastSlmModel,
          status: nextStatus,
          patchedContent: analysis.patchedContent,
          remoteSha,
          prUrl: nextPrUrl,
          lines: analysis.lines,
        },
      });
    }

    if (autoCommit && mode !== "readme-only" && pushedCount === 0 && deferredIdenticalSkip) {
      await repoStore.insertRun({
        id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        repoId: repo.id,
        repoFullName: repo.fullName,
        triggerSource,
        scheduledSlot: dueSlot || "",
        maintenanceMode: mode,
        filePath: deferredIdenticalSkip.filePath,
        commitPolicy: repo.commitPolicy,
        status: "skipped",
        commitSha: "",
        prUrl: "",
        summary: deferredIdenticalSkip.summary,
        errorMessage: "Analyzer produced identical content across scanned files (no changes to commit)",
      });
    }

    if (mode === "readme-only") {
      const readmeInfo = pat
        ? await fetchRepoReadmeFile(pat, repo.fullName, repo.branch)
        : { filePath: "README.md", content: `# ${repo.fullName}\n` };
      const combinedNotes = readmeNotes.join("\n\n");
      const nextReadme = spliceReadmeAuditSection(readmeInfo.content, combinedNotes);
      const readmeLines = buildLineDiff(readmeInfo.content, nextReadme);
      let nextStatus: ManagedRepoRecord["latestPatch"]["status"] = "pending-review";
      let nextCommitAt = "Scanned just now";
      let nextSha = repo.lastCommitSha;
      let nextPrUrl = repo.latestPatch.prUrl;

      if (autoCommit) {
        if (!pat) {
          await repoStore.insertRun({
            id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            userId,
            repoId: repo.id,
            repoFullName: repo.fullName,
            triggerSource,
            scheduledSlot: dueSlot || "",
            maintenanceMode: mode,
            filePath: readmeInfo.filePath,
            commitPolicy: repo.commitPolicy,
            status: "skipped",
            commitSha: "",
            prUrl: "",
            summary: `README.md: ${lastSummary}`,
            errorMessage: "GitHub OAuth / PAT not connected in Vault",
          });
        } else if (nextReadme !== readmeInfo.content) {
          const ghRes = await commitOrOpenPrOnGitHub({
            pat,
            fullName: repo.fullName,
            branch: repo.branch,
            filePath: readmeInfo.filePath,
            fileSha: readmeInfo.sha,
            updatedContent: nextReadme,
            commitMessage: `docs(readme): ${lastSummary}`,
            prTitle: `[Cadence] README.md maintenance notes (${candidates.length} file(s))`,
            prBody: `Daily automated maintenance via Cadence.\n\n${lastReason}`,
            policy: repo.commitPolicy,
          });
          if (ghRes.ok) {
            pushedCount += 1;
            nextStatus = repo.commitPolicy === "pr-review" ? "pr-opened" : "pushed";
            nextCommitAt = "Just now";
            nextSha = ghRes.sha;
            nextPrUrl = ghRes.prUrl;
            await repoStore.insertRun({
              id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              userId,
              repoId: repo.id,
              repoFullName: repo.fullName,
              triggerSource,
              scheduledSlot: dueSlot || "",
              maintenanceMode: mode,
              filePath: readmeInfo.filePath,
              commitPolicy: repo.commitPolicy,
              status: nextStatus,
              commitSha: ghRes.sha || "",
              prUrl: ghRes.prUrl || "",
              summary: `README.md: ${lastSummary}`,
              errorMessage: "",
            });
          } else {
            hadError = true;
            await repoStore.insertRun({
              id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              userId,
              repoId: repo.id,
              repoFullName: repo.fullName,
              triggerSource,
              scheduledSlot: dueSlot || "",
              maintenanceMode: mode,
              filePath: readmeInfo.filePath,
              commitPolicy: repo.commitPolicy,
              status: "error",
              commitSha: "",
              prUrl: "",
              summary: `README.md: ${lastSummary}`,
              errorMessage: ghRes.error || "GitHub commit/PR failed",
            });
          }
        }
      }

      lastUpdated = await repoStore.updateRepo(userId, repo.id, {
        lastCommitAt: nextCommitAt,
        lastCommitSha: nextSha,
        commitsThisWeek: repo.commitsThisWeek + pushedCount,
        ...(autoCommit && pushedCount > 0 && dueSlot
          ? { lastAutoSlot: dueSlot }
          : {}),
        latestPatch: {
          filePath: readmeInfo.filePath,
          summary: `README.md: ${lastSummary}`,
          reason: lastReason,
          slmModel: lastSlmModel,
          status: nextStatus,
          patchedContent: nextReadme,
          remoteSha: readmeInfo.sha,
          prUrl: nextPrUrl,
          lines: readmeLines,
        },
      });
    }

    return { updated: lastUpdated, pushedCount, hadError };
  };

  async function runWithSafeSlotLock(opts: {
    userId: string;
    repo: ManagedRepoRecord;
    pat: string | null;
    model?: string;
    autoCommit: boolean;
    triggerSource: AutomationRunRecord["triggerSource"];
    effectiveSlot: string | null;
  }) {
    const { userId, repo, pat, model, autoCommit, triggerSource, effectiveSlot } = opts;
    if (!autoCommit || !effectiveSlot) {
      return executeRepoPipeline({
        userId,
        repo,
        pat,
        model,
        autoCommit,
        triggerSource,
        dueSlot: effectiveSlot,
      });
    }

    if (repo.lastAutoSlot === effectiveSlot) {
      return { updated: null, pushedCount: 0, hadError: false, alreadyClaimed: true };
    }

    const lockKey = `${userId}::${repo.id}::${effectiveSlot}`;
    if (inFlightSlotKeys.has(lockKey)) {
      return { updated: null, pushedCount: 0, hadError: false, alreadyClaimed: true };
    }
    const attempts = (slotAttemptTracker.get(lockKey) || 0) + 1;
    if (attempts > 3) {
      await repoStore.claimAutoSlot(userId, repo.id, effectiveSlot);
      return { updated: null, pushedCount: 0, hadError: false, alreadyClaimed: true };
    }

    inFlightSlotKeys.add(lockKey);
    if (slotAttemptTracker.size > 4000) slotAttemptTracker.clear();
    slotAttemptTracker.set(lockKey, attempts);

    try {
      const out = await executeRepoPipeline({
        userId,
        repo,
        pat,
        model,
        autoCommit: true,
        triggerSource,
        dueSlot: effectiveSlot,
      });
      // Claim DB slot permanently only when commit succeeded, credentials are missing, or max 3 attempts reached
      if (out.pushedCount > 0 || !pat || attempts >= 3) {
        await repoStore.claimAutoSlot(userId, repo.id, effectiveSlot);
      }
      return { ...out, alreadyClaimed: false };
    } finally {
      inFlightSlotKeys.delete(lockKey);
    }
  }

  app.post("/repos/cron-tick", async (req, reply) => {
    if (req.headers["x-internal-secret"] !== GITHUB_CONFIG.internalSecret) {
      return reply.code(401).send({ error: "Untrusted cron tick call" });
    }
    // Lightweight column scan avoids transferring large sample_source/latest_patch JSONB on idle ticks
    const enabledSchedules = await repoStore.listEnabledSchedules();
    const dueEntries = enabledSchedules
      .map((meta) => ({ meta, dueSlot: getDueSlotForRepo(meta) }))
      .filter(
        (item): item is { meta: (typeof enabledSchedules)[number]; dueSlot: string } =>
          Boolean(item.dueSlot)
      );

    schedulerState.lastTickAt = new Date().toISOString();
    if (dueEntries.length === 0) {
      return {
        ok: true,
        checkedRepos: enabledSchedules.length,
        dueCount: 0,
        commitsTriggered: 0,
      };
    }

    const patCache = new Map<string, string | null>();
    let totalCommitsTriggered = 0;

    for (const { meta, dueSlot } of dueEntries) {
      const repo = await repoStore.findById(meta.userId, meta.id);
      if (!repo) continue;
      if (!patCache.has(repo.userId)) {
        patCache.set(repo.userId, await fetchUserGitHubPat(repo.userId));
      }
      const pat = patCache.get(repo.userId) ?? null;
      const out = await runWithSafeSlotLock({
        userId: repo.userId,
        repo,
        pat,
        autoCommit: true,
        triggerSource: "scheduled-cron",
        effectiveSlot: dueSlot,
      });
      totalCommitsTriggered += out.pushedCount;
    }

    schedulerState.totalScheduledRuns += 1;
    return {
      ok: true,
      checkedRepos: enabledSchedules.length,
      dueCount: dueEntries.length,
      commitsTriggered: totalCommitsTriggered,
    };
  });

  app.post<{
    Body: {
      async?: boolean;
      repoId?: string;
      model?: string;
      autoCommit?: boolean;
      scheduledOnly?: boolean;
      slotKey?: string;
    };
  }>(
    "/repos/scan",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const { repoId, model, autoCommit, scheduledOnly, slotKey } = req.body || {};
      const workerIngest = process.env.WORKER_INGEST_URL;
      if (req.body?.async && workerIngest) {
        const enq = await fetch(new URL("/enqueue", workerIngest).toString(), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-internal-secret": GITHUB_CONFIG.internalSecret,
          },
          body: JSON.stringify({
            queue: "github-maintenance",
            name: "manual-repo-scan",
            data: { userId, repoId, model, autoCommit, scheduledOnly, slotKey },
          }),
        });
        if (enq.ok) {
          const queued = await enq.json();
          return reply.code(202).send({ queued: true, ...queued });
        }
      }
      const pat = await fetchUserGitHubPat(userId);
      const repos = await repoStore.listForUser(userId);
      const targets = repoId
        ? repos.filter((r) => r.id === repoId)
        : repos.filter(
            (r) =>
              r.enabled &&
              (!scheduledOnly || Boolean(slotKey?.trim()) || Boolean(getDueSlotForRepo(r)))
          );

      const results = [];
      let totalCommitsTriggered = 0;
      for (const repo of targets) {
        const effectiveSlot =
          (typeof slotKey === "string" && slotKey.trim()) ||
          getDueSlotForRepo(repo);
        if (autoCommit && !effectiveSlot) continue;
        const out = await runWithSafeSlotLock({
          userId,
          repo,
          pat,
          model,
          autoCommit: Boolean(autoCommit),
          triggerSource: scheduledOnly
            ? "scheduled-cron"
            : autoCommit
              ? "browser-scheduler"
              : "manual-scan",
          effectiveSlot,
        });
        totalCommitsTriggered += out.pushedCount;
        if (out.updated) results.push(stripInternal(out.updated));
      }

      schedulerState.lastTickAt = new Date().toISOString();
      schedulerState.totalScheduledRuns += 1;

      const allRepos = await repoStore.listForUser(userId);
      return {
        scannedCount: results.length,
        commitsTriggered: totalCommitsTriggered,
        usedGitHubApi: Boolean(pat),
        repos: allRepos.map(stripInternal),
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/repos/:id/approve",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const repo = await repoStore.findById(userId, req.params.id);
      if (!repo) return reply.code(404).send({ error: "Repo not found" });

      const pat = await fetchUserGitHubPat(userId);
      let pushMode: "github-live" | "dry-run" = "dry-run";
      let sha = Math.random().toString(16).slice(2, 9);
      let prUrl: string | undefined;
      let githubNote: string | undefined;

      if (pat && repo.latestPatch.patchedContent) {
        const ghResult = await commitOrOpenPrOnGitHub({
          pat,
          fullName: repo.fullName,
          branch: repo.branch,
          filePath: repo.latestPatch.filePath,
          fileSha: repo.latestPatch.remoteSha,
          updatedContent: repo.latestPatch.patchedContent,
          commitMessage: `chore(${repo.category}): ${repo.latestPatch.summary}`,
          prTitle: `[Cadence] ${repo.latestPatch.summary}`,
          prBody: `Automated maintenance patch via Cadence (${repo.latestPatch.slmModel}).\n\n${repo.latestPatch.reason}`,
          policy: repo.commitPolicy,
        });
        if (ghResult.ok) {
          pushMode = "github-live";
          sha = ghResult.sha;
          prUrl = ghResult.prUrl;
        } else {
          return reply.code(502).send({
            error: ghResult.error || "GitHub push/PR failed",
            mode: "github-error",
          });
        }
      }

      const nextStatus =
        repo.commitPolicy === "pr-review" ? "pr-opened" : "pushed";

      const updated = await repoStore.updateRepo(userId, repo.id, {
        lastCommitAt: "Just now",
        lastCommitSha: sha,
        commitsThisWeek: repo.commitsThisWeek + 1,
        openIssuesDetected: Math.max(0, repo.openIssuesDetected - 1),
        latestPatch: {
          ...repo.latestPatch,
          status: nextStatus,
          prUrl,
        },
      });

      await repoStore.insertRun({
        id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        repoId: repo.id,
        repoFullName: repo.fullName,
        triggerSource: "manual-approve",
        scheduledSlot: "",
        maintenanceMode: repo.maintenanceMode || "replace-fix",
        filePath: repo.latestPatch.filePath,
        commitPolicy: repo.commitPolicy,
        status: nextStatus,
        commitSha: sha,
        prUrl: prUrl || "",
        summary: repo.latestPatch.summary,
        errorMessage: "",
      });

      return {
        mode: pushMode,
        githubNote,
        repo: updated ? stripInternal(updated) : null,
      };
    }
  );

  return app;
}

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildGitHubMaintainerApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
