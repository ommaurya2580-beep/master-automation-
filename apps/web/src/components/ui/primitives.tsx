"use client";

import React from "react";
import { RepoDiffLine } from "@/lib/types";

export function Panel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg border border-line bg-surface ${className}`}
    >
      {children}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && (
          <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "border-line bg-subtle text-muted",
  success:
    "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  danger:
    "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
  info: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-zinc-400",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  info: "bg-sky-500",
};

export function StatusBadge({
  label,
  tone = "neutral",
  dot = true,
}: {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
}) {
  return (
    <span
      className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-tight ${TONE_CLASSES[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[tone]}`} />}
      {label}
    </span>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || "Toggle"}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
        checked
          ? "border-emerald-600 bg-emerald-600"
          : "border-line-strong bg-subtle"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
          checked ? "translate-x-4" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function MetricTile({
  label,
  value,
  meta,
  trend,
}: {
  label: string;
  value: string | number;
  meta: string;
  trend?: string;
}) {
  return (
    <Panel className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-muted">{label}</span>
        {trend && (
          <span className="font-mono text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400">
            {trend}
          </span>
        )}
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-ink">
        {value}
      </div>
      <div className="mt-1 text-[12px] text-muted">{meta}</div>
    </Panel>
  );
}

export function CodeDiffViewer({
  filePath,
  lines,
}: {
  filePath: string;
  lines: RepoDiffLine[];
}) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-canvas">
      <div className="flex items-center justify-between border-b border-line bg-subtle px-3 py-1.5">
        <span className="font-mono text-[11px] text-ink">{filePath}</span>
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
          Unified Diff
        </span>
      </div>
      <div className="overflow-x-auto py-1 font-mono text-[12px] leading-5">
        {lines.map((line, idx) => {
          const rowTone =
            line.type === "added"
              ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
              : line.type === "removed"
                ? "bg-rose-500/10 text-rose-800 dark:text-rose-300"
                : "text-muted";
          const prefix =
            line.type === "added" ? "+" : line.type === "removed" ? "-" : " ";
          return (
            <div key={idx} className={`flex px-3 ${rowTone}`}>
              <span className="w-8 shrink-0 select-none text-right pr-2 opacity-50 tabular-nums">
                {line.lineNumberOld ?? ""}
              </span>
              <span className="w-8 shrink-0 select-none text-right pr-2 opacity-50 tabular-nums">
                {line.lineNumberNew ?? ""}
              </span>
              <span className="w-4 shrink-0 select-none font-semibold">{prefix}</span>
              <span className="whitespace-pre">{line.content}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
