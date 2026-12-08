import Fastify, { type FastifyInstance } from "fastify";
import { GITHUB_CONFIG } from "./config.js";
import {
  commitOrOpenPrOnGitHub,
  fetchRepoCandidateFile,
  fetchUserGitHubPat,
} from "./github-client.js";
import { type ManagedRepoRecord, RepoStore } from "./store.js";

function stripInternal(repo: ManagedRepoRecord) {
  const { sampleSource: _s, userId: _u, ...publicFields } = repo;
  return publicFields;
}

export function buildGitHubMaintainerApp(dataFile?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const store = new RepoStore(dataFile || GITHUB_CONFIG.dataFile);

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

  app.get("/", async () => ({
    service: "github-maintainer",
    status: "healthy",
    endpoints: ["/health", "/repos", "/repos/scan", "/repos/enable-all"],
  }));

  app.get("/health", async () => ({
    service: "github-maintainer",
    status: "healthy",
    port: GITHUB_CONFIG.port,
    scheduler: schedulerState,
  }));

  app.get("/repos", async (req) => {
    const userId = getUserId(req.headers);
    return {
      repos: store.listForUser(userId).map(stripInternal),
      scheduler: schedulerState,
    };
  });

  app.post<{
    Body: {
      fullName?: string;
      category?: "leetcode" | "javascript" | "react" | "fullstack";
      branch?: string;
      commitPolicy?: "pr-review" | "direct-commit";
      scheduleCron?: string;
    };
  }>("/repos", async (req, reply) => {
    const userId = getUserId(req.headers);
    const fullName = (req.body?.fullName || "").trim();
    if (!fullName.includes("/")) {
      return reply
        .code(400)
        .send({ error: "fullName must be in owner/repo format" });
    }
    const category = req.body?.category || "fullstack";
    const repo: ManagedRepoRecord = {
      id: `repo-${Date.now()}`,
      userId,
      fullName,
      category,
      branch: req.body?.branch || "main",
      enabled: true,
      commitPolicy: req.body?.commitPolicy || "pr-review",
      scheduleCron: req.body?.scheduleCron || "0 9 * * *",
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
    store.addRepo(repo);
    return reply.code(201).send({ repo: stripInternal(repo) });
  });

  app.patch<{
    Params: { id: string };
    Body: {
      enabled?: boolean;
      commitPolicy?: "pr-review" | "direct-commit";
      scheduleCron?: string;
    };
  }>("/repos/:id", async (req, reply) => {
    const userId = getUserId(req.headers);
    const updated = store.updateRepo(userId, req.params.id, {
      ...(typeof req.body?.enabled === "boolean"
        ? { enabled: req.body.enabled }
        : {}),
      ...(req.body?.commitPolicy ? { commitPolicy: req.body.commitPolicy } : {}),
      ...(req.body?.scheduleCron ? { scheduleCron: req.body.scheduleCron } : {}),
    });
    if (!updated) return reply.code(404).send({ error: "Repo not found" });
    return { repo: stripInternal(updated) };
  });

  app.post("/repos/enable-all", async (req) => {
    const userId = getUserId(req.headers);
    const repos = store.enableAllForUser(userId);
    return { repos: repos.map(stripInternal) };
  });

  app.post<{ Body: { repoId?: string; model?: string } }>(
    "/repos/scan",
    async (req) => {
      const userId = getUserId(req.headers);
      const { repoId, model } = req.body || {};
      const pat = await fetchUserGitHubPat(userId);
      const repos = store.listForUser(userId);
      const targets = repoId
        ? repos.filter((r) => r.id === repoId)
        : repos.filter((r) => r.enabled);

      const results = [];
      for (const repo of targets) {
        let filePath = repo.latestPatch.filePath;
        let content = repo.sampleSource;
        let remoteSha: string | undefined;

        if (pat) {
          const remoteFile = await fetchRepoCandidateFile(
            pat,
            repo.fullName,
            repo.branch,
            repo.category
          );
          if (remoteFile) {
            filePath = remoteFile.filePath;
            content = remoteFile.content;
            remoteSha = remoteFile.sha;
          }
        }

        let analysis: {
          summary: string;
          reason: string;
          patchedContent: string;
          slmModel: string;
          engineUsed?: string;
          lines: ManagedRepoRecord["latestPatch"]["lines"];
        };

        try {
          const slmBase = GITHUB_CONFIG.slmRouterUrl.endsWith("/")
            ? GITHUB_CONFIG.slmRouterUrl
            : `${GITHUB_CONFIG.slmRouterUrl}/`;
          const slmRes = await fetch(
            new URL("analyze-code", slmBase).toString(),
            {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              category: repo.category,
              filePath,
              content,
              model,
            }),
          });
          if (slmRes.ok) {
            analysis = (await slmRes.json()) as typeof analysis;
          } else {
            throw new Error("SLM router non-200");
          }
        } catch {
          analysis = {
            summary: repo.latestPatch.summary,
            reason: repo.latestPatch.reason,
            patchedContent: content,
            slmModel: model || "ast-local-fallback",
            lines: repo.latestPatch.lines,
          };
        }

        const updated = store.updateRepo(userId, repo.id, {
          lastCommitAt: "Scanned just now",
          latestPatch: {
            filePath,
            summary: analysis.summary,
            reason: analysis.reason,
            slmModel: analysis.slmModel,
            status: "pending-review",
            patchedContent: analysis.patchedContent,
            remoteSha,
            lines: analysis.lines,
          },
        });
        if (updated) results.push(stripInternal(updated));
      }

      schedulerState.lastTickAt = new Date().toISOString();
      schedulerState.totalScheduledRuns += 1;

      return {
        scannedCount: results.length,
        usedGitHubApi: Boolean(pat),
        repos: store.listForUser(userId).map(stripInternal),
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/repos/:id/approve",
    async (req, reply) => {
      const userId = getUserId(req.headers);
      const repo = store.findById(userId, req.params.id);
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
          githubNote = ghResult.error;
        }
      }

      const nextStatus =
        repo.commitPolicy === "pr-review" ? "pr-opened" : "pushed";

      const updated = store.updateRepo(userId, repo.id, {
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

      return {
        mode: pushMode,
        githubNote,
        repo: updated ? stripInternal(updated) : null,
      };
    }
  );

  return app;
}
