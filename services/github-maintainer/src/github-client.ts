import { GITHUB_CONFIG } from "./config.js";

export async function fetchUserGitHubPat(userId: string): Promise<string | null> {
  try {
    const base = GITHUB_CONFIG.authVaultUrl.endsWith("/")
      ? GITHUB_CONFIG.authVaultUrl
      : `${GITHUB_CONFIG.authVaultUrl}/`;
    const url = new URL("vault/internal/decrypt", base).toString();
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": GITHUB_CONFIG.internalSecret,
      },
      body: JSON.stringify({ userId, credId: "cred-gh" }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { plaintext?: string };
    const pat = data.plaintext?.trim() || "";
    if (!pat || pat === "not_configured" || pat.includes("TestKey")) {
      return null;
    }
    return pat;
  } catch {
    return null;
  }
}

function ghHeaders(pat: string): Record<string, string> {
  return {
    authorization: `Bearer ${pat}`,
    accept: "application/vnd.github+json",
    "user-agent": "cadence-github-maintainer",
    "x-github-api-version": "2022-11-28",
  };
}

export function isValidGitHubSlug(fullName: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) && !fullName.includes("..");
}

function encodeGitHubPath(filePath: string): string {
  return filePath
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export async function listUserGitHubRepos(pat: string): Promise<{
  ok: boolean;
  repos: {
    id: number;
    fullName: string;
    defaultBranch: string;
    language: string | null;
    private: boolean;
    updatedAt: string;
  }[];
  error?: string;
}> {
  try {
    const res = await fetch(
      "https://api.github.com/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator",
      { headers: ghHeaders(pat) }
    );
    if (!res.ok) {
      return {
        ok: false,
        repos: [],
        error:
          res.status === 401
            ? "GitHub token expired or invalid. Reconnect GitHub in Vault."
            : `GitHub API returned ${res.status}`,
      };
    }
    const list = (await res.json()) as {
      id: number;
      full_name: string;
      default_branch: string;
      language: string | null;
      private: boolean;
      updated_at: string;
    }[];
    return {
      ok: true,
      repos: list.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        defaultBranch: r.default_branch || "main",
        language: r.language,
        private: r.private,
        updatedAt: r.updated_at,
      })),
    };
  } catch {
    return { ok: false, repos: [], error: "Unable to reach GitHub API" };
  }
}

export async function fetchRepoCandidateFilesWithStatus(
  pat: string,
  fullName: string,
  branch: string,
  category: string,
  maxFiles = 1,
  lastFilePath?: string
): Promise<{
  files: { filePath: string; content: string; sha: string }[];
  authError?: string;
}> {
  if (!isValidGitHubSlug(fullName)) return { files: [] };
  const limit = Math.max(1, Math.min(8, Math.floor(maxFiles)));
  try {
    const treeRes = await fetch(
      `https://api.github.com/repos/${fullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers: ghHeaders(pat) }
    );
    if (!treeRes.ok) {
      if (treeRes.status === 401 || treeRes.status === 403) {
        return {
          files: [],
          authError: `GitHub token expired or unauthorized (${treeRes.status}). Reconnect GitHub in Vault.`,
        };
      }
      return { files: [] };
    }
    const treeData = (await treeRes.json()) as {
      tree?: { path: string; type: string }[];
    };

    const candidates = (treeData.tree || [])
      .filter((n) => n.type === "blob")
      .map((n) => n.path)
      .filter(
        (p) =>
          !p.includes("node_modules/") &&
          !p.includes(".next/") &&
          !p.includes("/dist/") &&
          !p.startsWith("dist/") &&
          !p.endsWith(".min.js") &&
          !p.endsWith("lock.json") &&
          /\.(ts|tsx|js|jsx|py|java|cpp|c|go|md)$/.test(p)
      );

    if (candidates.length === 0) return { files: [] };

    // Rank candidates by category fit, rotating away from last scanned file when others exist
    const matchesCategory = (p: string) => {
      if (category === "react") return p.endsWith(".tsx") || p.endsWith(".jsx");
      if (category === "leetcode") return /\.(ts|js|py|java|cpp)$/.test(p);
      if (category === "javascript") return /\.(js|ts|jsx|tsx)$/.test(p);
      return !p.endsWith(".md");
    };
    const nonReadme = candidates.filter((p) => !/^readme\.md$/i.test(p));
    const pool = nonReadme.length > 0 ? nonReadme : candidates;
    const rotated = pool.filter((p) => p !== lastFilePath);
    const searchPool = rotated.length > 0 ? rotated : pool;
    const ordered = [
      ...searchPool.filter(matchesCategory),
      ...searchPool.filter((p) => !matchesCategory(p)),
    ].slice(0, Math.max(limit * 2, 8));

    const found: { filePath: string; content: string; sha: string }[] = [];
    for (const candidate of ordered) {
      if (found.length >= limit) break;
      const fileRes = await fetch(
        `https://api.github.com/repos/${fullName}/contents/${encodeGitHubPath(candidate)}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(pat) }
      );
      if (!fileRes.ok) {
        if (fileRes.status === 401) {
          return {
            files: found,
            authError: "GitHub token expired (401). Reconnect GitHub in Vault.",
          };
        }
        continue;
      }
      const fileData = (await fileRes.json()) as {
        content?: string;
        sha?: string;
      };
      if (!fileData.content || !fileData.sha) continue;
      const decoded = Buffer.from(fileData.content, "base64").toString("utf8");
      if (decoded.trim().length > 10) {
        found.push({ filePath: candidate, content: decoded, sha: fileData.sha });
      }
    }
    return { files: found };
  } catch {
    return { files: [] };
  }
}

export async function fetchRepoCandidateFiles(
  pat: string,
  fullName: string,
  branch: string,
  category: string,
  maxFiles = 1,
  lastFilePath?: string
): Promise<{ filePath: string; content: string; sha: string }[]> {
  const res = await fetchRepoCandidateFilesWithStatus(
    pat,
    fullName,
    branch,
    category,
    maxFiles,
    lastFilePath
  );
  return res.files;
}

export async function fetchRepoCandidateFile(
  pat: string,
  fullName: string,
  branch: string,
  category: string,
  lastFilePath?: string
): Promise<{ filePath: string; content: string; sha: string } | null> {
  const list = await fetchRepoCandidateFiles(
    pat,
    fullName,
    branch,
    category,
    1,
    lastFilePath
  );
  return list[0] ?? null;
}

export async function fetchRepoReadmeFile(
  pat: string,
  fullName: string,
  branch: string
): Promise<{ filePath: string; content: string; sha?: string }> {
  if (!isValidGitHubSlug(fullName)) {
    return { filePath: "README.md", content: `# ${fullName}\n` };
  }
  for (const candidate of ["README.md", "readme.md"]) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${fullName}/contents/${candidate}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(pat) }
      );
      if (res.ok) {
        const data = (await res.json()) as { content?: string; sha?: string };
        if (data.content) {
          return {
            filePath: candidate,
            content: Buffer.from(data.content, "base64").toString("utf8"),
            sha: data.sha,
          };
        }
      }
    } catch {
      // Try next README candidate
    }
  }
  return { filePath: "README.md", content: `# ${fullName}\n` };
}

export async function commitOrOpenPrOnGitHub(params: {
  pat: string;
  fullName: string;
  branch: string;
  filePath: string;
  fileSha?: string;
  updatedContent: string;
  commitMessage: string;
  prTitle: string;
  prBody: string;
  policy: "direct-commit" | "pr-review";
}): Promise<{
  ok: boolean;
  mode: "github-live" | "dry-run";
  sha: string;
  prUrl?: string;
  error?: string;
}> {
  const {
    pat,
    fullName,
    branch,
    filePath,
    updatedContent,
    commitMessage,
    prTitle,
    prBody,
    policy,
  } = params;

  if (!isValidGitHubSlug(fullName)) {
    return {
      ok: false,
      mode: "dry-run",
      sha: "",
      error: "Invalid GitHub repository slug",
    };
  }

  try {
    const encodedPath = encodeGitHubPath(filePath);
    // Resolve latest file SHA right before write
    let currentSha = params.fileSha;
    if (!currentSha) {
      const checkRes = await fetch(
        `https://api.github.com/repos/${fullName}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(pat) }
      );
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as { sha?: string };
        currentSha = meta.sha;
      }
    }

    let targetBranch = branch;
    if (policy === "pr-review") {
      const refRes = await fetch(
        `https://api.github.com/repos/${fullName}/git/ref/heads/${encodeURIComponent(branch)}`,
        { headers: ghHeaders(pat) }
      );
      if (!refRes.ok) {
        return {
          ok: false,
          mode: "dry-run",
          sha: "",
          error: `Unable to resolve branch ${branch} on GitHub`,
        };
      }
      const refData = (await refRes.json()) as { object?: { sha?: string } };
      const baseSha = refData.object?.sha;
      if (!baseSha) {
        return {
          ok: false,
          mode: "dry-run",
          sha: "",
          error: "Missing base commit SHA",
        };
      }
      targetBranch = `cadence/maint-${Date.now().toString().slice(-6)}`;
      const branchCreateRes = await fetch(
        `https://api.github.com/repos/${fullName}/git/refs`,
        {
          method: "POST",
          headers: { ...ghHeaders(pat), "content-type": "application/json" },
          body: JSON.stringify({
            ref: `refs/heads/${targetBranch}`,
            sha: baseSha,
          }),
        }
      );
      if (!branchCreateRes.ok) {
        return {
          ok: false,
          mode: "dry-run",
          sha: "",
          error: `Failed to create PR branch (${branchCreateRes.status}); check repo write permissions`,
        };
      }
    }

    const sendPut = async (shaToUse?: string) =>
      fetch(
        `https://api.github.com/repos/${fullName}/contents/${encodedPath}`,
        {
          method: "PUT",
          headers: { ...ghHeaders(pat), "content-type": "application/json" },
          body: JSON.stringify({
            message: commitMessage,
            content: Buffer.from(updatedContent, "utf8").toString("base64"),
            branch: targetBranch,
            ...(shaToUse ? { sha: shaToUse } : {}),
          }),
        }
      );

    let putRes = await sendPut(currentSha);
    // Self-heal stale file SHA 409 conflict by re-fetching latest SHA on targetBranch once
    if (putRes.status === 409) {
      const refreshRes = await fetch(
        `https://api.github.com/repos/${fullName}/contents/${encodedPath}?ref=${encodeURIComponent(targetBranch)}`,
        { headers: ghHeaders(pat) }
      );
      if (refreshRes.ok) {
        const refreshMeta = (await refreshRes.json()) as { sha?: string };
        if (refreshMeta.sha && refreshMeta.sha !== currentSha) {
          currentSha = refreshMeta.sha;
          putRes = await sendPut(currentSha);
        }
      }
    }

    if (!putRes.ok) {
      const errText = await putRes.text();
      return {
        ok: false,
        mode: "dry-run",
        sha: "",
        error: `GitHub PUT failed (${putRes.status}): ${errText.slice(0, 120)}`,
      };
    }

    const putData = (await putRes.json()) as { commit?: { sha?: string } };
    const shortSha = (putData.commit?.sha || "").slice(0, 7) || "live001";

    if (policy === "pr-review") {
      const prRes = await fetch(
        `https://api.github.com/repos/${fullName}/pulls`,
        {
          method: "POST",
          headers: { ...ghHeaders(pat), "content-type": "application/json" },
          body: JSON.stringify({
            title: prTitle,
            head: targetBranch,
            base: branch,
            body: prBody,
          }),
        }
      );
      if (prRes.ok) {
        const prData = (await prRes.json()) as { html_url?: string };
        return {
          ok: true,
          mode: "github-live",
          sha: shortSha,
          prUrl: prData.html_url,
        };
      }
      return {
        ok: false,
        mode: "dry-run",
        sha: shortSha,
        error: `Branch committed (${shortSha}) but PR creation failed (${prRes.status})`,
      };
    }

    return { ok: true, mode: "github-live", sha: shortSha };
  } catch (err) {
    return {
      ok: false,
      mode: "dry-run",
      sha: "",
      error: err instanceof Error ? err.message : "GitHub API unreachable",
    };
  }
}
