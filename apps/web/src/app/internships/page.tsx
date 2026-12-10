"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import {
  Panel,
  SectionHeader,
  StatusBadge,
  ToggleSwitch,
} from "@/components/ui/primitives";
import { JobSource } from "@/lib/types";

const CRAWLER_SOURCES = [
  "Official Career Sites",
  "Startup / YC Portals",
  "Wellfound",
  "LinkedIn",
  "Unstop",
  "Direct HR Feeds",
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

export default function InternshipsStudioPage() {
  const {
    internships,
    roleProfiles,
    addRoleProfile,
    updateRoleResumeFile,
    toggleRoleProfile,
    assignJobResume,
    discoverInternships,
    updateEmailDraft,
    sendTailoredMail,
    sendAllQueuedMails,
    autoSendDailyMail,
    setAutoSendDailyMail,
    dailyMailCap,
    setDailyMailCap,
    gmailStatus,
    mailSettings,
    mailRuns,
    refreshGmailToken,
    connectGmailOAuth,
    connectGmailSmtp,
    disconnectGmail,
    sendGmailTest,
    updateMailSettings,
    refreshMailRuns,
  } = useApp();

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"All" | JobSource>("All");
  const [selectedId, setSelectedId] = useState<string>(internships[0]?.id ?? "");
  const [activeTab, setActiveTab] = useState<"email" | "resume" | "jd">("email");

  // Gmail Sender connection state (Phase M1)
  const [showSmtpForm, setShowSmtpForm] = useState(false);
  const [gmailEmailInput, setGmailEmailInput] = useState("");
  const [gmailAppPassInput, setGmailAppPassInput] = useState("");
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [refreshingGmail, setRefreshingGmail] = useState(false);
  const [gmailFormError, setGmailFormError] = useState<string | null>(null);
  const [sendingTestMail, setSendingTestMail] = useState(false);
  const [newMailTime, setNewMailTime] = useState("");
  const [refreshingRuns, setRefreshingRuns] = useState(false);

  // Add new role + resume form state
  const [showAddRole, setShowAddRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleKeywords, setNewRoleKeywords] = useState("");
  const [newResumeName, setNewResumeName] = useState("");
  const [newResumeSizeKb, setNewResumeSizeKb] = useState(140);
  const [newResumeBase64, setNewResumeBase64] = useState<string | undefined>(undefined);
  const [customCareerUrl, setCustomCareerUrl] = useState("");

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Failed to read PDF"));
      reader.readAsDataURL(file);
    });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return internships.filter((j) => {
      const matchesSource = sourceFilter === "All" || j.source === sourceFilter;
      const matchesQuery =
        !q ||
        j.role.toLowerCase().includes(q) ||
        j.company.toLowerCase().includes(q) ||
        j.attachedResumeName.toLowerCase().includes(q) ||
        j.techStack.some((t) => t.toLowerCase().includes(q));
      return matchesSource && matchesQuery;
    });
  }, [internships, query, sourceFilter]);

  const activeJob = useMemo(
    () => internships.find((j) => j.id === selectedId) ?? filtered[0] ?? internships[0],
    [filtered, internships, selectedId]
  );

  const sentCount = useMemo(
    () => internships.filter((j) => j.mailStatus === "sent").length,
    [internships]
  );

  const queuedCount = useMemo(
    () => internships.filter((j) => j.mailStatus !== "sent").length,
    [internships]
  );

  const handleCreateRole = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    const keywords = newRoleKeywords
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const fileName =
      newResumeName.trim() ||
      `Om_Maurya_${newRoleName.trim().replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;
    addRoleProfile(
      newRoleName.trim(),
      keywords.length > 0 ? keywords : ["Internship", "Engineering"],
      fileName,
      newResumeSizeKb,
      newResumeBase64
    );
    setNewRoleName("");
    setNewRoleKeywords("");
    setNewResumeName("");
    setNewResumeBase64(undefined);
    setShowAddRole(false);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Multi-Role Internships, Resumes & Daily Mail"
        subtitle="Configure target roles with dedicated PDF resumes; crawl startups, official sites & platforms daily to auto-mail matched roles."
        actions={
          <>
            <button
              onClick={() => discoverInternships()}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Crawl Platforms & Build List
            </button>
            <button
              onClick={sendAllQueuedMails}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
            >
              <Send className="h-3.5 w-3.5" />
              Send Daily Batch ({queuedCount})
            </button>
          </>
        }
      />

      {/* Step 0: Gmail Sender Connection Hub (Phase M1) */}
      <Panel className="no-print p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 ${
                  gmailStatus.connected ? "text-emerald-500" : "text-muted"
                }`}
              />
              <h2 className="text-[14px] font-semibold text-ink">
                Gmail Sender Account
              </h2>
              <StatusBadge
                label={
                  gmailStatus.status === "revoked"
                    ? "OAuth Revoked · Reconnect"
                    : gmailStatus.connected
                      ? `Active · ${gmailStatus.mode === "oauth2" ? "Gmail REST API (OAuth2)" : "Optional SMTP Adapter"}`
                      : gmailStatus.status === "disconnected"
                        ? "Disconnected"
                        : "Not Connected"
                }
                tone={
                  gmailStatus.status === "revoked"
                    ? "danger"
                    : gmailStatus.connected
                      ? "success"
                      : "warning"
                }
              />
              {gmailStatus.email && (
                <span className="rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink">
                  {gmailStatus.email}
                </span>
              )}
              {gmailStatus.tokenExpiresAt && gmailStatus.connected && (
                <span className="rounded border border-line bg-subtle px-2 py-0.5 font-mono text-[10px] text-muted">
                  Token expires {formatRunTimestamp(gmailStatus.tokenExpiresAt)}
                </span>
              )}
            </div>
            <p className="text-[12px] text-muted">
              {gmailStatus.status === "revoked"
                ? gmailStatus.lastError ||
                  "Gmail OAuth permission was revoked or expired. Reconnect Google OAuth2 to resume sending."
                : gmailStatus.connected
                  ? "Encrypted tokens stored with AES-256-GCM in Auth Vault (:8001). Automatic OAuth2 refresh enabled."
                  : "Primary: Connect with Google OAuth 2.0 (minimum gmail.send + email scope). Optional SMTP adapter also supported."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => connectGmailOAuth()}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
              title={
                gmailStatus.oauthConfigured
                  ? "Authorize via Google OAuth 2.0 (Primary Gmail REST API)"
                  : "Set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET on server to enable OAuth2"
              }
            >
              <Mail className="h-3.5 w-3.5" />
              {gmailStatus.status === "revoked" || gmailStatus.status === "disconnected"
                ? "Reconnect Gmail (OAuth2)"
                : gmailStatus.connected && gmailStatus.mode === "oauth2"
                  ? "Re-authorize OAuth2"
                  : "Connect Gmail (Google OAuth2)"}
            </button>

            {gmailStatus.connected && (
              <>
                <button
                  type="button"
                  disabled={refreshingGmail}
                  onClick={async () => {
                    setRefreshingGmail(true);
                    try {
                      await refreshGmailToken();
                    } finally {
                      setRefreshingGmail(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
                >
                  {refreshingGmail ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Check / Refresh
                </button>
                <button
                  type="button"
                  disabled={sendingTestMail}
                  onClick={async () => {
                    setSendingTestMail(true);
                    try {
                      await sendGmailTest();
                    } finally {
                      setSendingTestMail(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
                >
                  {sendingTestMail ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {sendingTestMail ? "Sending..." : "Send Test Email"}
                </button>
                <button
                  type="button"
                  onClick={() => disconnectGmail()}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] text-muted hover:text-rose-600"
                >
                  Disconnect
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setShowSmtpForm((prev) => !prev);
                setGmailFormError(null);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-muted hover:text-ink"
            >
              Optional: SMTP Adapter
            </button>
          </div>
        </div>

        {showSmtpForm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setGmailFormError(null);
              setConnectingGmail(true);
              try {
                const res = await connectGmailSmtp(
                  gmailEmailInput,
                  gmailAppPassInput
                );
                if (res.ok) {
                  setGmailAppPassInput("");
                  setShowSmtpForm(false);
                } else {
                  setGmailFormError(res.error || "Verification failed");
                }
              } finally {
                setConnectingGmail(false);
              }
            }}
            className="rounded-md border border-line bg-canvas p-3.5 space-y-3"
          >
            <div className="text-[11px] text-muted">
              <strong className="text-ink">3-Step Setup:</strong> Google Account &rarr;{" "}
              <span className="font-mono">Security</span> &rarr; Turn ON{" "}
              <span className="font-mono">2-Step Verification</span> &rarr; Search{" "}
              <span className="font-mono">App passwords</span>, generate a 16-digit password, and paste below.
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-muted">
                  Gmail Address
                </label>
                <input
                  type="email"
                  required
                  value={gmailEmailInput}
                  onChange={(e) => setGmailEmailInput(e.target.value)}
                  placeholder="you@gmail.com"
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-muted">
                  16-Digit Google App Password
                </label>
                <input
                  type="password"
                  required
                  value={gmailAppPassInput}
                  onChange={(e) => setGmailAppPassInput(e.target.value)}
                  placeholder="abcd efgh ijkl mnop"
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div className="sm:col-span-2 flex gap-2">
                <button
                  type="submit"
                  disabled={connectingGmail}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
                >
                  {connectingGmail ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  {connectingGmail ? "Verifying..." : "Verify & Save"}
                </button>
              </div>
            </div>
            {gmailFormError && (
              <p className="text-[12px] text-rose-600 dark:text-rose-400">
                {gmailFormError}
              </p>
            )}
          </form>
        )}
      </Panel>

      {/* Step 1: User Role Profiles & Dedicated Resumes */}
      <Panel className="no-print p-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">
              Target Roles & Dedicated Resume Vault ({roleProfiles.length})
            </h2>
            <p className="text-[12px] text-muted">
              Each role carries its own PDF resume. Discovered internships automatically attach the matching role&apos;s resume and tailor the email pitch.
            </p>
          </div>
          <button
            onClick={() => setShowAddRole((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Role + Resume
          </button>
        </div>

        {showAddRole && (
          <form
            onSubmit={handleCreateRole}
            className="grid grid-cols-1 gap-3 rounded-md border border-line bg-canvas p-3.5 sm:grid-cols-12"
          >
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-muted">
                Target Role Name
              </label>
              <input
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="e.g. DevOps / Cloud Intern"
                required
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-muted">
                Match Keywords (comma-separated)
              </label>
              <input
                value={newRoleKeywords}
                onChange={(e) => setNewRoleKeywords(e.target.value)}
                placeholder="Docker, Kubernetes, AWS, CI/CD"
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-4 flex flex-col justify-between gap-2">
              <label className="block text-[11px] font-medium text-muted">
                Upload Role Resume (.pdf)
              </label>
              <div className="flex items-center gap-2">
                <label className="flex-1 cursor-pointer truncate rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-muted hover:text-ink">
                  {newResumeName || "Choose PDF file..."}
                  <input
                    type="file"
                    accept=".pdf"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        setNewResumeName(file.name);
                        setNewResumeSizeKb(Math.max(12, Math.round(file.size / 1024)));
                        const b64 = await readFileAsBase64(file);
                        setNewResumeBase64(b64);
                      }
                    }}
                  />
                </label>
                <button
                  type="submit"
                  className="shrink-0 rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
                >
                  Save Role
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {roleProfiles.map((rp) => (
            <div
              key={rp.id}
              className="rounded-md border border-line bg-canvas p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-ink">
                    {rp.roleName}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                    {rp.keywords.slice(0, 4).join(" · ")}
                  </div>
                </div>
                <ToggleSwitch
                  checked={rp.enabled}
                  onChange={() => toggleRoleProfile(rp.id)}
                  label={`Toggle ${rp.roleName}`}
                />
              </div>

              <div className="flex items-center justify-between gap-2 rounded border border-line bg-surface px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  <span className="truncate font-mono text-[11px] text-ink">
                    {rp.resumeFileName}
                  </span>
                </div>
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted hover:text-ink">
                  <Upload className="h-2.5 w-2.5" />
                  Replace
                  <input
                    type="file"
                    accept=".pdf"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const b64 = await readFileAsBase64(file);
                        updateRoleResumeFile(
                          rp.id,
                          file.name,
                          Math.max(12, Math.round(file.size / 1024)),
                          b64
                        );
                      }
                    }}
                  />
                </label>
              </div>
              <div className="flex items-center justify-between font-mono text-[10px] text-muted">
                <span>{rp.resumeSizeKb} KB PDF</span>
                <span>{rp.resumeUpdatedAt}</span>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Step 2: Daily Crawler Sources & Custom Official Site Scan */}
      <Panel className="no-print p-3.5 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink">
              <Globe className="h-3.5 w-3.5 text-emerald-500" />
              Daily Crawler Scope:
            </span>
            {CRAWLER_SOURCES.map((src) => (
              <span
                key={src}
                className="rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[10px] text-muted"
              >
                {src}
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[12px] shrink-0">
            <div className="flex items-center gap-2">
              <ToggleSwitch
                checked={autoSendDailyMail}
                onChange={() => setAutoSendDailyMail(!autoSendDailyMail)}
                label="Auto-Send Daily Mail"
              />
              <span className="font-medium text-ink">
                {autoSendDailyMail ? "Auto-Send Active" : "Approval Queue"}
              </span>
            </div>

            <select
              value={mailSettings.scheduleMode}
              onChange={(e) =>
                void updateMailSettings({
                  scheduleMode: e.target.value === "per-role" ? "per-role" : "global",
                })
              }
              className="rounded border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink outline-none"
            >
              <option value="global">Global Daily Time</option>
              <option value="per-role">Per-Role Batch Times</option>
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-muted">Cap:</span>
              <select
                value={dailyMailCap}
                onChange={(e) => setDailyMailCap(Number(e.target.value))}
                className="rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink outline-none"
              >
                <option value={10}>10 / day</option>
                <option value={15}>15 / day</option>
                <option value={20}>20 / day</option>
                <option value={25}>25 / day</option>
                <option value={50}>50 / day</option>
              </select>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-muted">
              Sent: <strong className="text-ink">{sentCount}/{dailyMailCap}</strong>
            </span>
          </div>
        </div>

        {/* Persisted Daily Send Times (PostgreSQL mail_automation_settings) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
              <Clock className="h-3 w-3" />
              Scheduled Daily Times:
            </span>
            {(mailSettings.globalScheduleTimes || ["09:30"]).map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink"
              >
                {formatTime12h(t)}
                {(mailSettings.globalScheduleTimes || []).length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      void updateMailSettings({
                        globalScheduleTimes: mailSettings.globalScheduleTimes.filter(
                          (x) => x !== t
                        ),
                      })
                    }
                    className="text-muted hover:text-ink"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="time"
              value={newMailTime}
              onChange={(e) => setNewMailTime(e.target.value)}
              className="rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink outline-none dark:[color-scheme:dark]"
            />
            <button
              type="button"
              onClick={() => {
                if (!newMailTime) return;
                const next = Array.from(
                  new Set([...(mailSettings.globalScheduleTimes || []), newMailTime])
                );
                void updateMailSettings({ globalScheduleTimes: next });
                setNewMailTime("");
              }}
              className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
            >
              + Add Time
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (customCareerUrl.trim()) {
              discoverInternships(customCareerUrl.trim());
              setCustomCareerUrl("");
            }
          }}
          className="flex flex-col gap-2 border-t border-line pt-2.5 sm:flex-row sm:items-center"
        >
          <input
            type="url"
            value={customCareerUrl}
            onChange={(e) => setCustomCareerUrl(e.target.value)}
            placeholder="Paste any official startup /careers URL to crawl & auto-match role..."
            className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
          />
          <button
            type="submit"
            className="shrink-0 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
          >
            Crawl Career URL
          </button>
        </form>
      </Panel>

      {/* Step 3: Daily Discovered List + Role Mail Workbench */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left List */}
        <div className="no-print lg:col-span-5 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by role, company, or resume..."
                className="w-full rounded-md border border-line bg-surface pl-8 pr-3 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as "All" | JobSource)}
              className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none"
            >
              <option value="All">All Sources</option>
              <option value="Startup Career">Startup Career</option>
              <option value="Official Site">Official Site</option>
              <option value="Wellfound">Wellfound</option>
              <option value="LinkedIn">LinkedIn</option>
              <option value="Unstop">Unstop</option>
              <option value="Direct HR">Direct HR</option>
            </select>
          </div>

          <Panel className="divide-y divide-line overflow-hidden">
            {filtered.map((job) => {
              const selected = activeJob?.id === job.id;
              return (
                <div
                  key={job.id}
                  onClick={() => setSelectedId(job.id)}
                  className={`cursor-pointer p-3.5 transition-colors ${
                    selected ? "bg-subtle" : "hover:bg-subtle/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink leading-snug">
                        {job.role}
                      </div>
                      <div className="mt-0.5 text-[12px] text-muted">
                        {job.company} · {job.location}
                      </div>
                    </div>
                    <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                      {job.matchScore}%
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-1.5 rounded border border-line bg-canvas px-2 py-1">
                    <Paperclip className="h-3 w-3 shrink-0 text-muted" />
                    <span className="truncate font-mono text-[10px] text-ink">
                      {job.attachedResumeName}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <StatusBadge
                        label={
                          job.mailStatus === "sent"
                            ? "Mail Sent"
                            : job.mailStatus === "queued"
                              ? "Queued"
                              : "Drafted"
                        }
                        tone={
                          job.mailStatus === "sent"
                            ? "success"
                            : job.mailStatus === "queued"
                              ? "info"
                              : "neutral"
                        }
                      />
                      <span className="font-mono text-[10px] text-muted">
                        {job.source}
                      </span>
                    </div>
                    <span className="font-mono text-muted">
                      {job.stipend} · {job.postedAgo}
                    </span>
                  </div>
                </div>
              );
            })}
          </Panel>
        </div>

        {/* Right Studio */}
        {activeJob && (
          <div className="lg:col-span-7 space-y-4">
            <Panel className="p-4">
              <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-3">
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold text-ink">
                    {activeJob.role}
                  </h2>
                  <p className="text-[12px] text-muted">
                    {activeJob.company} · {activeJob.recipientEmail} ·{" "}
                    <span className="font-mono">{activeJob.source}</span>
                  </p>
                </div>

                {/* Tab Switcher */}
                <div className="flex shrink-0 items-center rounded-md border border-line bg-canvas p-0.5 text-[12px]">
                  <button
                    onClick={() => setActiveTab("email")}
                    className={`inline-flex whitespace-nowrap items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                      activeTab === "email"
                        ? "bg-surface text-ink shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Role Mail & PDF
                  </button>
                  <button
                    onClick={() => setActiveTab("resume")}
                    className={`inline-flex whitespace-nowrap items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                      activeTab === "resume"
                        ? "bg-surface text-ink shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Resume Match
                  </button>
                  <button
                    onClick={() => setActiveTab("jd")}
                    className={`inline-flex whitespace-nowrap items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                      activeTab === "jd"
                        ? "bg-surface text-ink shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Crawled JD
                  </button>
                </div>
              </div>

              {/* TAB 1: Role-Matched Cold Email + Uploaded Resume Selector */}
              {activeTab === "email" && (
                <div className="mt-4 space-y-3">
                  {/* Role Resume Selector Bar */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border border-line bg-canvas px-3 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-muted">
                          Auto-Attached Role Resume
                        </div>
                        <div className="truncate font-mono text-[12px] font-medium text-ink">
                          {activeJob.attachedResumeName}
                        </div>
                      </div>
                    </div>
                    <select
                      value={activeJob.matchedRoleId}
                      onChange={(e) => assignJobResume(activeJob.id, e.target.value)}
                      className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] text-ink outline-none"
                    >
                      {roleProfiles.map((rp) => (
                        <option key={rp.id} value={rp.id}>
                          Use: {rp.roleName} ({rp.resumeFileName})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-muted">
                      Recipient HR / Careers Email
                    </label>
                    <input
                      readOnly
                      value={activeJob.recipientEmail}
                      className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-[12px] text-muted"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-muted">
                      Subject Line
                    </label>
                    <input
                      value={activeJob.emailDraft.subject}
                      onChange={(e) =>
                        updateEmailDraft(
                          activeJob.id,
                          e.target.value,
                          activeJob.emailDraft.body
                        )
                      }
                      className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-muted">
                      Role-Tailored Email Body (SLM)
                    </label>
                    <textarea
                      rows={9}
                      value={activeJob.emailDraft.body}
                      onChange={(e) =>
                        updateEmailDraft(
                          activeJob.id,
                          activeJob.emailDraft.subject,
                          e.target.value
                        )
                      }
                      className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] leading-relaxed text-ink outline-none focus:border-ink"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[11px] text-muted">
                      Source: {activeJob.sourceUrl}
                    </span>
                    <button
                      onClick={() => sendTailoredMail(activeJob.id)}
                      disabled={activeJob.mailStatus === "sent"}
                      className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {activeJob.mailStatus === "sent"
                        ? "Already Dispatched"
                        : "Send Mail + Role Resume"}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: Role Resume Alignment */}
              {activeTab === "resume" && (
                <div className="mt-4 space-y-4">
                  <div className="rounded-md border border-line bg-canvas p-3.5 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-muted">
                        Bound PDF Resume
                      </div>
                      <div className="mt-0.5 font-mono text-[13px] font-semibold text-ink">
                        {activeJob.attachedResumeName}
                      </div>
                    </div>
                    <StatusBadge
                      label={`ATS Fit ${activeJob.tailoredResume.atsScore}/100`}
                      tone="success"
                    />
                  </div>

                  <div className="rounded-md border border-line bg-white p-5 text-zinc-900 space-y-3">
                    <div className="border-b border-zinc-200 pb-2.5">
                      <div className="text-base font-bold text-zinc-950">
                        Om Maurya — {activeJob.tailoredResume.headline}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-500">
                        om.maurya@cadence.dev · github.com/om-maurya
                      </div>
                    </div>
                    <p className="text-[12px] leading-relaxed text-zinc-800">
                      {activeJob.tailoredResume.targetSummary}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeJob.tailoredResume.highlightedSkills.map((sk) => (
                        <span
                          key={sk}
                          className="rounded border border-zinc-300 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-800"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: Crawled JD Breakdown */}
              {activeTab === "jd" && (
                <div className="mt-4 space-y-4">
                  <div className="rounded-md border border-line bg-canvas p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Crawled Job Description
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted">
                        <ExternalLink className="h-3 w-3" />
                        {activeJob.sourceUrl}
                      </span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-ink">
                      {activeJob.jdSummary}
                    </p>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                      Extracted Role Stack
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {activeJob.techStack.map((t) => (
                        <StatusBadge key={t} label={t} tone="info" />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </Panel>
          </div>
        )}
      </div>

      {/* Step 4: Mail Execution Audit History (PostgreSQL mail_runs) */}
      <Panel className="no-print overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">
              Mail Delivery &amp; Execution History
            </h2>
            <p className="text-[12px] text-muted">
              Live Gmail test &amp; role application dispatches saved per account in PostgreSQL
            </p>
          </div>
          <button
            type="button"
            disabled={refreshingRuns}
            onClick={async () => {
              setRefreshingRuns(true);
              try {
                await refreshMailRuns();
              } finally {
                setRefreshingRuns(false);
              }
            }}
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

        {mailRuns.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-muted">
            No emails dispatched yet. Connect Gmail above and click{" "}
            <strong className="font-medium text-ink">Send Test Email</strong> or dispatch any queued role application.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {mailRuns.slice(0, 15).map((run) => {
              const tone =
                run.status === "sent"
                  ? "success"
                  : run.status === "error"
                    ? "danger"
                    : "warning";
              const triggerLabel =
                run.triggerSource === "test-self"
                  ? "Test Email"
                  : run.triggerSource === "manual-batch"
                    ? "Batch Send"
                    : run.triggerSource === "scheduled-cron"
                      ? "24x7 Cron"
                      : "Manual Send";
              return (
                <div
                  key={run.id}
                  className="flex flex-col gap-2 px-4 py-3 text-[12px] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        tone={tone}
                        label={run.status === "sent" ? "Sent" : run.status === "error" ? "Error" : "Skipped"}
                      />
                      <span className="font-medium text-ink">{run.company}</span>
                      {run.roleName && (
                        <span className="rounded border border-line bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted">
                          {run.roleName}
                        </span>
                      )}
                      <span className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-muted">
                        {triggerLabel}
                        {run.deliveryMode ? ` · ${run.deliveryMode}` : ""}
                      </span>
                    </div>
                    <p
                      className={`text-[12px] ${
                        run.status === "error"
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-muted"
                      }`}
                    >
                      To: <span className="font-mono text-ink">{run.recipientEmail || "—"}</span>
                      {run.attachedResume ? ` · Attachment: ${run.attachedResume}` : ""}
                      {run.errorMessage ? ` · ${run.errorMessage}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted">
                    {formatRunTimestamp(run.createdAt)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
