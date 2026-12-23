"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  LogOut,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  Panel,
  SectionHeader,
  StatusBadge,
} from "@/components/ui/primitives";

const STANDALONE_API_BASE =
  process.env.NEXT_PUBLIC_LINKEDIN_API_URL ||
  "https://linkedin-auto-api-9p2y.onrender.com";

const TOKEN_STORAGE_KEY = "li_standalone_jwt";

interface CopilotUser {
  id: string;
  email: string;
  name: string;
  extensionStatus: "DISCONNECTED" | "CONNECTED" | "PAUSED_CAPTCHA";
  extensionLastSeenAt?: string | null;
}

interface CopilotProfile {
  fullName: string;
  email: string;
  phone: string;
  currentCity: string;
  linkedinUrl: string;
  githubUrl: string;
  college: string;
  graduationYear: number | null;
  cgpa: string;
  skills: string[];
  noticePeriodDays: number;
}

interface CopilotResume {
  id: string;
  roleLabel: string;
  fileName: string;
  keywords: string[];
  isDefault: boolean;
}

interface CopilotAnswer {
  id: string;
  questionPattern: string;
  answerValue: string;
}

interface CopilotSchedule {
  id: string;
  name: string;
  platform: "LINKEDIN" | "UNSTOP" | "BOTH";
  roleKeywords: string[];
  locations: string[];
  scheduleTimesIst: string[];
  dailyApplyLimit: number;
  mode: "ASSISTED" | "AUTO" | "PAUSED";
  enabled: boolean;
  lastRunSlot?: string | null;
}

interface CopilotJob {
  id: string;
  platform: "LINKEDIN" | "UNSTOP";
  linkedinJobId: string;
  title: string;
  company: string;
  location: string;
  applyType: "EASY_APPLY" | "EXTERNAL";
  jobUrl: string;
  matchScore: number;
  matchedResumeName: string | null;
  status: string;
  missingQuestions: string[];
}

interface CopilotApplication {
  id: string;
  platform: "LINKEDIN" | "UNSTOP";
  title: string;
  company: string;
  resumeName: string | null;
  status: string;
  appliedAt: string;
}

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export default function ApplyCopilotPage() {
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<CopilotUser | null>(null);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [runningSearch, setRunningSearch] = useState(false);

  const [pairingToken, setPairingToken] = useState("");
  const [activeTab, setActiveTab] = useState<
    "schedules" | "profile" | "answers" | "jobs" | "apps"
  >("schedules");
  const [platformFilter, setPlatformFilter] = useState<"ALL" | "LINKEDIN" | "UNSTOP">("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const [schedules, setSchedules] = useState<CopilotSchedule[]>([]);
  const [resumes, setResumes] = useState<CopilotResume[]>([]);
  const [answers, setAnswers] = useState<CopilotAnswer[]>([]);
  const [jobs, setJobs] = useState<CopilotJob[]>([]);
  const [applications, setApplications] = useState<CopilotApplication[]>([]);
  const [todayApplied, setTodayApplied] = useState(0);

  // Schedule builder form
  const [schName, setSchName] = useState("");
  const [schPlatform, setSchPlatform] = useState<"BOTH" | "LINKEDIN" | "UNSTOP">("BOTH");
  const [schRoles, setSchRoles] = useState("Backend Developer Intern, AI Engineer Intern");
  const [schLocs, setSchLocs] = useState("Noida, Delhi NCR, Remote");
  const [schTimesList, setSchTimesList] = useState<string[]>(["10:00", "18:00"]);
  const [newTimeInput, setNewTimeInput] = useState("21:00");
  const [schLimit, setSchLimit] = useState(15);
  const [schMode, setSchMode] = useState<"ASSISTED" | "AUTO" | "PAUSED">("ASSISTED");

  // Profile form
  const [profName, setProfName] = useState("");
  const [profEmail, setProfEmail] = useState("");
  const [profPhone, setProfPhone] = useState("");
  const [profCity, setProfCity] = useState("");
  const [profLinkedin, setProfLinkedin] = useState("");
  const [profGithub, setProfGithub] = useState("");
  const [profCollege, setProfCollege] = useState("");
  const [profGradYear, setProfGradYear] = useState("");
  const [profCgpa, setProfCgpa] = useState("");
  const [profNotice, setProfNotice] = useState("0");
  const [profSkills, setProfSkills] = useState("");

  // Resume + Answer forms
  const [resRole, setResRole] = useState("");
  const [resFile, setResFile] = useState("");
  const [resKeywords, setResKeywords] = useState("");
  const [ansPattern, setAnsPattern] = useState("");
  const [ansValue, setAnsValue] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [extBridgeStatus, setExtBridgeStatus] = useState<string>("");

  const apiFetch = useCallback(
    async <T,>(path: string, init?: RequestInit, overrideToken?: string): Promise<T> => {
      const auth = overrideToken ?? token;
      const headers: Record<string, string> = {
        ...(init?.headers as Record<string, string> | undefined),
      };
      if (auth) headers.Authorization = `Bearer ${auth}`;
      if (init?.body && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      const res = await fetch(`${STANDALONE_API_BASE}${path}`, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
      }
      return data as T;
    },
    [token]
  );

  const hydrate = useCallback(
    async (overrideToken?: string, silent?: boolean) => {
      const activeToken = overrideToken ?? token;
      if (!activeToken) return;
      try {
        const me = await apiFetch<CopilotUser>("/api/auth/me", undefined, activeToken);
        setToken(activeToken);
        setUser(me);
        const [profRes, resRes, ansRes, schRes, jobRes, appRes] = await Promise.all([
          apiFetch<{ profile: CopilotProfile | null }>("/api/profile", undefined, activeToken),
          apiFetch<{ resumes: CopilotResume[] }>("/api/resumes", undefined, activeToken),
          apiFetch<{ answers: CopilotAnswer[] }>("/api/answers", undefined, activeToken),
          apiFetch<{ schedules: CopilotSchedule[] }>("/api/schedules", undefined, activeToken),
          apiFetch<{ jobs: CopilotJob[]; todayApplied: number }>("/api/jobs", undefined, activeToken),
          apiFetch<{ applications: CopilotApplication[] }>("/api/applications", undefined, activeToken),
        ]);
        if (profRes.profile && !silent) {
          const p = profRes.profile;
          setProfName(p.fullName || "");
          setProfEmail(p.email || "");
          setProfPhone(p.phone || "");
          setProfCity(p.currentCity || "");
          setProfLinkedin(p.linkedinUrl || "");
          setProfGithub(p.githubUrl || "");
          setProfCollege(p.college || "");
          setProfGradYear(p.graduationYear ? String(p.graduationYear) : "");
          setProfCgpa(p.cgpa || "");
          setProfNotice(String(p.noticePeriodDays ?? 0));
          setProfSkills((p.skills || []).join(", "));
        }
        setResumes(resRes.resumes || []);
        setAnswers(ansRes.answers || []);
        setSchedules(schRes.schedules || []);
        setJobs(jobRes.jobs || []);
        setTodayApplied(jobRes.todayApplied || 0);
        setApplications(appRes.applications || []);
      } catch {
        if (!silent) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken("");
          setUser(null);
        }
      }
    },
    [apiFetch, token]
  );

  useEffect(() => {
    const saved = localStorage.getItem(TOKEN_STORAGE_KEY) || "";
    if (!saved) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void hydrate(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [hydrate]);

  // Listen to Chrome Extension web-bridge status events & ping on mount
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const d = event.data as { source?: string; type?: string; message?: string; lastStatus?: string };
      if (!d || d.source !== "cadence-copilot-ext") return;
      if (d.type === "EXTENSION_PONG" && d.lastStatus) {
        setExtBridgeStatus(d.lastStatus);
      } else if (d.type === "RUN_RESULT" && d.message) {
        setExtBridgeStatus(d.message);
        void hydrate(undefined, true);
      }
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "cadence-copilot-web", type: "PING_EXTENSION" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [hydrate]);

  // Periodic live refresh every 15s while dashboard is open
  useEffect(() => {
    if (!token) return;
    const id = setInterval(() => {
      void hydrate(token, true);
    }, 15_000);
    return () => clearInterval(id);
  }, [token, hydrate]);

  async function handleAuth(mode: "login" | "register") {
    setAuthError("");
    setErrorMsg("");
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: CopilotUser }>(`/api/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify({ email: authEmail.trim(), password: authPassword }),
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      setToken(data.token);
      setUser(data.user);
      await hydrate(data.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken("");
    setUser(null);
    setPairingToken("");
  }

  async function handleGeneratePairing() {
    setBusy(true);
    setErrorMsg("");
    try {
      const res = await apiFetch<{ pairingToken: string }>("/api/pairing/create", {
        method: "POST",
      });
      setPairingToken(res.pairingToken);
      setNoticeMsg("Pairing token generated. Paste it into the Chrome Extension popup and click Connect.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to generate pairing token");
    } finally {
      setBusy(false);
    }
  }

  function addTimeChip() {
    const clean = newTimeInput.trim();
    if (!/^\d{2}:\d{2}$/.test(clean)) return;
    if (!schTimesList.includes(clean)) {
      setSchTimesList([...schTimesList, clean].slice(0, 8));
    }
  }

  function removeTimeChip(t: string) {
    if (schTimesList.length <= 1) return;
    setSchTimesList(schTimesList.filter((item) => item !== t));
  }

  async function handleAddSchedule(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    if (!schName.trim()) {
      setErrorMsg("Please enter a schedule name (e.g. Backend Internships).");
      return;
    }
    const roleKeywords = schRoles.split(",").map((s) => s.trim()).filter(Boolean);
    if (roleKeywords.length === 0) {
      setErrorMsg("Please enter at least one role keyword.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/schedules", {
        method: "POST",
        body: JSON.stringify({
          name: schName.trim(),
          platform: schPlatform,
          roleKeywords,
          locations: schLocs.split(",").map((s) => s.trim()).filter(Boolean),
          scheduleTimesIst: schTimesList,
          dailyApplyLimit: Number(schLimit) || 15,
          mode: schMode,
        }),
      });
      setSchName("");
      setNoticeMsg("Schedule saved to Neon DB. Server runs Unstop automatically & Chrome Extension runs LinkedIn.");
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save schedule");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSchedule(s: CopilotSchedule) {
    setErrorMsg("");
    try {
      const nextEnabled = !s.enabled;
      const nextMode = nextEnabled && s.mode === "PAUSED" ? "ASSISTED" : s.mode;
      await apiFetch(`/api/schedules/${s.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: nextEnabled, mode: nextMode }),
      });
      setNoticeMsg(`${s.name} is now ${nextEnabled ? "ACTIVE" : "PAUSED"}.`);
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update schedule");
    }
  }

  async function handleRunScheduleNow(scheduleId?: string) {
    setRunningSearch(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const endpoint = scheduleId ? `/api/schedules/${scheduleId}/run` : "/api/jobs/run-now";
      const res = await apiFetch<{
        unstopFound: number;
        unstopInserted: number;
        queuedForExtension: boolean;
        errors?: string[];
      }>(endpoint, { method: "POST" });

      // Wake Chrome Extension immediately if installed in this browser
      window.postMessage({ source: "cadence-copilot-web", type: "RUN_DUE_NOW", force: true }, "*");

      const parts = [
        `Unstop live scan: ${res.unstopFound} active roles found (${res.unstopInserted} new saved)`,
      ];
      if (res.queuedForExtension) {
        parts.push("LinkedIn queued for Chrome Extension");
      }
      setNoticeMsg(parts.join(" · ") + ".");
      if (res.errors && res.errors.length > 0) {
        setErrorMsg(res.errors[0]);
      }
      await hydrate(undefined, true);
      if (res.unstopInserted > 0 || res.unstopFound > 0) {
        setActiveTab("jobs");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to trigger search");
    } finally {
      setRunningSearch(false);
    }
  }

  async function handleDeleteSchedule(id: string) {
    setErrorMsg("");
    try {
      await apiFetch(`/api/schedules/${id}`, { method: "DELETE" });
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete schedule");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    try {
      await apiFetch("/api/profile", {
        method: "PUT",
        body: JSON.stringify({
          fullName: profName.trim(),
          email: profEmail.trim(),
          phone: profPhone.trim(),
          currentCity: profCity.trim(),
          linkedinUrl: profLinkedin.trim(),
          githubUrl: profGithub.trim(),
          college: profCollege.trim(),
          graduationYear: Number(profGradYear) || null,
          cgpa: profCgpa.trim(),
          noticePeriodDays: Number(profNotice) || 0,
          skills: profSkills.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setNoticeMsg("Verified candidate profile saved.");
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddResume(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    if (!resRole.trim() || !resFile.trim()) {
      setErrorMsg("Role label and PDF filename are required.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/resumes", {
        method: "POST",
        body: JSON.stringify({
          roleLabel: resRole.trim(),
          fileName: resFile.trim(),
          keywords: resKeywords.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setResRole("");
      setResFile("");
      setResKeywords("");
      setNoticeMsg("Resume mapping added.");
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to add resume mapping");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteResume(id: string) {
    try {
      await apiFetch(`/api/resumes/${id}`, { method: "DELETE" });
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete resume");
    }
  }

  async function handleAddAnswer(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    if (!ansPattern.trim() || !ansValue.trim()) {
      setErrorMsg("Question pattern and verified answer are required.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/answers", {
        method: "POST",
        body: JSON.stringify({
          questionPattern: ansPattern.trim(),
          answerValue: ansValue.trim(),
        }),
      });
      setAnsPattern("");
      setAnsValue("");
      setNoticeMsg("Answer memory saved.");
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save answer");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAnswer(id: string) {
    try {
      await apiFetch(`/api/answers/${id}`, { method: "DELETE" });
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete answer");
    }
  }

  async function handleJobStatusChange(jobId: string, status: "MATCHED" | "SKIPPED" | "APPLIED") {
    try {
      await apiFetch(`/api/jobs/${jobId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await hydrate(undefined, true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update job status");
    }
  }

  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (platformFilter !== "ALL" && j.platform !== platformFilter) return false;
      if (statusFilter !== "ALL" && j.status !== statusFilter) return false;
      return true;
    });
  }, [jobs, platformFilter, statusFilter]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="LinkedIn & Unstop Apply Copilot"
        subtitle="Isolated Neon DB & API (linkedin-auto-api) + Chrome Extension form-filler. Unstop runs on schedule & on-demand; LinkedIn runs via Chrome Extension."
        actions={
          user ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={runningSearch}
                onClick={() => void handleRunScheduleNow()}
                className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
              >
                <Rocket className="h-3.5 w-3.5" />
                {runningSearch ? "Searching..." : "Run Search & Match Now"}
              </button>
              <button
                onClick={() => void hydrate()}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <button
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </div>
          ) : null
        }
      />

      {!user ? (
        <Panel className="mx-auto max-w-md p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-ink" />
            <h2 className="text-[14px] font-semibold text-ink">
              Connect Standalone Copilot Account
            </h2>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            Uses its own isolated server &amp; Neon DB so Cadence GitHub/Gmail automation stays untouched.
          </p>
          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">Email</label>
              <input
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Password (min 6 chars)
              </label>
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••"
                className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink"
              />
            </div>
            {authError ? <p className="text-[12px] text-red-500">{authError}</p> : null}
            <div className="flex gap-2 pt-1">
              <button
                disabled={busy}
                onClick={() => void handleAuth("login")}
                className="flex-1 rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
              >
                Sign In
              </button>
              <button
                disabled={busy}
                onClick={() => void handleAuth("register")}
                className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
              >
                Create Account
              </button>
            </div>
          </div>
        </Panel>
      ) : (
        <>
          {noticeMsg ? (
            <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12px] text-ink">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                {noticeMsg}
              </span>
              <button onClick={() => setNoticeMsg("")} className="text-muted hover:text-ink">
                Dismiss
              </button>
            </div>
          ) : null}

          {errorMsg ? (
            <div className="flex items-center justify-between rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-ink">
              <span className="flex items-center gap-1.5">
                <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                {errorMsg}
              </span>
              <button onClick={() => setErrorMsg("")} className="text-muted hover:text-ink">
                Dismiss
              </button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">LinkedIn + Unstop Bridge</span>
                <StatusBadge
                  label={user.extensionStatus}
                  tone={
                    user.extensionStatus === "CONNECTED"
                      ? "success"
                      : user.extensionStatus === "PAUSED_CAPTCHA"
                      ? "warning"
                      : "danger"
                  }
                />
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">{user.email}</p>
              <p className="mt-1 text-[11px] text-muted">
                {extBridgeStatus ||
                  (user.extensionLastSeenAt
                    ? `Extension seen: ${new Date(user.extensionLastSeenAt).toLocaleTimeString()}`
                    : "Unstop runs server-side automatically; LinkedIn syncs when extension polls.")}
              </p>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Daily Apply Quota</span>
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">
                Applied today: {todayApplied} · Discovered: {jobs.length} · Pause on CAPTCHA/OTP
              </p>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Chrome Extension Token</span>
                <button
                  disabled={busy}
                  onClick={() => void handleGeneratePairing()}
                  className="rounded border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
                >
                  {pairingToken ? "Regenerate" : "Generate Token"}
                </button>
              </div>
              <p className="mt-1.5 break-all font-mono text-[11px] text-muted">
                {pairingToken || "Extension already connected? Keep current token or regenerate to re-pair."}
              </p>
            </Panel>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "schedules" as const, label: `Schedules (${schedules.length})` },
              { id: "profile" as const, label: `Profile & Resumes (${resumes.length})` },
              { id: "answers" as const, label: `Answer Memory (${answers.length})` },
              { id: "jobs" as const, label: `Discovered Jobs (${jobs.length})` },
              { id: "apps" as const, label: `Applications (${applications.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition ${
                  activeTab === t.id
                    ? "bg-ink text-canvas"
                    : "border border-line bg-canvas text-muted hover:text-ink"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === "schedules" ? (
            <Panel className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-ink">
                    Configure LinkedIn &amp; Unstop Search Schedule
                  </h3>
                  <p className="text-[11px] text-muted">
                    At your IST schedule times (or on clicking Run Now), Unstop internships fetch live automatically and LinkedIn runs via your connected Chrome Extension.
                  </p>
                </div>
              </div>

              <form onSubmit={(e) => void handleAddSchedule(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Schedule Name
                  </label>
                  <input
                    value={schName}
                    onChange={(e) => setSchName(e.target.value)}
                    placeholder="e.g. Backend & Fullstack Internships"
                    className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Platforms
                  </label>
                  <select
                    value={schPlatform}
                    onChange={(e) => setSchPlatform(e.target.value as "BOTH" | "LINKEDIN" | "UNSTOP")}
                    className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  >
                    <option value="BOTH">Both (LinkedIn + Unstop)</option>
                    <option value="UNSTOP">Unstop Live API + Extension</option>
                    <option value="LINKEDIN">LinkedIn Extension Only</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Apply Mode
                  </label>
                  <select
                    value={schMode}
                    onChange={(e) => setSchMode(e.target.value as "ASSISTED" | "AUTO" | "PAUSED")}
                    className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  >
                    <option value="ASSISTED">ASSISTED (Pre-fill + 1-click review)</option>
                    <option value="AUTO">AUTO (Guardrailed auto-submit)</option>
                    <option value="PAUSED">PAUSED</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Target Roles (comma-separated)
                  </label>
                  <input
                    value={schRoles}
                    onChange={(e) => setSchRoles(e.target.value)}
                    placeholder="Backend Developer Intern, Full Stack Intern, AI Intern"
                    className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                      Locations
                    </label>
                    <input
                      value={schLocs}
                      onChange={(e) => setSchLocs(e.target.value)}
                      placeholder="Noida, Delhi NCR, Remote"
                      className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                      Cap / Day
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={25}
                      value={schLimit}
                      onChange={(e) => setSchLimit(Number(e.target.value))}
                      className="w-full rounded-md border border-line bg-canvas px-2 py-2 text-[12px] text-ink"
                    />
                  </div>
                </div>

                <div className="md:col-span-3 rounded-md border border-line bg-subtle/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted">
                        <Clock className="h-3.5 w-3.5" />
                        IST Schedule Times:
                      </span>
                      {schTimesList.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1.5 rounded border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink"
                        >
                          {formatTime12h(t)} ({t})
                          {schTimesList.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => removeTimeChip(t)}
                              className="text-muted hover:text-red-500"
                              title="Remove time"
                            >
                              ×
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="time"
                        value={newTimeInput}
                        onChange={(e) => setNewTimeInput(e.target.value)}
                        className="rounded border border-line bg-canvas px-2 py-1 font-mono text-[11px] text-ink"
                      />
                      <button
                        type="button"
                        onClick={addTimeChip}
                        className="rounded border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
                      >
                        + Add Time
                      </button>
                    </div>
                  </div>
                </div>

                <div className="md:col-span-3">
                  <button
                    disabled={busy}
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-md bg-ink px-4 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Save Schedule
                  </button>
                </div>
              </form>

              <div className="mt-5 space-y-2.5">
                {schedules.length === 0 ? (
                  <p className="text-[12px] text-muted">No schedules saved yet. Create one above.</p>
                ) : null}
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-col justify-between gap-3 rounded-md border border-line bg-canvas p-3.5 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-ink">{s.name}</span>
                        <StatusBadge label={s.platform} tone="info" />
                        <StatusBadge
                          label={!s.enabled || s.mode === "PAUSED" ? "PAUSED" : s.mode}
                          tone={!s.enabled || s.mode === "PAUSED" ? "warning" : "success"}
                        />
                        {s.lastRunSlot ? (
                          <span className="font-mono text-[10px] text-muted">
                            Last run: {s.lastRunSlot} IST
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-muted">
                        Roles: {s.roleKeywords.join(", ")} · Locations: {s.locations.join(", ")} · Limit: {s.dailyApplyLimit}/day
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {s.scheduleTimesIst.map((t) => (
                          <span
                            key={t}
                            className="rounded border border-line bg-subtle px-2 py-0.5 font-mono text-[10px] text-ink"
                          >
                            {formatTime12h(t)} IST
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        disabled={runningSearch}
                        onClick={() => void handleRunScheduleNow(s.id)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
                        title="Run discovery right now for this schedule"
                      >
                        <Play className="h-3 w-3" />
                        Run Now
                      </button>
                      <button
                        onClick={() => void handleToggleSchedule(s)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                        title={s.enabled ? "Pause schedule" : "Resume schedule"}
                      >
                        {s.enabled && s.mode !== "PAUSED" ? (
                          <>
                            <Pause className="h-3 w-3" />
                            Pause
                          </>
                        ) : (
                          <>
                            <Play className="h-3 w-3" />
                            Resume
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => void handleDeleteSchedule(s.id)}
                        className="rounded p-1.5 text-muted hover:bg-subtle hover:text-red-500"
                        title="Delete schedule"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {activeTab === "profile" ? (
            <div className="space-y-4">
              <Panel className="p-5">
                <h3 className="text-[14px] font-semibold text-ink">Verified Candidate Profile</h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  Only facts saved here are ever auto-filled into Easy Apply or Unstop forms.
                </p>
                <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Full Name</label>
                    <input value={profName} onChange={(e) => setProfName(e.target.value)} placeholder="Om Maurya" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Email</label>
                    <input value={profEmail} onChange={(e) => setProfEmail(e.target.value)} placeholder="om@example.com" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Phone</label>
                    <input value={profPhone} onChange={(e) => setProfPhone(e.target.value)} placeholder="+91 98..." className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Current City</label>
                    <input value={profCity} onChange={(e) => setProfCity(e.target.value)} placeholder="Noida" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">LinkedIn URL</label>
                    <input value={profLinkedin} onChange={(e) => setProfLinkedin(e.target.value)} placeholder="https://linkedin.com/in/..." className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">GitHub URL</label>
                    <input value={profGithub} onChange={(e) => setProfGithub(e.target.value)} placeholder="https://github.com/..." className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">College / University</label>
                    <input value={profCollege} onChange={(e) => setProfCollege(e.target.value)} placeholder="Institute name" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Graduation Year</label>
                    <input value={profGradYear} onChange={(e) => setProfGradYear(e.target.value)} placeholder="2026" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">CGPA / Percentage</label>
                    <input value={profCgpa} onChange={(e) => setProfCgpa(e.target.value)} placeholder="8.5" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Notice Period (Days)</label>
                    <input value={profNotice} onChange={(e) => setProfNotice(e.target.value)} placeholder="0" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-muted">Skills (comma-separated)</label>
                    <input value={profSkills} onChange={(e) => setProfSkills(e.target.value)} placeholder="Node.js, TypeScript, React, Python, PostgreSQL" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div className="md:col-span-3">
                    <button disabled={busy} type="submit" className="rounded-md bg-ink px-4 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50">
                      Save Profile
                    </button>
                  </div>
                </form>
              </Panel>

              <Panel className="p-5">
                <h3 className="text-[14px] font-semibold text-ink">Role-to-Resume Mapping</h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  Map each target track to its resume label and keywords so every matched job gets scored accurately.
                </p>
                <form onSubmit={(e) => void handleAddResume(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Target Role</label>
                    <input value={resRole} onChange={(e) => setResRole(e.target.value)} placeholder="e.g. Backend Developer Intern" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">PDF Resume Name</label>
                    <input value={resFile} onChange={(e) => setResFile(e.target.value)} placeholder="e.g. Backend_Resume.pdf" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Keywords (comma-separated)</label>
                    <input value={resKeywords} onChange={(e) => setResKeywords(e.target.value)} placeholder="Node.js, PostgreSQL, REST API" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  </div>
                  <div className="md:col-span-3">
                    <button disabled={busy} type="submit" className="rounded-md bg-ink px-4 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50">
                      Add Resume Mapping
                    </button>
                  </div>
                </form>
                <div className="mt-4 space-y-2">
                  {resumes.map((r) => (
                    <div key={r.id} className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2 text-[12px]">
                      <div className="font-mono text-muted">
                        <strong className="text-ink">{r.roleLabel}</strong> → {r.fileName}{" "}
                        {r.keywords.length > 0 ? `(${r.keywords.join(", ")})` : ""}
                      </div>
                      <button
                        onClick={() => void handleDeleteResume(r.id)}
                        className="rounded p-1 text-muted hover:text-red-500"
                        title="Delete resume mapping"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </Panel>
            </div>
          ) : null}

          {activeTab === "answers" ? (
            <Panel className="p-5">
              <h3 className="text-[14px] font-semibold text-ink">Answer Memory Vault (Zero Hallucination)</h3>
              <form onSubmit={(e) => void handleAddAnswer(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">Question Pattern</label>
                  <input value={ansPattern} onChange={(e) => setAnsPattern(e.target.value)} placeholder="e.g. comfortable commuting" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">Verified Answer</label>
                  <input value={ansValue} onChange={(e) => setAnsValue(e.target.value)} placeholder="e.g. Yes" className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                </div>
                <div className="flex items-end">
                  <button disabled={busy} type="submit" className="w-full rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50">
                    Save Answer
                  </button>
                </div>
              </form>
              <div className="mt-4 space-y-2">
                {answers.map((a) => (
                  <div key={a.id} className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2 text-[12px]">
                    <div className="font-mono text-muted">
                      &quot;{a.questionPattern}&quot; → <strong className="text-ink">{a.answerValue}</strong>
                    </div>
                    <button
                      onClick={() => void handleDeleteAnswer(a.id)}
                      className="rounded p-1 text-muted hover:text-red-500"
                      title="Delete answer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {activeTab === "jobs" ? (
            <Panel className="p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-ink">Discovered Jobs List ({filteredJobs.length})</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex gap-1">
                    {(["ALL", "LINKEDIN", "UNSTOP"] as const).map((p) => (
                      <button
                        key={p}
                        onClick={() => setPlatformFilter(p)}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                          platformFilter === p ? "bg-ink text-canvas" : "border border-line text-muted"
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded border border-line bg-canvas px-2 py-1 text-[11px] text-ink"
                  >
                    <option value="ALL">All Status</option>
                    <option value="MATCHED">MATCHED</option>
                    <option value="DISCOVERED">DISCOVERED</option>
                    <option value="APPLIED">APPLIED</option>
                    <option value="SKIPPED">SKIPPED</option>
                  </select>
                </div>
              </div>
              {filteredJobs.length === 0 ? (
                <div className="rounded-md border border-dashed border-line p-6 text-center">
                  <p className="text-[12px] text-muted">
                    No jobs discovered yet matching your filters. Click &quot;Run Search &amp; Match Now&quot; above to pull live Unstop &amp; LinkedIn listings.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-muted">
                        <th className="py-2 pr-3">Platform</th>
                        <th className="py-2 pr-3">Role &amp; Location</th>
                        <th className="py-2 pr-3">Company</th>
                        <th className="py-2 pr-3">Score</th>
                        <th className="py-2 pr-3">Resume</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredJobs.map((j) => (
                        <tr key={j.id} className="border-b border-line/60">
                          <td className="py-2.5 pr-3">
                            <StatusBadge label={j.platform} tone="info" />
                          </td>
                          <td className="py-2.5 pr-3">
                            <a
                              href={j.jobUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-ink underline"
                            >
                              {j.title}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                            {j.location ? (
                              <div className="text-[10px] text-muted">{j.location}</div>
                            ) : null}
                          </td>
                          <td className="py-2.5 pr-3 text-muted">{j.company}</td>
                          <td className="py-2.5 pr-3 font-mono">{j.matchScore}%</td>
                          <td className="py-2.5 pr-3 font-mono text-muted">
                            {j.matchedResumeName || "-"}
                          </td>
                          <td className="py-2.5 pr-3">
                            <StatusBadge
                              label={j.status}
                              tone={
                                j.status === "APPLIED"
                                  ? "success"
                                  : j.status === "MATCHED"
                                  ? "info"
                                  : "neutral"
                              }
                            />
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {j.status !== "APPLIED" ? (
                                <button
                                  onClick={() => void handleJobStatusChange(j.id, "APPLIED")}
                                  className="rounded border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink hover:bg-subtle"
                                >
                                  Mark Applied
                                </button>
                              ) : null}
                              {j.status !== "SKIPPED" ? (
                                <button
                                  onClick={() => void handleJobStatusChange(j.id, "SKIPPED")}
                                  className="rounded border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted hover:text-ink"
                                >
                                  Skip
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : null}

          {activeTab === "apps" ? (
            <Panel className="p-5">
              <h3 className="mb-3 text-[14px] font-semibold text-ink">Applications History</h3>
              {applications.length === 0 ? (
                <p className="text-[12px] text-muted">No applications recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-muted">
                        <th className="py-2 pr-3">Platform</th>
                        <th className="py-2 pr-3">Title</th>
                        <th className="py-2 pr-3">Company</th>
                        <th className="py-2 pr-3">Resume</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {applications.map((a) => (
                        <tr key={a.id} className="border-b border-line/60">
                          <td className="py-2 pr-3"><StatusBadge label={a.platform} tone="info" /></td>
                          <td className="py-2 pr-3 font-medium text-ink">{a.title}</td>
                          <td className="py-2 pr-3 text-muted">{a.company}</td>
                          <td className="py-2 pr-3 font-mono text-muted">{a.resumeName || "-"}</td>
                          <td className="py-2 pr-3"><StatusBadge label={a.status} tone={a.status === "APPLIED" ? "success" : "warning"} /></td>
                          <td className="py-2 font-mono text-muted">{new Date(a.appliedAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : null}
        </>
      )}
    </div>
  );
}
