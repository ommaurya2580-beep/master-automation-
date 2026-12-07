"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  GitCommitHorizontal,
  Mail,
  Play,
  RefreshCw,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import {
  MetricTile,
  Panel,
  SectionHeader,
  StatusBadge,
} from "@/components/ui/primitives";
import { ACTIVITY_SERIES_14D } from "@/lib/mock-data";

export default function OverviewPage() {
  const {
    repos,
    internships,
    copilotQueue,
    services,
    activities,
    slmPrimaryModel,
    runRepoScan,
    discoverInternships,
    runCopilotBatch,
  } = useApp();

  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const stats = useMemo(() => {
    const commits7d = repos.reduce((acc, r) => acc + r.commitsThisWeek, 0);
    const activeRepos = repos.filter((r) => r.enabled).length;
    const sentMails = internships.filter((j) => j.mailStatus === "sent").length;
    const queuedMails = internships.filter((j) => j.mailStatus !== "sent").length;
    const submittedApps = copilotQueue.filter((c) => c.status === "submitted").length;
    const pausedApps = copilotQueue.filter((c) => c.status === "paused-captcha").length;
    const healthyServices = services.filter((s) => s.status === "healthy").length;
    return {
      commits7d,
      activeRepos,
      sentMails,
      queuedMails,
      submittedApps,
      pausedApps,
      healthyServices,
    };
  }, [copilotQueue, internships, repos, services]);

  const maxDailyTotal = useMemo(() => {
    return Math.max(
      ...ACTIVITY_SERIES_14D.map((d) => d.commits + d.mails + d.applies),
      1
    );
  }, []);

  const hoveredDatum = ACTIVITY_SERIES_14D.find((d) => d.day === hoveredDay);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Operations Overview"
        subtitle="Unified telemetry across repository maintenance, role-tailored cold mail, and apply copilot."
        actions={
          <>
            <button
              onClick={() => runRepoScan()}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Scan Repos
            </button>
            <button
              onClick={() => discoverInternships()}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle transition-colors"
            >
              <Mail className="h-3.5 w-3.5" />
              Fetch Internships
            </button>
            <button
              onClick={runCopilotBatch}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 transition-opacity"
            >
              <Play className="h-3.5 w-3.5" />
              Run Copilot Batch
            </button>
          </>
        }
      />

      {/* Alert strip if Copilot has a CAPTCHA checkpoint */}
      {stats.pausedApps > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="text-[13px] font-medium text-ink">
                Apply Copilot paused on {stats.pausedApps} human verification checkpoint
              </div>
              <div className="text-[12px] text-muted">
                Manual verification is required in your browser before submitting Step 3.
              </div>
            </div>
          </div>
          <Link
            href="/copilot"
            className="inline-flex items-center gap-1 self-start sm:self-center rounded-md border border-amber-500/40 bg-surface px-3 py-1 text-[12px] font-medium text-ink hover:bg-subtle"
          >
            Review & Resume
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="GitHub Maintenance (7d)"
          value={stats.commits7d}
          trend={`${stats.activeRepos}/${repos.length} active`}
          meta="Real AST, Big-O & React hook fixes"
        />
        <MetricTile
          label="Role-Tailored Mails"
          value={stats.sentMails}
          trend={`${stats.queuedMails} in queue`}
          meta="Custom ATS PDF + JD-matched pitch"
        />
        <MetricTile
          label="Easy Apply & Unstop"
          value={stats.submittedApps}
          trend={`${copilotQueue.length} total tracked`}
          meta="Rate-limited local browser bridge"
        />
        <MetricTile
          label="Active SLM Engine"
          value={slmPrimaryModel.split(":")[0]}
          trend={`${stats.healthyServices}/${services.length} services`}
          meta="Ollama local router + cloud fallback"
        />
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left 2 Columns */}
        <div className="space-y-5 lg:col-span-2">
          {/* 14-day Activity Chart */}
          <Panel className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="text-[14px] font-semibold text-ink">
                  14-Day Automation Cadence
                </h2>
                <p className="text-[12px] text-muted">
                  Daily volume across repo commits, cold mails, and direct applications
                </p>
              </div>
              <div className="flex items-center gap-4 text-[11px] text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-ink" />
                  Commits
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                  Mails
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-zinc-400 dark:bg-zinc-600" />
                  Applies
                </span>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex h-44 items-end gap-2 pt-4">
                {ACTIVITY_SERIES_14D.map((d) => {
                  const total = d.commits + d.mails + d.applies;
                  const heightPct = Math.round((total / maxDailyTotal) * 100);
                  const commitPct = (d.commits / total) * 100;
                  const mailPct = (d.mails / total) * 100;
                  const applyPct = (d.applies / total) * 100;
                  return (
                    <div
                      key={d.day}
                      onMouseEnter={() => setHoveredDay(d.day)}
                      onMouseLeave={() => setHoveredDay(null)}
                      className="group flex flex-1 flex-col items-center gap-1.5 h-full justify-end cursor-pointer"
                    >
                      <div
                        style={{ height: `${heightPct}%` }}
                        className="flex w-full max-w-[26px] flex-col overflow-hidden rounded-[3px] border border-line/60 transition-opacity group-hover:opacity-85"
                      >
                        <div
                          style={{ height: `${applyPct}%` }}
                          className="w-full bg-zinc-300 dark:bg-zinc-600"
                        />
                        <div
                          style={{ height: `${mailPct}%` }}
                          className="w-full bg-emerald-500"
                        />
                        <div
                          style={{ height: `${commitPct}%` }}
                          className="w-full bg-ink"
                        />
                      </div>
                      <span className="font-mono text-[10px] tabular-nums text-muted">
                        {d.day}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-muted">
                {hoveredDatum ? (
                  <span className="font-mono tabular-nums text-ink">
                    Day {hoveredDatum.day}: {hoveredDatum.commits} commits ·{" "}
                    {hoveredDatum.mails} mails · {hoveredDatum.applies} applies
                  </span>
                ) : (
                  <span>Hover any day column to inspect exact daily breakdown</span>
                )}
                <span className="font-mono">Dec 2026</span>
              </div>
            </div>
          </Panel>

          {/* Pending Action Items */}
          <Panel>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[14px] font-semibold text-ink">
                Needs Your Attention
              </h2>
              <span className="font-mono text-[11px] text-muted">
                Review queue
              </span>
            </div>
            <div className="divide-y divide-line">
              {repos
                .filter((r) => r.latestPatch.status === "pending-review")
                .map((repo) => (
                  <div
                    key={repo.id}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <GitCommitHorizontal className="h-3.5 w-3.5 text-muted" />
                        <span className="font-mono text-[12px] font-medium text-ink truncate">
                          {repo.fullName}
                        </span>
                        <StatusBadge label="Patch Ready" tone="info" />
                      </div>
                      <p className="mt-1 text-[12px] text-muted truncate">
                        {repo.latestPatch.filePath} — {repo.latestPatch.summary}
                      </p>
                    </div>
                    <Link
                      href="/github"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-subtle"
                    >
                      Inspect Diff
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                ))}

              {internships
                .filter((j) => j.mailStatus !== "sent")
                .slice(0, 2)
                .map((job) => (
                  <div
                    key={job.id}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Mail className="h-3.5 w-3.5 text-muted" />
                        <span className="text-[13px] font-medium text-ink truncate">
                          {job.role} · {job.company}
                        </span>
                        <StatusBadge
                          label={`${job.matchScore}% match`}
                          tone="success"
                        />
                      </div>
                      <p className="mt-1 text-[12px] text-muted truncate">
                        Tailored ATS resume ({job.tailoredResume.atsScore}/100) + draft ready for {job.recipientEmail}
                      </p>
                    </div>
                    <Link
                      href="/internships"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-subtle"
                    >
                      Preview & Send
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                ))}
            </div>
          </Panel>
        </div>

        {/* Right Column */}
        <div className="space-y-5">
          {/* Live Execution Stream */}
          <Panel>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[14px] font-semibold text-ink">
                Execution Stream
              </h2>
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                Live
              </span>
            </div>
            <div className="divide-y divide-line max-h-[340px] overflow-y-auto">
              {activities.map((evt) => (
                <div key={evt.id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                      {evt.module}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-muted">
                      {evt.timestamp}
                    </span>
                  </div>
                  <div className="mt-1 text-[12px] font-medium text-ink leading-snug">
                    {evt.message}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted leading-snug">
                    {evt.detail}
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          {/* Microservices Mesh Compact */}
          <Panel>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[14px] font-semibold text-ink">
                Microservice Topology
              </h2>
              <Link
                href="/architecture"
                className="text-[11px] font-medium text-muted hover:text-ink"
              >
                Inspect
              </Link>
            </div>
            <div className="divide-y divide-line">
              {services.map((svc) => (
                <div
                  key={svc.id}
                  className="flex items-center justify-between px-4 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        svc.status === "healthy"
                          ? "bg-emerald-500"
                          : svc.status === "degraded"
                            ? "bg-amber-500"
                            : "bg-rose-500"
                      }`}
                    />
                    <span className="font-mono text-[12px] text-ink truncate">
                      {svc.name}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-muted">
                    :{svc.port} · {svc.latencyMs}ms
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
