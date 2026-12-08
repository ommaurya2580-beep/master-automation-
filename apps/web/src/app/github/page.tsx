"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  GitBranch,
  GitPullRequest,
  Play,
  Plus,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import {
  CodeDiffViewer,
  Panel,
  SectionHeader,
  StatusBadge,
  ToggleSwitch,
} from "@/components/ui/primitives";
import { CommitPolicy, RepoCategory } from "@/lib/types";

const CATEGORIES: { value: "all" | RepoCategory; label: string }[] = [
  { value: "all", label: "All Repos" },
  { value: "leetcode", label: "LeetCode DSA" },
  { value: "javascript", label: "JavaScript" },
  { value: "react", label: "React" },
  { value: "fullstack", label: "Fullstack Sweep" },
];

export default function GitHubStudioPage() {
  const {
    repos,
    remoteGitHubRepos,
    loadRemoteGitHubRepos,
    connectGitHubOAuth,
    addManagedRepo,
    enableAllRepos,
    toggleRepoEnabled,
    updateRepoPolicy,
    runRepoScan,
    approveRepoPatch,
  } = useApp();

  const [categoryFilter, setCategoryFilter] = useState<"all" | RepoCategory>("all");
  const [selectedId, setSelectedId] = useState<string>(repos[0]?.id ?? "");
  const [showAddRepo, setShowAddRepo] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoCat, setNewRepoCat] = useState<RepoCategory>("fullstack");
  const [newRepoBranch, setNewRepoBranch] = useState("main");
  const [newRepoPolicy, setNewRepoPolicy] = useState<CommitPolicy>("pr-review");

  const filteredRepos = useMemo(() => {
    if (categoryFilter === "all") return repos;
    return repos.filter((r) => r.category === categoryFilter);
  }, [categoryFilter, repos]);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === selectedId) ?? filteredRepos[0] ?? repos[0],
    [filteredRepos, repos, selectedId]
  );

  const handleAddRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.includes("/")) return;
    await addManagedRepo(
      newRepoName.trim(),
      newRepoCat,
      newRepoBranch.trim() || "main",
      newRepoPolicy
    );
    setNewRepoName("");
    setShowAddRepo(false);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="GitHub Maintenance Studio"
        subtitle="Daily AST, complexity, and React/JS hygiene patches powered by local SLM."
        actions={
          <>
            <button
              onClick={connectGitHubOAuth}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <GitBranch className="h-3.5 w-3.5" />
              Connect GitHub
            </button>
            <button
              onClick={loadRemoteGitHubRepos}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Import My Repos
            </button>
            <button
              onClick={() => setShowAddRepo((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Repo
            </button>
            <button
              onClick={enableAllRepos}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Enable All-Repo Sweep
            </button>
            <button
              onClick={() => runRepoScan()}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 transition-opacity"
            >
              <Play className="h-3.5 w-3.5" />
              Run Daily Scan Now
            </button>
          </>
        }
      />

      {remoteGitHubRepos.length > 0 && (
        <Panel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink">
              Your GitHub Repositories ({remoteGitHubRepos.length})
            </span>
            <span className="font-mono text-[11px] text-muted">
              Click any repo to enable daily maintenance
            </span>
          </div>
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {remoteGitHubRepos.map((rr) => {
              const alreadyAdded = repos.some((r) => r.fullName === rr.fullName);
              const langLower = (rr.language || "").toLowerCase();
              const guessedCat: RepoCategory = langLower.includes("typescript") || langLower.includes("javascript")
                ? "javascript"
                : "fullstack";
              return (
                <button
                  key={rr.id}
                  disabled={alreadyAdded}
                  onClick={() =>
                    addManagedRepo(rr.fullName, guessedCat, rr.defaultBranch, "pr-review")
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink hover:bg-subtle disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  {rr.fullName}
                  {rr.language ? ` (${rr.language})` : ""}
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      {showAddRepo && (
        <Panel className="p-4">
          <form
            onSubmit={handleAddRepo}
            className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end"
          >
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-muted">
                Repository (owner/name)
              </label>
              <input
                value={newRepoName}
                onChange={(e) => setNewRepoName(e.target.value)}
                placeholder="ommaurya2580-beep/master-automation-"
                required
                className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-muted">
                Category
              </label>
              <select
                value={newRepoCat}
                onChange={(e) => setNewRepoCat(e.target.value as RepoCategory)}
                className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-ink outline-none"
              >
                <option value="leetcode">LeetCode DSA</option>
                <option value="javascript">JavaScript</option>
                <option value="react">React</option>
                <option value="fullstack">Fullstack Sweep</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-muted">
                Branch
              </label>
              <input
                value={newRepoBranch}
                onChange={(e) => setNewRepoBranch(e.target.value)}
                className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-3 flex items-center gap-2">
              <select
                value={newRepoPolicy}
                onChange={(e) => setNewRepoPolicy(e.target.value as CommitPolicy)}
                className="flex-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-ink outline-none"
              >
                <option value="pr-review">Open PR</option>
                <option value="direct-commit">Direct Commit</option>
              </select>
              <button
                type="submit"
                className="shrink-0 rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
              >
                Save
              </button>
            </div>
          </form>
        </Panel>
      )}

      {/* Category Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.value}
              onClick={() => setCategoryFilter(cat.value)}
              className={`rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                categoryFilter === cat.value
                  ? "border-ink bg-ink text-canvas"
                  : "border-line bg-surface text-muted hover:text-ink"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
        <div className="font-mono text-[11px] text-muted">
          Policy: Meaningful fixes only · Zero empty commits
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left List */}
        <Panel className="lg:col-span-4 divide-y divide-line overflow-hidden self-start">
          <div className="flex items-center justify-between bg-subtle/60 px-4 py-2.5">
            <span className="text-[12px] font-semibold text-ink">
              Managed Repositories ({filteredRepos.length})
            </span>
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
              Cron
            </span>
          </div>
          {filteredRepos.map((repo) => {
            const selected = activeRepo?.id === repo.id;
            return (
              <div
                key={repo.id}
                onClick={() => setSelectedId(repo.id)}
                className={`cursor-pointer p-3.5 transition-colors ${
                  selected ? "bg-subtle" : "hover:bg-subtle/50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[12px] font-medium text-ink truncate">
                      {repo.fullName}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <GitBranch className="h-3 w-3" />
                        {repo.branch}
                      </span>
                      <span>·</span>
                      <span className="uppercase">{repo.category}</span>
                    </div>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    <ToggleSwitch
                      checked={repo.enabled}
                      onChange={() => toggleRepoEnabled(repo.id)}
                      label={`Toggle ${repo.fullName}`}
                    />
                  </div>
                </div>
                <div className="mt-2.5 flex items-center justify-between">
                  <StatusBadge
                    label={
                      repo.latestPatch.status === "pending-review"
                        ? "Patch Ready"
                        : repo.latestPatch.status === "pr-opened"
                          ? "PR Opened"
                          : "Pushed"
                    }
                    tone={
                      repo.latestPatch.status === "pending-review"
                        ? "info"
                        : "success"
                    }
                  />
                  <span className="font-mono text-[11px] tabular-nums text-muted">
                    {repo.scheduleCron}
                  </span>
                </div>
              </div>
            );
          })}
        </Panel>

        {/* Right Workbench */}
        {activeRepo && (
          <div className="lg:col-span-8 space-y-4">
            <Panel className="p-4 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-line pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-[15px] font-semibold text-ink">
                      {activeRepo.fullName}
                    </h2>
                    <StatusBadge
                      label={activeRepo.enabled ? "Scheduled" : "Paused"}
                      tone={activeRepo.enabled ? "success" : "neutral"}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[12px] text-muted">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="h-3.5 w-3.5" />
                      Last commit: {activeRepo.lastCommitAt} ({activeRepo.lastCommitSha})
                    </span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      {activeRepo.commitsThisWeek} commits this week
                    </span>
                  </div>
                </div>

                {/* Commit Policy Segmented Control */}
                <div className="flex items-center rounded-md border border-line bg-canvas p-0.5 text-[11px] shrink-0">
                  <button
                    onClick={() => updateRepoPolicy(activeRepo.id, "direct-commit")}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      activeRepo.commitPolicy === "direct-commit"
                        ? "bg-surface text-ink shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Direct Commit
                  </button>
                  <button
                    onClick={() => updateRepoPolicy(activeRepo.id, "pr-review")}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      activeRepo.commitPolicy === "pr-review"
                        ? "bg-surface text-ink shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Open PR
                  </button>
                </div>
              </div>

              {/* Active Maintenance Rules */}
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Active Maintenance Rules ({activeRepo.category})
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {activeRepo.rules.map((rule, i) => (
                    <div
                      key={i}
                      className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                    >
                      {rule}
                    </div>
                  ))}
                </div>
              </div>
            </Panel>

            {/* SLM Patch Diff Inspector */}
            <Panel className="p-4 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-muted" />
                    <h3 className="text-[14px] font-semibold text-ink">
                      {activeRepo.latestPatch.summary}
                    </h3>
                  </div>
                  <p className="mt-1 text-[12px] text-muted">
                    {activeRepo.latestPatch.reason}
                  </p>
                </div>
                <span className="shrink-0 rounded-md border border-line bg-subtle px-2 py-1 font-mono text-[11px] text-muted">
                  Model: {activeRepo.latestPatch.slmModel}
                </span>
              </div>

              <CodeDiffViewer
                filePath={activeRepo.latestPatch.filePath}
                lines={activeRepo.latestPatch.lines}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[12px] text-muted">
                  {activeRepo.latestPatch.status === "pending-review"
                    ? "Patch verified cleanly against syntax & complexity rules."
                    : activeRepo.latestPatch.status === "pr-opened"
                      ? "Pull request opened on GitHub for your review."
                      : "Patch committed to target branch."}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => runRepoScan(activeRepo.id)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-scan File
                  </button>
                  <button
                    onClick={() => approveRepoPatch(activeRepo.id)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    {activeRepo.commitPolicy === "pr-review"
                      ? "Approve & Open PR"
                      : "Approve & Push Commit"}
                  </button>
                </div>
              </div>
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}
