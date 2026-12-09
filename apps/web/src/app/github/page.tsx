"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  GitBranch,
  GitPullRequest,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  X,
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

const MAINTENANCE_MODES = [
  {
    value: "replace-fix" as const,
    label: "Replace Code",
    desc: "Fix issues directly in code",
  },
  {
    value: "inline-comments" as const,
    label: "Suggestion Comments",
    desc: "Only add review comments above issues",
  },
  {
    value: "comment-replacement" as const,
    label: "Comment + Fix",
    desc: "Keep old code as [Old] comment & add fix below",
  },
  {
    value: "readme-only" as const,
    label: "README.md Only",
    desc: "Only update README.md notes (no source changes)",
  },
];

const RULE_PRESETS = [
  {
    label: "Production-Safe",
    prompt:
      "Production project: do NOT break app routes, UI, or runtime behavior. Only safe non-breaking improvements.",
  },
  {
    label: "Logic Check Only",
    prompt:
      "Check logic bugs and edge cases carefully without altering working flows.",
  },
  {
    label: "Comments Only",
    prompt:
      "Only add helpful review comments or documentation notes; do not alter runtime code.",
  },
];

function formatTime12h(hhmm: string): string {
  const parts = hhmm.split(":");
  if (parts.length !== 2) return hhmm;
  const h24 = Number(parts[0]);
  const mm = parts[1].padStart(2, "0");
  if (Number.isNaN(h24)) return hhmm;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mm} ${period}`;
}

function formatRunTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatTriggerLabel(
  trigger: "scheduled-cron" | "browser-scheduler" | "manual-scan" | "manual-approve"
): string {
  switch (trigger) {
    case "scheduled-cron":
      return "24x7 Cron";
    case "browser-scheduler":
      return "Browser Auto";
    case "manual-approve":
      return "Manual Push";
    default:
      return "Manual Scan";
  }
}

export default function GitHubStudioPage() {
  const {
    isHydrating,
    repos,
    automationRuns,
    refreshGitHubRuns,
    remoteGitHubRepos,
    loadRemoteGitHubRepos,
    connectGitHubOAuth,
    addManagedRepo,
    toggleRepoEnabled,
    updateRepoPolicy,
    updateRepoConfig,
    bulkUpdateAllRepos,
    removeManagedRepo,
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
  const [newRepoMode, setNewRepoMode] = useState<
    "replace-fix" | "inline-comments" | "comment-replacement" | "readme-only"
  >("replace-fix");
  const [newRepoTimes, setNewRepoTimes] = useState<string[]>(["09:00"]);
  const [newRepoTimeInput, setNewRepoTimeInput] = useState("");
  const [newRepoPrompt, setNewRepoPrompt] = useState("");
  const [newRepoMinCommits, setNewRepoMinCommits] = useState(1);
  const [newRepoMaxCommits, setNewRepoMaxCommits] = useState(1);
  const [savingManualRepo, setSavingManualRepo] = useState(false);
  const [importingRepoName, setImportingRepoName] = useState<string | null>(null);
  const [loadingRemoteRepos, setLoadingRemoteRepos] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "loading" | "success" | "error";
    text: string;
  } | null>(null);
  const [scanningRepo, setScanningRepo] = useState(false);
  const [refreshingRuns, setRefreshingRuns] = useState(false);
  const [approvingRepoId, setApprovingRepoId] = useState<string | null>(null);
  const [removingRepoId, setRemovingRepoId] = useState<string | null>(null);
  const [newScheduleTime, setNewScheduleTime] = useState("");
  const [repoPromptDrafts, setRepoPromptDrafts] = useState<Record<string, string>>({});
  const [savingRepoPrompt, setSavingRepoPrompt] = useState(false);
  const [bulkMode, setBulkMode] = useState<
    "replace-fix" | "inline-comments" | "comment-replacement" | "readme-only"
  >("replace-fix");
  const [bulkPolicy, setBulkPolicy] = useState<CommitPolicy>("pr-review");
  const [bulkTimes, setBulkTimes] = useState<string[]>([]);
  const [bulkTimeInput, setBulkTimeInput] = useState("");
  const [bulkPrompt, setBulkPrompt] = useState("");
  const [bulkMinCommits, setBulkMinCommits] = useState(1);
  const [bulkMaxCommits, setBulkMaxCommits] = useState(1);
  const [applyingBulk, setApplyingBulk] = useState(false);

  const enabledRepoCount = useMemo(
    () => repos.filter((r) => r.enabled).length,
    [repos]
  );
  const allReposEnabled = repos.length > 0 && enabledRepoCount === repos.length;

  const filteredRepos = useMemo(() => {
    if (categoryFilter === "all") return repos;
    return repos.filter((r) => r.category === categoryFilter);
  }, [categoryFilter, repos]);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === selectedId) ?? filteredRepos[0] ?? repos[0],
    [filteredRepos, repos, selectedId]
  );

  const activeRepoPromptValue = activeRepo
    ? repoPromptDrafts[activeRepo.id] ?? activeRepo.customPrompt ?? ""
    : "";

  const handleAddRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = newRepoName.trim();
    if (!target.includes("/")) return;
    setSavingManualRepo(true);
    setStatusBanner({ type: "loading", text: `Importing ${target}...` });
    const res = await addManagedRepo(
      target,
      newRepoCat,
      newRepoBranch.trim() || "main",
      newRepoPolicy,
      newRepoMode,
      newRepoTimes,
      newRepoPrompt.trim(),
      newRepoMinCommits,
      newRepoMaxCommits
    );
    setSavingManualRepo(false);
    if (res.ok) {
      setStatusBanner({ type: "success", text: `Successfully Added ${target}` });
      setNewRepoName("");
      setNewRepoPrompt("");
      setShowAddRepo(false);
    } else {
      setStatusBanner({
        type: "error",
        text: res.error || `Could not add ${target}`,
      });
    }
  };

  const handleLoadRemoteRepos = async () => {
    setLoadingRemoteRepos(true);
    setStatusBanner({ type: "loading", text: "Loading your GitHub repositories..." });
    try {
      await loadRemoteGitHubRepos();
      setStatusBanner(null);
    } finally {
      setLoadingRemoteRepos(false);
    }
  };

  const handleImportRemoteRepo = async (
    fullName: string,
    guessedCat: RepoCategory,
    defaultBranch: string
  ) => {
    setImportingRepoName(fullName);
    setStatusBanner({ type: "loading", text: `Importing ${fullName}...` });
    const res = await addManagedRepo(fullName, guessedCat, defaultBranch, "pr-review");
    setImportingRepoName(null);
    if (res.ok) {
      setStatusBanner({ type: "success", text: `Successfully Added ${fullName}` });
    } else {
      setStatusBanner({
        type: "error",
        text: res.error || `Could not import ${fullName}`,
      });
    }
  };

  const handleBulkApplyAll = async () => {
    setApplyingBulk(true);
    setStatusBanner({
      type: "loading",
      text: `Updating all ${repos.length} repositories...`,
    });
    await bulkUpdateAllRepos({
      maintenanceMode: bulkMode,
      commitPolicy: bulkPolicy,
      minCommitsPerRun: bulkMinCommits,
      maxCommitsPerRun: bulkMaxCommits,
      ...(bulkTimes.length > 0 ? { scheduleTimes: bulkTimes } : {}),
      ...(bulkPrompt.trim() ? { customPrompt: bulkPrompt.trim() } : {}),
    });
    if (bulkPrompt.trim()) {
      setRepoPromptDrafts({});
    }
    setApplyingBulk(false);
    setStatusBanner({
      type: "success",
      text: `Updated settings across all ${repos.length} repositories`,
    });
  };

  const handleToggleAllAutomation = async () => {
    const nextEnabled = !allReposEnabled;
    await bulkUpdateAllRepos({ enabled: nextEnabled });
    setStatusBanner({
      type: "success",
      text: nextEnabled
        ? `Automation turned ON for all ${repos.length} repositories`
        : `Automation paused for all ${repos.length} repositories`,
    });
  };

  const handleSaveRepoPrompt = async () => {
    if (!activeRepo) return;
    setSavingRepoPrompt(true);
    try {
      await updateRepoConfig(activeRepo.id, {
        customPrompt: activeRepoPromptValue.trim(),
      });
      setRepoPromptDrafts((prev) => {
        const next = { ...prev };
        delete next[activeRepo.id];
        return next;
      });
    } finally {
      setSavingRepoPrompt(false);
    }
  };

  const handleScan = async (repoId?: string) => {
    setScanningRepo(true);
    try {
      await runRepoScan(repoId);
    } finally {
      setScanningRepo(false);
    }
  };

  const handleApprove = async (repoId: string) => {
    setApprovingRepoId(repoId);
    try {
      await approveRepoPatch(repoId);
    } finally {
      setApprovingRepoId(null);
    }
  };

  const toggleActiveRepoTime = async (time: string, add: boolean) => {
    if (!activeRepo) return;
    const current = activeRepo.scheduleTimes?.length ? activeRepo.scheduleTimes : ["09:00"];
    const next = add
      ? Array.from(new Set([...current, time])).sort()
      : current.filter((t) => t !== time);
    if (next.length === 0) return;
    await updateRepoConfig(activeRepo.id, { scheduleTimes: next });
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
              onClick={handleLoadRemoteRepos}
              disabled={loadingRemoteRepos}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors disabled:opacity-60"
            >
              {loadingRemoteRepos ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {loadingRemoteRepos ? "Loading..." : "Import My Repos"}
            </button>
            <button
              onClick={() => setShowAddRepo((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Repo
            </button>
            <button
              onClick={() => handleScan()}
              disabled={scanningRepo}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 transition-opacity disabled:opacity-60"
            >
              {scanningRepo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {scanningRepo ? "Scanning..." : "Run Scan Now"}
            </button>
          </>
        }
      />

      {statusBanner && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-[12px] font-medium ${
            statusBanner.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : statusBanner.type === "error"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                : "border-line bg-subtle text-ink"
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {statusBanner.type === "loading" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            {statusBanner.type === "success" && (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            {statusBanner.text}
          </span>
          <button
            onClick={() => setStatusBanner(null)}
            aria-label="Dismiss status"
            className="text-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {remoteGitHubRepos.length > 0 && (
        <Panel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink">
              Your GitHub Repositories ({remoteGitHubRepos.length})
            </span>
            <span className="font-mono text-[11px] text-muted">
              Click any repo to import for daily maintenance
            </span>
          </div>
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {remoteGitHubRepos.map((rr) => {
              const alreadyAdded = repos.some((r) => r.fullName === rr.fullName);
              const isImporting = importingRepoName === rr.fullName;
              const langLower = (rr.language || "").toLowerCase();
              const guessedCat: RepoCategory =
                langLower.includes("typescript") || langLower.includes("javascript")
                  ? "javascript"
                  : "fullstack";
              return (
                <button
                  key={rr.id}
                  disabled={alreadyAdded || isImporting}
                  onClick={() =>
                    handleImportRemoteRepo(rr.fullName, guessedCat, rr.defaultBranch)
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink hover:bg-subtle disabled:opacity-50"
                >
                  {isImporting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : alreadyAdded ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  {isImporting
                    ? `Importing ${rr.fullName}...`
                    : alreadyAdded
                      ? `${rr.fullName} (Added)`
                      : `${rr.fullName}${rr.language ? ` (${rr.language})` : ""}`}
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      {showAddRepo && (
        <Panel className="p-4">
          <form onSubmit={handleAddRepo} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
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
              <div className="sm:col-span-2">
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
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-muted">
                  Commit Style
                </label>
                <select
                  value={newRepoMode}
                  onChange={(e) =>
                    setNewRepoMode(e.target.value as typeof newRepoMode)
                  }
                  className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-ink outline-none"
                >
                  {MAINTENANCE_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 flex items-center gap-2">
                <select
                  value={newRepoPolicy}
                  onChange={(e) => setNewRepoPolicy(e.target.value as CommitPolicy)}
                  className="flex-1 rounded border border-line bg-canvas px-2 py-1.5 text-[12px] text-ink outline-none"
                >
                  <option value="pr-review">Open PR</option>
                  <option value="direct-commit">Direct</option>
                </select>
                <button
                  type="submit"
                  disabled={savingManualRepo}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
                >
                  {savingManualRepo && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {savingManualRepo ? "Adding..." : "Save"}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <span>Daily Commit Times:</span>
              {newRepoTimes.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-ink"
                >
                  {formatTime12h(t)}
                  {newRepoTimes.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setNewRepoTimes((prev) => prev.filter((x) => x !== t))
                      }
                      className="text-muted hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              <input
                type="time"
                value={newRepoTimeInput}
                onChange={(e) => setNewRepoTimeInput(e.target.value)}
                className="rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink"
              />
              <button
                type="button"
                disabled={!newRepoTimeInput}
                onClick={() => {
                  if (newRepoTimeInput && !newRepoTimes.includes(newRepoTimeInput)) {
                    setNewRepoTimes((prev) => [...prev, newRepoTimeInput].sort());
                  }
                  setNewRepoTimeInput("");
                }}
                className="rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-40"
              >
                + Add Time
              </button>
              <span className="ml-2">Commits/run:</span>
              <select
                aria-label="New repo min commits"
                value={newRepoMinCommits}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setNewRepoMinCommits(val);
                  if (newRepoMaxCommits < val) setNewRepoMaxCommits(val);
                }}
                className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    Min {n}
                  </option>
                ))}
              </select>
              <span>to</span>
              <select
                aria-label="New repo max commits"
                value={newRepoMaxCommits}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setNewRepoMaxCommits(Math.max(newRepoMinCommits, val));
                }}
                className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n} disabled={n < newRepoMinCommits}>
                    Max {n}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <input
                value={newRepoPrompt}
                onChange={(e) => setNewRepoPrompt(e.target.value)}
                placeholder="Optional custom rule prompt (e.g. Production project: don't break app, check logic only)"
                className="w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
          </form>
        </Panel>
      )}

      {/* Clean Master Control & Bulk Settings Bar (All Repos) */}
      <Panel className="p-4 space-y-3">
        {/* Row 1: All-Repo Automation Master Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] font-semibold text-ink">
              All-Repo Automation
            </span>
            <ToggleSwitch
              checked={allReposEnabled}
              onChange={() => void handleToggleAllAutomation()}
              label="Toggle automation for all repositories"
            />
            <StatusBadge
              label={
                allReposEnabled
                  ? `ON (${enabledRepoCount}/${repos.length} Active)`
                  : enabledRepoCount > 0
                    ? `Partial (${enabledRepoCount}/${repos.length} ON)`
                    : "OFF (All Paused)"
              }
              tone={allReposEnabled ? "success" : enabledRepoCount > 0 ? "info" : "neutral"}
            />
          </div>
          <a
            href="https://github.com/ommaurya2580-beep/master-automation-/settings/secrets/actions"
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-mono text-muted hover:text-ink underline underline-offset-2"
          >
            24x7 Cloud Cron: Set CADENCE_GATEWAY_URL &amp; CRON_SECRET in GitHub Secrets
          </a>
        </div>

        {/* Row 2: Shared Style, Policy, Commits/Run & Apply Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <span>Style:</span>
              <select
                aria-label="Bulk commit style"
                value={bulkMode}
                onChange={(e) => setBulkMode(e.target.value as typeof bulkMode)}
                className="rounded border border-line bg-canvas px-2.5 py-1 text-[12px] text-ink outline-none"
              >
                {MAINTENANCE_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <span>Policy:</span>
              <select
                aria-label="Bulk commit policy"
                value={bulkPolicy}
                onChange={(e) => setBulkPolicy(e.target.value as CommitPolicy)}
                className="rounded border border-line bg-canvas px-2.5 py-1 text-[12px] text-ink outline-none"
              >
                <option value="pr-review">Open PR</option>
                <option value="direct-commit">Direct Commit</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <span>Commits/run:</span>
              <select
                aria-label="Bulk min commits per run"
                value={bulkMinCommits}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setBulkMinCommits(val);
                  if (bulkMaxCommits < val) setBulkMaxCommits(val);
                }}
                className="rounded border border-line bg-canvas px-1.5 py-1 font-mono text-[11px] text-ink"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    Min {n}
                  </option>
                ))}
              </select>
              <span>to</span>
              <select
                aria-label="Bulk max commits per run"
                value={bulkMaxCommits}
                onChange={(e) =>
                  setBulkMaxCommits(Math.max(bulkMinCommits, Number(e.target.value)))
                }
                className="rounded border border-line bg-canvas px-1.5 py-1 font-mono text-[11px] text-ink"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n} disabled={n < bulkMinCommits}>
                    Max {n}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={applyingBulk || repos.length === 0}
            onClick={handleBulkApplyAll}
            className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
          >
            {applyingBulk ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            {applyingBulk ? "Applying..." : "Apply Settings to All"}
          </button>
        </div>

        {/* Row 3: Separate Bulk Set Times Box vs Add Bulk Time Box */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <div className="rounded-md border border-line bg-subtle/40 px-3 py-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted mr-1">
              Bulk Set Times:
            </span>
            {bulkTimes.length === 0 ? (
              <span className="text-[11px] text-muted">
                Keeping each repo&apos;s own time
              </span>
            ) : (
              <>
                {bulkTimes.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink"
                  >
                    {formatTime12h(t)}
                    <button
                      type="button"
                      onClick={() =>
                        setBulkTimes((prev) => prev.filter((x) => x !== t))
                      }
                      aria-label={`Remove ${formatTime12h(t)}`}
                      className="text-muted hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => setBulkTimes([])}
                  className="ml-auto text-[10px] text-muted hover:text-ink underline"
                >
                  Keep Individual
                </button>
              </>
            )}
          </div>

          <div className="rounded-md border border-line bg-canvas px-3 py-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted mr-1">
              Add Time for All:
            </span>
            <input
              type="time"
              aria-label="Pick time for all repos"
              value={bulkTimeInput}
              onChange={(e) => setBulkTimeInput(e.target.value)}
              className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink"
            />
            <button
              type="button"
              disabled={!bulkTimeInput}
              onClick={() => {
                if (bulkTimeInput && !bulkTimes.includes(bulkTimeInput)) {
                  setBulkTimes((prev) => [...prev, bulkTimeInput].sort());
                }
                setBulkTimeInput("");
              }}
              className="rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-40"
            >
              + Add
            </button>
            <button
              type="button"
              disabled={!bulkTimeInput}
              onClick={() => {
                if (bulkTimeInput) {
                  setBulkTimes([bulkTimeInput]);
                }
                setBulkTimeInput("");
              }}
              className="rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted hover:text-ink disabled:opacity-40"
            >
              Set Only
            </button>
          </div>
        </div>

        {/* Row 4: Bulk Custom Rule Prompt */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Bulk custom rule prompt"
            value={bulkPrompt}
            onChange={(e) => setBulkPrompt(e.target.value)}
            placeholder="Custom rule for all repos (e.g. Production app: don't break routes/UI, only check logic safely)"
            className="flex-1 min-w-[240px] rounded border border-line bg-canvas px-2.5 py-1 text-[12px] text-ink outline-none focus:border-ink"
          />
          {RULE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setBulkPrompt(preset.prompt)}
              className="rounded border border-line bg-canvas px-2 py-1 text-[11px] text-muted hover:text-ink"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </Panel>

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
          {isHydrating && filteredRepos.length === 0 && (
            <div className="flex items-center gap-2 px-4 py-6 text-[12px] text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Syncing your repositories...
            </div>
          )}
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
                <div className="mt-2.5 flex items-center justify-between gap-2">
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
                  <span className="font-mono text-[10px] tabular-nums text-muted truncate">
                    {repo.scheduleTimes?.length
                      ? repo.scheduleTimes.map(formatTime12h).join(", ")
                      : repo.scheduleCron}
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

                {/* Commit Policy & Remove Repo */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center rounded-md border border-line bg-canvas p-0.5 text-[11px]">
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
                  <button
                    type="button"
                    disabled={removingRepoId === activeRepo.id}
                    onClick={async () => {
                      setRemovingRepoId(activeRepo.id);
                      const removedName = activeRepo.fullName;
                      await removeManagedRepo(activeRepo.id);
                      setRemovingRepoId(null);
                      setStatusBanner({
                        type: "info" as "success",
                        text: `Removed ${removedName}`,
                      });
                    }}
                    title="Remove this repository"
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50"
                  >
                    {removingRepoId === activeRepo.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Remove
                  </button>
                </div>
              </div>

              {/* Commit Style & Daily Schedule Times */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-b border-line pb-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                    Maintenance Style
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {MAINTENANCE_MODES.map((m) => {
                      const active =
                        (activeRepo.maintenanceMode ?? "replace-fix") === m.value;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          title={m.desc}
                          onClick={() =>
                            updateRepoConfig(activeRepo.id, {
                              maintenanceMode: m.value,
                            })
                          }
                          className={`rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                            active
                              ? "border-ink bg-ink text-canvas"
                              : "border-line bg-canvas text-ink hover:bg-subtle"
                          }`}
                        >
                          <div className="text-[11px] font-medium">{m.label}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2.5">
                  {/* Box 1: Currently Set Times (Active) */}
                  <div className="rounded-md border border-line bg-subtle/40 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink">
                        Set Times (Active Schedule)
                      </span>
                      <span className="text-[10px] text-muted">
                        Commits at exact time
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {(activeRepo.scheduleTimes?.length
                        ? activeRepo.scheduleTimes
                        : ["09:00"]
                      ).map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] font-medium text-ink"
                        >
                          <Clock className="h-3 w-3 text-emerald-600" />
                          {formatTime12h(t)}
                          {(activeRepo.scheduleTimes?.length ?? 1) > 1 && (
                            <button
                              type="button"
                              onClick={() => toggleActiveRepoTime(t, false)}
                              aria-label={`Remove ${formatTime12h(t)}`}
                              className="text-muted hover:text-ink"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Box 2: Add or Change Time (Separate) */}
                  <div className="rounded-md border border-line bg-canvas p-2.5">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-muted mb-1.5">
                      Add / Change Time
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="time"
                        aria-label="Pick schedule time"
                        value={newScheduleTime}
                        onChange={(e) => setNewScheduleTime(e.target.value)}
                        className="rounded border border-line bg-surface px-1.5 py-1 font-mono text-[11px] text-ink"
                      />
                      <button
                        type="button"
                        disabled={!newScheduleTime}
                        onClick={() => {
                          if (newScheduleTime) {
                            void toggleActiveRepoTime(newScheduleTime, true);
                            setNewScheduleTime("");
                          }
                        }}
                        className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-40"
                      >
                        + Add Time
                      </button>
                      <button
                        type="button"
                        disabled={!newScheduleTime}
                        onClick={() => {
                          if (newScheduleTime) {
                            void updateRepoConfig(activeRepo.id, {
                              scheduleTimes: [newScheduleTime],
                            });
                            setNewScheduleTime("");
                          }
                        }}
                        className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-muted hover:text-ink disabled:opacity-40"
                      >
                        Replace Set Times
                      </button>
                    </div>
                  </div>

                  {/* Commits Per Run */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted pt-0.5">
                    <span>Commits per run:</span>
                    <select
                      aria-label="Min commits per run"
                      value={activeRepo.minCommitsPerRun ?? 1}
                      onChange={(e) => {
                        const minVal = Number(e.target.value);
                        const curMax = activeRepo.maxCommitsPerRun ?? 1;
                        void updateRepoConfig(activeRepo.id, {
                          minCommitsPerRun: minVal,
                          maxCommitsPerRun: Math.max(minVal, curMax),
                        });
                      }}
                      className="rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          Min {n}
                        </option>
                      ))}
                    </select>
                    <span>to</span>
                    <select
                      aria-label="Max commits per run"
                      value={Math.max(
                        activeRepo.minCommitsPerRun ?? 1,
                        activeRepo.maxCommitsPerRun ?? 1
                      )}
                      onChange={(e) => {
                        const minVal = activeRepo.minCommitsPerRun ?? 1;
                        const maxVal = Math.max(minVal, Number(e.target.value));
                        void updateRepoConfig(activeRepo.id, {
                          minCommitsPerRun: minVal,
                          maxCommitsPerRun: maxVal,
                        });
                      }}
                      className="rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option
                          key={n}
                          value={n}
                          disabled={n < (activeRepo.minCommitsPerRun ?? 1)}
                        >
                          Max {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Per-Repo Custom Rule Prompt */}
              <div className="border-b border-line pb-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                    Custom Rule Prompt (AI Guardrail)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {RULE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setRepoPromptDrafts((prev) => ({
                            ...prev,
                            [activeRepo.id]: preset.prompt,
                          }))
                        }
                        className="rounded border border-line bg-canvas px-2 py-0.5 text-[10px] text-muted hover:text-ink"
                      >
                        + {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={activeRepoPromptValue}
                    onChange={(e) =>
                      setRepoPromptDrafts((prev) => ({
                        ...prev,
                        [activeRepo.id]: e.target.value,
                      }))
                    }
                    placeholder="e.g. This is a production project — check logic safely, never break running app behavior"
                    className="flex-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                  />
                  <button
                    type="button"
                    disabled={savingRepoPrompt}
                    onClick={handleSaveRepoPrompt}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
                  >
                    {savingRepoPrompt && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Save Rule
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
                    onClick={() => handleScan(activeRepo.id)}
                    disabled={scanningRepo}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
                  >
                    {scanningRepo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    {scanningRepo ? "Scanning..." : "Re-scan File"}
                  </button>
                  <button
                    onClick={() => handleApprove(activeRepo.id)}
                    disabled={approvingRepoId === activeRepo.id}
                    className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
                  >
                    {approvingRepoId === activeRepo.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <GitPullRequest className="h-3.5 w-3.5" />
                    )}
                    {approvingRepoId === activeRepo.id
                      ? "Pushing..."
                      : activeRepo.commitPolicy === "pr-review"
                        ? "Approve & Open PR"
                        : "Approve & Push Commit"}
                  </button>
                </div>
              </div>
            </Panel>
          </div>
        )}
      </div>

      {/* Automation Execution History Panel (PostgreSQL 24x7 Cron & Manual Logs) */}
      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">
              Automation Execution History
            </h2>
            <p className="text-[12px] text-muted">
              Server-side 24x7 cron &amp; manual commit runs saved per account in PostgreSQL
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden rounded border border-line bg-subtle px-2 py-1 font-mono text-[11px] text-muted md:inline-block">
              24x7 Endpoint: POST /api/v1/cron/tick
            </span>
            <button
              onClick={async () => {
                setRefreshingRuns(true);
                try {
                  await refreshGitHubRuns();
                } finally {
                  setRefreshingRuns(false);
                }
              }}
              disabled={refreshingRuns}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
            >
              {refreshingRuns ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh Logs
            </button>
          </div>
        </div>

        {automationRuns.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-muted">
            No automation runs recorded yet. Wait for your scheduled time (24x7 cron), click{" "}
            <strong className="font-medium text-ink">Run Scan Now</strong>, or approve a patch above.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {automationRuns.slice(0, 15).map((run) => {
              const tone =
                run.status === "pushed"
                  ? "success"
                  : run.status === "pr-opened"
                    ? "info"
                    : run.status === "error"
                      ? "danger"
                      : "warning";
              const statusLabel =
                run.status === "pushed"
                  ? "Committed"
                  : run.status === "pr-opened"
                    ? "PR Opened"
                    : run.status === "error"
                      ? "Error"
                      : "Skipped";
              const isLiveCommit =
                run.status === "pushed" &&
                Boolean(run.commitSha) &&
                !run.summary.toLowerCase().includes("dry-run");

              return (
                <div
                  key={run.id}
                  className="flex flex-col gap-2 px-4 py-3 text-[12px] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={tone} label={statusLabel} />
                      <span className="font-mono font-medium text-ink">
                        {run.repoFullName}
                      </span>
                      <span className="rounded border border-line bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        {formatTriggerLabel(run.triggerSource)}
                        {run.scheduledSlot ? ` · ${formatTime12h(run.scheduledSlot)}` : ""}
                      </span>
                      {run.filePath && (
                        <span className="font-mono text-[11px] text-muted">
                          {run.filePath}
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-[12px] ${
                        run.status === "error"
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-muted"
                      }`}
                    >
                      {run.errorMessage || run.summary}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3 sm:text-right">
                    {run.prUrl ? (
                      <a
                        href={run.prUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-700 hover:underline dark:text-sky-400"
                      >
                        Open PR
                      </a>
                    ) : run.commitSha ? (
                      isLiveCommit ? (
                        <a
                          href={`https://github.com/${run.repoFullName}/commit/${run.commitSha}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-700 hover:underline dark:text-emerald-400"
                        >
                          {run.commitSha.slice(0, 7)}
                        </a>
                      ) : (
                        <span className="rounded border border-line bg-subtle px-2 py-0.5 font-mono text-[11px] text-muted">
                          {run.commitSha.slice(0, 7)}
                        </span>
                      )
                    ) : null}
                    <span className="font-mono text-[11px] text-muted">
                      {formatRunTimestamp(run.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
