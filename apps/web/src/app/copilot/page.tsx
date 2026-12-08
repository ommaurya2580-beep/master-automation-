"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  ShieldAlert,
  SkipForward,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import {
  Panel,
  SectionHeader,
  StatusBadge,
} from "@/components/ui/primitives";
import { CopilotPlatform } from "@/lib/types";

export default function ApplyCopilotPage() {
  const {
    copilotQueue,
    credentials,
    pairingToken,
    generatePairingToken,
    runCopilotBatch,
    resumePausedApplication,
    skipApplication,
    updateScreeningAnswer,
  } = useApp();

  const [platformFilter, setPlatformFilter] = useState<"all" | CopilotPlatform>("all");
  const [selectedId, setSelectedId] = useState<string>(copilotQueue[0]?.id ?? "");

  const linkedinCred = credentials.find((c) => c.id === "cred-li");
  const unstopCred = credentials.find((c) => c.id === "cred-unstop");

  const filtered = useMemo(() => {
    if (platformFilter === "all") return copilotQueue;
    return copilotQueue.filter((a) => a.platform === platformFilter);
  }, [copilotQueue, platformFilter]);

  const activeApp = useMemo(
    () => copilotQueue.find((a) => a.id === selectedId) ?? filtered[0] ?? copilotQueue[0],
    [copilotQueue, filtered, selectedId]
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="LinkedIn & Unstop Apply Copilot"
        subtitle="Assisted Easy Apply & direct internship runner using your authenticated browser session."
        actions={
          <button
            onClick={runCopilotBatch}
            className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
          >
            <Play className="h-3.5 w-3.5" />
            Run Queued Batch
          </button>
        }
      />

      {/* Platform Sessions + Safety Guardrails */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink">
              LinkedIn Easy Apply
            </span>
            <StatusBadge
              label={linkedinCred?.connected ? "Session Connected" : "Disconnected"}
              tone={linkedinCred?.connected ? "success" : "danger"}
            />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-muted">
            {linkedinCred?.label} · {linkedinCred?.maskedValue}
          </p>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink">
              Unstop Direct Apply
            </span>
            <StatusBadge
              label={unstopCred?.connected ? "Session Connected" : "Disconnected"}
              tone={unstopCred?.connected ? "success" : "danger"}
            />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-muted">
            {unstopCred?.label} · {unstopCred?.maskedValue}
          </p>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-ink">
              Chrome Extension Bridge
            </span>
            <ShieldAlert className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-muted">
            {pairingToken ? `Token: ${pairingToken}` : "Cap: 15/day · Pause on CAPTCHA/OTP"}
          </p>
          <button
            onClick={generatePairingToken}
            className="mt-2 rounded border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
          >
            {pairingToken ? "Rotate Pairing Token" : "Generate Pairing Token"}
          </button>
        </Panel>
      </div>

      {/* Platform Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { value: "all" as const, label: "All Platforms" },
          { value: "linkedin-easy-apply" as const, label: "LinkedIn Easy Apply" },
          { value: "unstop-direct" as const, label: "Unstop Direct" },
        ].map((tab) => (
          <button
            key={tab.value}
            onClick={() => setPlatformFilter(tab.value)}
            className={`rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              platformFilter === tab.value
                ? "border-ink bg-ink text-canvas"
                : "border-line bg-surface text-muted hover:text-ink"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Queue + Inspector Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel className="lg:col-span-5 divide-y divide-line overflow-hidden self-start">
          <div className="flex items-center justify-between bg-subtle/60 px-4 py-2.5">
            <span className="text-[12px] font-semibold text-ink">
              Application Queue ({filtered.length})
            </span>
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
              Status
            </span>
          </div>
          {filtered.map((item) => {
            const selected = activeApp?.id === item.id;
            const tone =
              item.status === "submitted"
                ? "success"
                : item.status === "paused-captcha"
                  ? "warning"
                  : item.status === "skipped"
                    ? "neutral"
                    : "info";
            const statusLabel =
              item.status === "paused-captcha"
                ? "Paused · Check"
                : item.status === "submitted"
                  ? "Submitted"
                  : item.status === "skipped"
                    ? "Skipped"
                    : "Queued";
            return (
              <div
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={`cursor-pointer p-3.5 transition-colors ${
                  selected ? "bg-subtle" : "hover:bg-subtle/50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-ink truncate">
                      {item.role}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">
                      {item.company} · {item.location}
                    </div>
                  </div>
                  <StatusBadge label={statusLabel} tone={tone} />
                </div>
                <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-muted">
                  <span>
                    {item.platform === "linkedin-easy-apply"
                      ? "LinkedIn Easy Apply"
                      : "Unstop"}
                  </span>
                  <span>
                    {item.matchScore}% match · {item.updatedAt}
                  </span>
                </div>
              </div>
            );
          })}
        </Panel>

        {/* Right Detail Workbench */}
        {activeApp && (
          <div className="lg:col-span-7 space-y-4">
            {activeApp.status === "paused-captcha" && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="flex-1">
                    <div className="text-[13px] font-semibold text-ink">
                      Human Verification Checkpoint Detected
                    </div>
                    <p className="mt-1 text-[12px] text-muted">
                      {activeApp.pauseReason} Cadence pauses automatically on
                      CAPTCHAs/2FA so your account stays safe. Solve it in your
                      open browser window, then resume below.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => resumePausedApplication(activeApp.id)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verification Done — Resume & Submit
                      </button>
                      <button
                        onClick={() => skipApplication(activeApp.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        Skip Role
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <Panel className="p-4 space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">
                    {activeApp.role}
                  </h2>
                  <p className="text-[12px] text-muted">
                    {activeApp.company} · {activeApp.stipend} ·{" "}
                    <span className="font-mono">{activeApp.location}</span>
                  </p>
                </div>
                <span className="font-mono text-[12px] text-muted">
                  Match: <strong className="text-ink">{activeApp.matchScore}%</strong>
                </span>
              </div>

              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Pre-Filled Screening Questions (SLM)
                </div>
                <p className="mt-0.5 text-[12px] text-muted">
                  Edit any response before Copilot submits the Easy Apply / Unstop form.
                </p>

                <div className="mt-3 space-y-3">
                  {activeApp.screeningQuestions.map((q, idx) => (
                    <div
                      key={idx}
                      className="rounded-md border border-line bg-canvas p-3 space-y-1.5"
                    >
                      <label className="block text-[12px] font-medium text-ink">
                        {q.question}
                      </label>
                      <input
                        value={q.generatedAnswer}
                        onChange={(e) =>
                          updateScreeningAnswer(activeApp.id, idx, e.target.value)
                        }
                        className="w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}
