import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { GITHUB_CONFIG } from "./config.js";
import {
  commitOrOpenPrOnGitHub,
  fetchRepoCandidateFile,
  fetchUserGitHubPat,
  isValidGitHubSlug,
  listUserGitHubRepos,
} from "./github-client.js";
import { createGitHubRepository } from "./pg-store.js";
import { type ManagedRepoRecord } from "./store.js";

function stripInternal(repo: ManagedRepoRecord) {
  const { sampleSource: _s, userId: _u, ...publicFields } = repo;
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

export function buildGitHubMaintainerApp(dataFile?: string): FastifyInstance {
  const app = Fastify({ logger: false });
  const repoStore = createGitHubRepository(dataFile || GITHUB_CONFIG.dataFile);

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
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
    endpoints: ["/health", "/repos", "/remote-repos", "/repos/scan", "/oauth/url"],
  }));

  app.get("/health", async () => ({
    service: "github-maintainer",
    status: "healthy",
    port: GITHUB_CONFIG.port,
    database: process.env.DATABASE_URL ? "aiven-postgresql" : "local-json",
    scheduler: schedulerState,
  }));

  // GitHub OAuth Connect URL for Multi-User SaaS
  app.get<{ Querystring: { redirectUri?: string } }>(
    "/oauth/url",
    async (req, reply) => {
      const clientId = process.env.GITHUB_CLIENT_ID || "";
      if (!clientId) {
        return reply.code(400).send({
          error: "GITHUB_CLIENT_ID not configured on server. You can still paste a GitHub PAT in Vault.",
        });
      }
      const userId = getUserId(req.headers);
      const state = signOAuthState(
        {
          userId,
          nonce: crypto.randomBytes(8).toString("hex"),
          redirectUri: req.query.redirectUri || "",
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

      const parsedState = verifyOAuthState<{ userId?: string }>(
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

      return reply
        .type("text/html")
        .send(
          `<html><body style="font-family:sans-serif;padding:24px;"><h3>GitHub Connected (${escapeHtml(ghUser.login || "OK")})</h3><p>You can close this window and return to Cadence.</p><script>if(window.opener){window.opener.postMessage({type:'cadence-oauth',provider:'github'},'*');window.close();}</script></body></html>`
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
      scheduleCron?: string;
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
    const repo: ManagedRepoRecord = {
      id: `repo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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
    await repoStore.addRepo(repo);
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
    const updated = await repoStore.updateRepo(userId, req.params.id, {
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
    const repos = await repoStore.enableAllForUser(userId);
    return { repos: repos.map(stripInternal) };
  });

  app.post<{ Body: { repoId?: string; model?: string; autoCommit?: boolean } }>(
    "/repos/scan",
    async (req) => {
      const userId = getUserId(req.headers);
      const { repoId, model, autoCommit } = req.body || {};
      const pat = await fetchUserGitHubPat(userId);
      const repos = await repoStore.listForUser(userId);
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
          const slmRes = await fetch(new URL("analyze-code", slmBase).toString(), {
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

        const updated = await repoStore.updateRepo(userId, repo.id, {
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

        if (autoCommit && pat && updated && updated.latestPatch.patchedContent) {
          const ghRes = await commitOrOpenPrOnGitHub({
            pat,
            fullName: updated.fullName,
            branch: updated.branch,
            filePath: updated.latestPatch.filePath,
            fileSha: updated.latestPatch.remoteSha,
            updatedContent: updated.latestPatch.patchedContent,
            commitMessage: `chore(${updated.category}): ${updated.latestPatch.summary}`,
            prTitle: `[Cadence] ${updated.latestPatch.summary}`,
            prBody: `Daily automated maintenance via Cadence.\n\n${updated.latestPatch.reason}`,
            policy: updated.commitPolicy,
          });
          if (ghRes.ok) {
            await repoStore.updateRepo(userId, updated.id, {
              lastCommitAt: "Just now",
              lastCommitSha: ghRes.sha,
              commitsThisWeek: updated.commitsThisWeek + 1,
              latestPatch: {
                ...updated.latestPatch,
                status: updated.commitPolicy === "pr-review" ? "pr-opened" : "pushed",
                prUrl: ghRes.prUrl,
              },
            });
          }
        }

        if (updated) results.push(stripInternal(updated));
      }

      schedulerState.lastTickAt = new Date().toISOString();
      schedulerState.totalScheduledRuns += 1;

      const allRepos = await repoStore.listForUser(userId);
      return {
        scannedCount: results.length,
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
