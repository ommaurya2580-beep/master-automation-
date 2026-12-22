"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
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

export default function ApplyCopilotPage() {
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<CopilotUser | null>(null);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);

  const [pairingToken, setPairingToken] = useState("");
  const [activeTab, setActiveTab] = useState<
    "schedules" | "profile" | "answers" | "jobs" | "apps"
  >("schedules");
  const [platformFilter, setPlatformFilter] = useState<"ALL" | "LINKEDIN" | "UNSTOP">("ALL");

  const [schedules, setSchedules] = useState<CopilotSchedule[]>([]);
  const [resumes, setResumes] = useState<CopilotResume[]>([]);
  const [answers, setAnswers] = useState<CopilotAnswer[]>([]);
  const [jobs, setJobs] = useState<CopilotJob[]>([]);
  const [applications, setApplications] = useState<CopilotApplication[]>([]);
  const [todayApplied, setTodayApplied] = useState(0);

  // Schedule form
  const [schName, setSchName] = useState("");
  const [schPlatform, setSchPlatform] = useState<"BOTH" | "LINKEDIN" | "UNSTOP">("BOTH");
  const [schRoles, setSchRoles] = useState("Backend Developer Intern, AI Engineer Intern");
  const [schLocs, setSchLocs] = useState("Noida, Delhi NCR, Remote");
  const [schTimes, setSchTimes] = useState("10:00, 18:00");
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
    async (overrideToken?: string) => {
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
        if (profRes.profile) {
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
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken("");
        setUser(null);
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

  async function handleAuth(mode: "login" | "register") {
    setAuthError("");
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
    try {
      const res = await apiFetch<{ pairingToken: string }>("/api/pairing/create", {
        method: "POST",
      });
      setPairingToken(res.pairingToken);
      setNoticeMsg("Pairing token generated. Paste it into the Chrome Extension popup.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!schName.trim()) return;
    setBusy(true);
    try {
      await apiFetch("/api/schedules", {
        method: "POST",
        body: JSON.stringify({
          name: schName.trim(),
          platform: schPlatform,
          roleKeywords: schRoles.split(",").map((s) => s.trim()).filter(Boolean),
          locations: schLocs.split(",").map((s) => s.trim()).filter(Boolean),
          scheduleTimesIst: schTimes.split(",").map((s) => s.trim()).filter(Boolean),
          dailyApplyLimit: Number(schLimit) || 15,
          mode: schMode,
        }),
      });
      setSchName("");
      setNoticeMsg("Schedule saved to dedicated Neon DB.");
      await hydrate();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSchedule(id: string) {
    await apiFetch(`/api/schedules/${id}`, { method: "DELETE" });
    await hydrate();
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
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
      setNoticeMsg("Candidate profile saved.");
      await hydrate();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddResume(e: React.FormEvent) {
    e.preventDefault();
    if (!resRole.trim() || !resFile.trim()) return;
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
      await hydrate();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAnswer(e: React.FormEvent) {
    e.preventDefault();
    if (!ansPattern.trim() || !ansValue.trim()) return;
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
      await hydrate();
    } finally {
      setBusy(false);
    }
  }

  const filteredJobs = useMemo(() => {
    if (platformFilter === "ALL") return jobs;
    return jobs.filter((j) => j.platform === platformFilter);
  }, [jobs, platformFilter]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="LinkedIn & Unstop Apply Copilot"
        subtitle="Isolated backend (linkedin-auto-api) & dedicated Neon DB via your Chrome Extension session."
        actions={
          user ? (
            <div className="flex items-center gap-2">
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
            <div className="flex items-center justify-between rounded-md border border-line bg-subtle px-3 py-2 text-[12px] text-ink">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                {noticeMsg}
              </span>
              <button onClick={() => setNoticeMsg("")} className="text-muted hover:text-ink">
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
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Daily Apply Quota</span>
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">
                Applied today: {todayApplied} · Pause on CAPTCHA/OTP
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
                {pairingToken || "Generate & paste into Chrome Extension popup"}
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
              <h3 className="text-[14px] font-semibold text-ink">
                Add LinkedIn &amp; Unstop Search Schedule
              </h3>
              <form onSubmit={(e) => void handleAddSchedule(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <input
                  value={schName}
                  onChange={(e) => setSchName(e.target.value)}
                  placeholder="Schedule name (e.g. Backend & AI Internships)"
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                />
                <select
                  value={schPlatform}
                  onChange={(e) => setSchPlatform(e.target.value as "BOTH" | "LINKEDIN" | "UNSTOP")}
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                >
                  <option value="BOTH">Both (LinkedIn + Unstop)</option>
                  <option value="LINKEDIN">LinkedIn Only</option>
                  <option value="UNSTOP">Unstop Only</option>
                </select>
                <select
                  value={schMode}
                  onChange={(e) => setSchMode(e.target.value as "ASSISTED" | "AUTO" | "PAUSED")}
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                >
                  <option value="ASSISTED">ASSISTED (Pre-fill + 1-click submit)</option>
                  <option value="AUTO">AUTO (Guardrailed auto-submit)</option>
                  <option value="PAUSED">PAUSED</option>
                </select>
                <input
                  value={schRoles}
                  onChange={(e) => setSchRoles(e.target.value)}
                  placeholder="Role keywords (comma-separated)"
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                />
                <input
                  value={schLocs}
                  onChange={(e) => setSchLocs(e.target.value)}
                  placeholder="Locations (comma-separated)"
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                />
                <div className="flex gap-2">
                  <input
                    value={schTimes}
                    onChange={(e) => setSchTimes(e.target.value)}
                    placeholder="IST times (10:00, 18:00)"
                    className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  />
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={schLimit}
                    onChange={(e) => setSchLimit(Number(e.target.value))}
                    className="w-20 rounded-md border border-line bg-canvas px-2 py-2 text-[12px] text-ink"
                  />
                </div>
                <div className="md:col-span-3">
                  <button
                    disabled={busy}
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Save Schedule
                  </button>
                </div>
              </form>

              <div className="mt-5 space-y-2">
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-md border border-line bg-canvas p-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-ink">{s.name}</span>
                        <StatusBadge label={s.platform} tone="info" />
                        <StatusBadge label={s.mode} tone={s.mode === "PAUSED" ? "warning" : "success"} />
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-muted">
                        Roles: {s.roleKeywords.join(", ")} · IST: {s.scheduleTimesIst.join(", ")} · Limit: {s.dailyApplyLimit}/day
                      </p>
                    </div>
                    <button
                      onClick={() => void handleDeleteSchedule(s.id)}
                      className="rounded p-1.5 text-muted hover:bg-subtle hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {activeTab === "profile" ? (
            <div className="space-y-4">
              <Panel className="p-5">
                <h3 className="text-[14px] font-semibold text-ink">Verified Candidate Profile</h3>
                <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <input value={profName} onChange={(e) => setProfName(e.target.value)} placeholder="Full Name" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profEmail} onChange={(e) => setProfEmail(e.target.value)} placeholder="Email" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profPhone} onChange={(e) => setProfPhone(e.target.value)} placeholder="Phone" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profCity} onChange={(e) => setProfCity(e.target.value)} placeholder="Current City" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profLinkedin} onChange={(e) => setProfLinkedin(e.target.value)} placeholder="LinkedIn URL" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profGithub} onChange={(e) => setProfGithub(e.target.value)} placeholder="GitHub URL" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profCollege} onChange={(e) => setProfCollege(e.target.value)} placeholder="College" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profGradYear} onChange={(e) => setProfGradYear(e.target.value)} placeholder="Graduation Year" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profCgpa} onChange={(e) => setProfCgpa(e.target.value)} placeholder="CGPA" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profNotice} onChange={(e) => setProfNotice(e.target.value)} placeholder="Notice Period (days)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={profSkills} onChange={(e) => setProfSkills(e.target.value)} placeholder="Skills (comma-separated)" className="md:col-span-2 rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <div className="md:col-span-3">
                    <button disabled={busy} type="submit" className="rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90">
                      Save Profile
                    </button>
                  </div>
                </form>
              </Panel>

              <Panel className="p-5">
                <h3 className="text-[14px] font-semibold text-ink">Role-to-Resume Mapping</h3>
                <form onSubmit={(e) => void handleAddResume(e)} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <input value={resRole} onChange={(e) => setResRole(e.target.value)} placeholder="Role (e.g. Backend Developer)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={resFile} onChange={(e) => setResFile(e.target.value)} placeholder="PDF Name (e.g. Backend_Resume.pdf)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <input value={resKeywords} onChange={(e) => setResKeywords(e.target.value)} placeholder="Keywords (Node.js, PostgreSQL)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                  <div className="md:col-span-3">
                    <button disabled={busy} type="submit" className="rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90">
                      Add Resume Mapping
                    </button>
                  </div>
                </form>
                <div className="mt-4 space-y-1.5">
                  {resumes.map((r) => (
                    <div key={r.id} className="font-mono text-[12px] text-muted">
                      • <strong className="text-ink">{r.roleLabel}</strong> → {r.fileName} ({r.keywords.join(", ")})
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
                <input value={ansPattern} onChange={(e) => setAnsPattern(e.target.value)} placeholder="Question pattern (e.g. comfortable commuting)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                <input value={ansValue} onChange={(e) => setAnsValue(e.target.value)} placeholder="Verified answer (e.g. Yes)" className="rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink" />
                <button disabled={busy} type="submit" className="rounded-md bg-ink px-3 py-2 text-[12px] font-medium text-canvas hover:opacity-90">
                  Save Answer
                </button>
              </form>
              <div className="mt-4 space-y-1.5">
                {answers.map((a) => (
                  <div key={a.id} className="font-mono text-[12px] text-muted">
                    • &quot;{a.questionPattern}&quot; → <strong className="text-ink">{a.answerValue}</strong>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {activeTab === "jobs" ? (
            <Panel className="p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-ink">Discovered Jobs List</h3>
                <div className="flex gap-1.5">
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
              </div>
              {filteredJobs.length === 0 ? (
                <p className="text-[12px] text-muted">No jobs discovered yet. Pair Chrome Extension to start scheduled search.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-muted">
                        <th className="py-2 pr-3">Platform</th>
                        <th className="py-2 pr-3">Title</th>
                        <th className="py-2 pr-3">Company</th>
                        <th className="py-2 pr-3">Score</th>
                        <th className="py-2 pr-3">Resume</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredJobs.map((j) => (
                        <tr key={j.id} className="border-b border-line/60">
                          <td className="py-2 pr-3"><StatusBadge label={j.platform} tone="info" /></td>
                          <td className="py-2 pr-3">
                            <a href={j.jobUrl} target="_blank" rel="noreferrer" className="font-medium text-ink underline">
                              {j.title}
                            </a>
                          </td>
                          <td className="py-2 pr-3 text-muted">{j.company}</td>
                          <td className="py-2 pr-3 font-mono">{j.matchScore}%</td>
                          <td className="py-2 pr-3 font-mono text-muted">{j.matchedResumeName || "-"}</td>
                          <td className="py-2"><StatusBadge label={j.status} tone={j.status === "APPLIED" ? "success" : "neutral"} /></td>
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
