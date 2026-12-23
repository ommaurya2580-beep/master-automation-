"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  LogOut,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  Panel,
  SectionHeader,
  StatusBadge,
} from "@/components/ui/primitives";
import { useApp } from "@/components/providers/app-provider";

const STANDALONE_API_BASE =
  process.env.NEXT_PUBLIC_LINKEDIN_API_URL ||
  "https://linkedin-auto-api-9p2y.onrender.com";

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
  degree?: string;
  branch?: string;
  graduationYear: number | null;
  cgpa: string;
  skills: string[];
  noticePeriodDays: number;
}

function extractStructuredEducationFromProfile(
  education: string[],
  rawSummary: string,
  roleLocations: string[]
): {
  college: string;
  degree: string;
  branch: string;
  graduationYear: number | null;
  cgpa: string;
  currentCity: string;
} {
  const joined = [...education, rawSummary].join(" · ");

  const instLine =
    education.find((l) => /university|institute|college|academy|iit|nit|iiit/i.test(l)) ||
    education[0] ||
    "";
  const college = instLine
    .replace(/\b(20\d{2}\s*[-–]\s*20\d{2}|20\d{2}|cgpa.*|gpa.*)\b/gi, "")
    .replace(/[|·]+$/, "")
    .trim();

  let degree = "";
  if (/\b(b\.?\s*tech|b\.?\s*e\.?|bachelor\s+of\s+(technology|engineering))\b/i.test(joined)) {
    degree = "B.Tech/BE";
  } else if (/\b(m\.?\s*tech|m\.?\s*e\.?|master\s+of\s+(technology|engineering))\b/i.test(joined)) {
    degree = "M.Tech";
  } else if (/\bm\.?\s*c\.?a\b/i.test(joined)) {
    degree = "MCA";
  } else if (/\bb\.?\s*c\.?a\b/i.test(joined)) {
    degree = "BCA";
  } else if (/\bb\.?\s*sc\b/i.test(joined)) {
    degree = "B.Sc";
  }

  let branch = "";
  if (/artificial\s+intelligence.*machine\s+learning|\bai\s*&?\s*ml\b|\baiml\b/i.test(joined)) {
    branch = "Artificial Intelligence & Machine Learning";
  } else if (/computer\s+science|\bcse\b|\bc\.?\s*s\.?\s*e\b/i.test(joined)) {
    branch = "Computer Science and Engineering";
  } else if (/information\s+technology|\bit\b/i.test(joined)) {
    branch = "Information Technology";
  } else if (/data\s+science/i.test(joined)) {
    branch = "Data Science";
  } else if (/electronics.*communication|\bece\b/i.test(joined)) {
    branch = "Electronics and Communication Engineering";
  }

  const years = Array.from(joined.matchAll(/\b(202[4-9]|203[0-2])\b/g)).map((m) =>
    Number(m[1])
  );
  const graduationYear = years.length > 0 ? Math.max(...years) : null;

  const cgpaMatch = joined.match(/\b(?:cgpa|gpa)\s*[:\-]?\s*([5-9](?:\.\d{1,2})?|10(?:\.0+)?)/i);
  const pctMatch = !cgpaMatch ? joined.match(/\b(\d{2}(?:\.\d+)?)\s*%/) : null;
  const cgpa = cgpaMatch ? cgpaMatch[1] : pctMatch ? `${pctMatch[1]}%` : "";

  const knownCities = [
    "Greater Noida",
    "Noida",
    "Ghaziabad",
    "New Delhi",
    "Delhi",
    "Gurugram",
    "Gurgaon",
    "Faridabad",
    "Bengaluru",
    "Bangalore",
    "Pune",
    "Hyderabad",
    "Mumbai",
    "Chennai",
    "Lucknow",
    "Kanpur",
    "Jaipur",
    "Kolkata",
  ];
  const citySource = `${joined} ${roleLocations.join(" ")}`.toLowerCase();
  const matchedCity = knownCities.find((c) => citySource.includes(c.toLowerCase())) || "";

  return {
    college,
    degree,
    branch,
    graduationYear,
    cgpa,
    currentCity: matchedCity,
  };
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
  closesAt?: string;
}

interface CopilotApplication {
  id: string;
  platform: "LINKEDIN" | "UNSTOP";
  title: string;
  company: string;
  resumeName: string | null;
  status: string;
  notes?: string;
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
  const {
    session,
    authReady,
    resumes: vaultResumes,
    roleProfiles: vaultRoles,
  } = useApp();

  const authToken = session?.accessToken || "";

  const [user, setUser] = useState<CopilotUser | null>(null);
  const [profile, setProfile] = useState<CopilotProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [runningSearch, setRunningSearch] = useState(false);
  const [runningApply, setRunningApply] = useState(false);

  const [pairingToken, setPairingToken] = useState("");
  const [activeTab, setActiveTab] = useState<
    "queue" | "extra" | "apps" | "profile" | "schedules"
  >("queue");
  const [platformFilter, setPlatformFilter] = useState<"ALL" | "LINKEDIN" | "UNSTOP">("ALL");

  const [schedules, setSchedules] = useState<CopilotSchedule[]>([]);
  const [syncedResumes, setSyncedResumes] = useState<CopilotResume[]>([]);
  const [answers, setAnswers] = useState<CopilotAnswer[]>([]);
  const [jobs, setJobs] = useState<CopilotJob[]>([]);
  const [applications, setApplications] = useState<CopilotApplication[]>([]);
  const [todayApplied, setTodayApplied] = useState(0);

  // Quick inline answer state for "Needs Extra Details" items
  const [inlineAnswers, setInlineAnswers] = useState<Record<string, string>>({});

  // Schedule builder
  const defaultRoleText = useMemo(() => {
    const names = vaultRoles.filter((r) => r.enabled).map((r) => r.roleName);
    return names.length > 0
      ? names.join(", ")
      : "Backend Developer Intern, Full Stack Developer Intern, AI Engineer Intern";
  }, [vaultRoles]);

  const [schName, setSchName] = useState("");
  const [schPlatform, setSchPlatform] = useState<"BOTH" | "LINKEDIN" | "UNSTOP">("BOTH");
  const [schRolesCustom, setSchRolesCustom] = useState<string | null>(null);
  const effectiveSchRoles = schRolesCustom ?? defaultRoleText;
  const [schLocs, setSchLocs] = useState("Noida, Delhi NCR, Remote");
  const [schTimesList, setSchTimesList] = useState<string[]>(["10:00", "18:00"]);
  const [newTimeInput, setNewTimeInput] = useState("21:00");
  const [schLimit, setSchLimit] = useState(15);
  const [schMode, setSchMode] = useState<"AUTO" | "ASSISTED" | "PAUSED">("AUTO");

  // Answer Memory form & extracted education overrides
  const [ansPattern, setAnsPattern] = useState("");
  const [ansValue, setAnsValue] = useState("");
  const [eduDegree, setEduDegree] = useState("");
  const [eduBranch, setEduBranch] = useState("");
  const [eduGradYear, setEduGradYear] = useState("");
  const [eduCollege, setEduCollege] = useState("");
  const [eduCgpa, setEduCgpa] = useState("");
  const [eduCity, setEduCity] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [extBridgeStatus, setExtBridgeStatus] = useState<string>("");
  const [renderNowMs, setRenderNowMs] = useState<number>(() => Date.now());

  const hasSyncedInitialRef = useRef(false);
  const extBridgeConnectedRef = useRef(false);

  const apiFetch = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (!authToken) {
        throw new Error("Please sign in to Cadence first.");
      }
      const headers: Record<string, string> = {
        Authorization: `Bearer ${authToken}`,
        ...(init?.headers as Record<string, string> | undefined),
      };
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
    [authToken]
  );

  // Build unified sync payload directly from Internships & Mail vault
  const buildVaultSyncPayload = useCallback(() => {
    const primaryParsed =
      vaultResumes.find((r) => r.parsedProfile?.verifiedByUser)?.parsedProfile ||
      vaultResumes.find((r) => r.parsedProfile)?.parsedProfile ||
      null;

    const mergedSkills = Array.from(
      new Set([
        ...(primaryParsed?.skills || []),
        ...vaultRoles.flatMap((r) => [...(r.keywords || []), ...(r.requiredSkills || [])]),
      ])
    ).slice(0, 35);

    const mappedResumes = vaultRoles.map((role, idx) => {
      const linked = vaultResumes.find(
        (vr) => vr.fileName === role.resumeFileName || vr.mappedRoleIds.includes(role.id)
      );
      return {
        roleLabel: role.roleName,
        fileName: role.resumeFileName || linked?.fileName || "Resume.pdf",
        keywords: Array.from(
          new Set([
            ...(role.keywords || []),
            ...(role.requiredSkills || []),
            ...(linked?.parsedProfile?.skills || []),
          ])
        ).slice(0, 20),
        summary: linked?.parsedProfile?.rawSummary || "",
        isDefault: idx === 0,
      };
    });

    // Include any unmapped active vault resumes too
    for (const vr of vaultResumes) {
      if (!mappedResumes.some((mr) => mr.fileName === vr.fileName)) {
        mappedResumes.push({
          roleLabel: "Full Stack / Software Developer",
          fileName: vr.fileName,
          keywords: vr.parsedProfile?.skills || [],
          summary: vr.parsedProfile?.rawSummary || "",
          isDefault: mappedResumes.length === 0,
        });
      }
    }

    const roleKeywords = vaultRoles
      .filter((r) => r.enabled)
      .map((r) => r.roleName)
      .filter(Boolean);

    const locations = Array.from(
      new Set(
        vaultRoles
          .map((r) => r.locationPref || "")
          .filter(Boolean)
      )
    );

    const parsedEdu = extractStructuredEducationFromProfile(
      primaryParsed?.education || [],
      primaryParsed?.rawSummary || "",
      locations
    );

    return {
      profile: {
        fullName: primaryParsed?.candidateName || session?.name || "",
        email: primaryParsed?.email || session?.email || "",
        phone: primaryParsed?.phone || "",
        college: parsedEdu.college || primaryParsed?.education?.[0] || "",
        degree: parsedEdu.degree,
        branch: parsedEdu.branch,
        graduationYear: parsedEdu.graduationYear,
        cgpa: parsedEdu.cgpa,
        currentCity: parsedEdu.currentCity,
        githubUrl: primaryParsed?.githubUrl || "",
        linkedinUrl: primaryParsed?.linkedinUrl || "",
        portfolioUrl: primaryParsed?.portfolioUrl || "",
        skills: mergedSkills,
      },
      resumes: mappedResumes,
      roleKeywords,
      locations: locations.length > 0 ? locations : ["Noida", "Delhi NCR", "Remote"],
    };
  }, [vaultResumes, vaultRoles, session]);

  const hydrate = useCallback(
    async (silent?: boolean) => {
      if (!authToken) return;
      try {
        const [me, profRes, resRes, ansRes, schRes, jobRes, appRes] = await Promise.all([
          apiFetch<CopilotUser>("/api/auth/me"),
          apiFetch<{ profile: CopilotProfile | null }>("/api/profile"),
          apiFetch<{ resumes: CopilotResume[] }>("/api/resumes"),
          apiFetch<{ answers: CopilotAnswer[] }>("/api/answers"),
          apiFetch<{ schedules: CopilotSchedule[] }>("/api/schedules"),
          apiFetch<{ jobs: CopilotJob[]; todayApplied: number }>("/api/jobs"),
          apiFetch<{ applications: CopilotApplication[] }>("/api/applications"),
        ]);
        setUser(me);
        setProfile(profRes.profile || null);
        if (profRes.profile) {
          setEduDegree((prev) => prev || profRes.profile?.degree || "");
          setEduBranch((prev) => prev || profRes.profile?.branch || "");
          setEduGradYear((prev) =>
            prev || (profRes.profile?.graduationYear ? String(profRes.profile.graduationYear) : "")
          );
          setEduCollege((prev) => prev || profRes.profile?.college || "");
          setEduCgpa((prev) => prev || profRes.profile?.cgpa || "");
          setEduCity((prev) => prev || profRes.profile?.currentCity || "");
        }
        setSyncedResumes(resRes.resumes || []);
        setAnswers(ansRes.answers || []);
        setSchedules(schRes.schedules || []);
        setJobs(jobRes.jobs || []);
        setTodayApplied(jobRes.todayApplied || 0);
        setApplications(appRes.applications || []);
        setRenderNowMs(Date.now());
      } catch (err) {
        if (!silent) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to load Copilot workspace");
        }
      }
    },
    [apiFetch, authToken]
  );

  const syncFromMainVault = useCallback(
    async (silent?: boolean) => {
      if (!authToken) return;
      try {
        const payload = buildVaultSyncPayload();
        const res = await apiFetch<{
          ok: boolean;
          resumesCount: number;
          removedNoise: number;
        }>("/api/sync-vault", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!silent) {
          setNoticeMsg(
            `Synced ${res.resumesCount} role resume(s) from Internships & Mail${
              res.removedNoise > 0 ? ` · Cleaned ${res.removedNoise} irrelevant listing(s)` : ""
            }.`
          );
        }
        await hydrate(true);
      } catch (err) {
        if (!silent) {
          setErrorMsg(err instanceof Error ? err.message : "Vault sync failed");
        }
      }
    },
    [apiFetch, authToken, buildVaultSyncPayload, hydrate]
  );

  useEffect(() => {
    if (!authReady || !authToken) return;
    if (hasSyncedInitialRef.current) return;
    hasSyncedInitialRef.current = true;
    void syncFromMainVault(true);
  }, [authReady, authToken, syncFromMainVault]);

  // Listen to Chrome Extension web-bridge status events & ping on mount
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const d = event.data as {
        source?: string;
        type?: string;
        message?: string;
        lastStatus?: string;
      };
      if (!d || d.source !== "cadence-copilot-ext") return;
      extBridgeConnectedRef.current = true;
      if (d.type === "EXTENSION_PONG" && d.lastStatus) {
        setExtBridgeStatus(d.lastStatus);
      } else if (d.type === "RUN_RESULT" && d.message) {
        setExtBridgeStatus(d.message);
        setNoticeMsg(d.message);
        setRunningApply(false);
        void hydrate(true);
      }
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "cadence-copilot-web", type: "PING_EXTENSION" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [hydrate]);

  // Auto-refresh every 15s
  useEffect(() => {
    if (!authToken) return;
    const id = setInterval(() => {
      void hydrate(true);
    }, 15_000);
    return () => clearInterval(id);
  }, [authToken, hydrate]);

  async function handleGeneratePairing() {
    setBusy(true);
    setErrorMsg("");
    try {
      const res = await apiFetch<{ pairingToken: string }>("/api/pairing/create", {
        method: "POST",
      });
      setPairingToken(res.pairingToken);
      setNoticeMsg("Pairing token generated. Paste it into the Chrome Extension popup once.");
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
      setErrorMsg("Please enter a schedule name.");
      return;
    }
    const roleKeywords = effectiveSchRoles.split(",").map((s) => s.trim()).filter(Boolean);
    if (roleKeywords.length === 0) {
      setErrorMsg("At least one role keyword is required.");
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
      setNoticeMsg("Schedule saved cleanly. Server runs Unstop automatically & Extension runs LinkedIn.");
      await hydrate(true);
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
      const nextMode = nextEnabled && s.mode === "PAUSED" ? "AUTO" : s.mode;
      await apiFetch(`/api/schedules/${s.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: nextEnabled, mode: nextMode }),
      });
      setNoticeMsg(`${s.name} is now ${nextEnabled ? "ACTIVE" : "PAUSED"}.`);
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update schedule");
    }
  }

  async function handleRunSearchNow(scheduleId?: string) {
    setRunningSearch(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      // Sync latest resumes & roles before searching so new jobs match properly
      await syncFromMainVault(true);
      const endpoint = scheduleId ? `/api/schedules/${scheduleId}/run` : "/api/jobs/run-now";
      const res = await apiFetch<{
        unstopFound: number;
        unstopInserted: number;
        queuedForExtension: boolean;
        errors?: string[];
      }>(endpoint, { method: "POST" });

      window.postMessage(
        { source: "cadence-copilot-web", type: "RUN_DUE_NOW", force: true, applyOnly: false },
        "*"
      );

      const parts = [
        `Found ${res.unstopFound} live matching Unstop role(s) (${res.unstopInserted} new added)`,
      ];
      if (res.queuedForExtension) {
        parts.push("Extension notified for LinkedIn + sequential Auto-Apply");
      }
      setNoticeMsg(parts.join(" · ") + ".");
      if (res.errors && res.errors.length > 0) {
        setErrorMsg(res.errors[0]);
      }
      await hydrate(true);
      setActiveTab("queue");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Search trigger failed");
    } finally {
      setRunningSearch(false);
    }
  }

  async function handleRunAutoApply(opts?: { batchCount?: number; jobId?: string }) {
    setRunningApply(true);
    setErrorMsg("");
    const batchCount = opts?.batchCount ?? 1;
    const jobId = opts?.jobId || "";
    window.postMessage(
      {
        source: "cadence-copilot-web",
        type: "RUN_DUE_NOW",
        force: false,
        applyOnly: true,
        applyNow: true,
        batchCount,
        jobId,
      },
      "*"
    );
    setNoticeMsg(
      jobId
        ? "Auto-Applying selected job silently in minimized helper window (zero tabs in main Chrome)..."
        : batchCount > 1
        ? `Running sequential Auto-Apply batch (up to ${batchCount} open jobs, zero tabs in main Chrome)...`
        : "Auto-Applying next open job silently in minimized helper window..."
    );
    window.postMessage({ source: "cadence-copilot-web", type: "PING_EXTENSION" }, "*");
    setTimeout(() => {
      if (!extBridgeConnectedRef.current) {
        setErrorMsg(
          "Chrome Extension bridge not detected — open chrome://extensions and click Reload (↻) on LinkedIn + Unstop Auto Copilot (v1.5.0), then refresh this page."
        );
        setRunningApply(false);
      }
    }, 800);
    setTimeout(() => setRunningApply(false), Math.min(25_000, batchCount * 6000));
  }

  async function handleSwitchScheduleToAuto() {
    setErrorMsg("");
    const assisted = schedules.filter((s) => s.enabled && s.mode !== "AUTO");
    if (assisted.length === 0) return;
    setBusy(true);
    try {
      for (const s of assisted) {
        await apiFetch(`/api/schedules/${s.id}`, {
          method: "PATCH",
          body: JSON.stringify({ mode: "AUTO", enabled: true }),
        });
      }
      setNoticeMsg("Schedule switched to AUTO mode — easy forms will auto-submit on schedule too.");
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to switch schedule mode");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSchedule(id: string) {
    try {
      await apiFetch(`/api/schedules/${id}`, { method: "DELETE" });
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete schedule");
    }
  }

  async function handleAddAnswer(e: React.FormEvent) {
    e.preventDefault();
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
      setNoticeMsg("Answer saved to Answer Memory.");
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save answer");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveExtractedBasics(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    try {
      await apiFetch("/api/profile", {
        method: "PUT",
        body: JSON.stringify({
          degree: eduDegree.trim(),
          branch: eduBranch.trim(),
          graduationYear: Number(eduGradYear) || null,
          college: eduCollege.trim(),
          cgpa: eduCgpa.trim(),
          currentCity: eduCity.trim(),
        }),
      });
      setNoticeMsg("Extracted basic & academic details saved for automatic form filling.");
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save extracted details");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAnswer(id: string) {
    try {
      await apiFetch(`/api/answers/${id}`, { method: "DELETE" });
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete answer");
    }
  }

  async function handleSaveInlineAnswerAndRetry(job: CopilotJob) {
    const questionText = (job.missingQuestions?.[0] || "").trim();
    const answerVal = (inlineAnswers[job.id] || "").trim();
    setErrorMsg("");
    setBusy(true);
    try {
      if (questionText && answerVal) {
        await apiFetch("/api/answers", {
          method: "POST",
          body: JSON.stringify({
            questionPattern: questionText.slice(0, 80),
            answerValue: answerVal,
          }),
        });
      }
      await apiFetch(`/api/jobs/${job.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "MATCHED" }),
      });
      setInlineAnswers((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      setNoticeMsg(
        answerVal
          ? `Answer saved for future forms & "${job.title}" moved back to Auto-Apply Queue.`
          : `"${job.title}" moved back to Auto-Apply Queue.`
      );
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to retry job");
    } finally {
      setBusy(false);
    }
  }

  async function handleJobStatusChange(jobId: string, status: "MATCHED" | "SKIPPED" | "APPLIED") {
    try {
      await apiFetch(`/api/jobs/${jobId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await hydrate(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update job status");
    }
  }

  // Two-Bucket Splitting:
  // Bucket 1: Auto-Apply Queue (Easy/Quick apply ready jobs)
  const autoApplyQueue = useMemo(() => {
    return jobs.filter((j) => {
      if (platformFilter !== "ALL" && j.platform !== platformFilter) return false;
      if (j.closesAt) {
        const ms = Date.parse(j.closesAt);
        if (Number.isFinite(ms) && ms <= renderNowMs) return false;
      }
      return j.status === "MATCHED" || j.status === "DISCOVERED" || j.status === "FORM_FILLED_READY";
    });
  }, [jobs, platformFilter, renderNowMs]);

  // Bucket 2: Separate list for jobs needing custom answers / external portal / login
  const needsExtraDetailsList = useMemo(() => {
    return jobs.filter((j) => {
      if (platformFilter !== "ALL" && j.platform !== platformFilter) return false;
      if (j.closesAt) {
        const ms = Date.parse(j.closesAt);
        if (Number.isFinite(ms) && ms <= renderNowMs) return false;
      }
      return j.status === "NEEDS_USER_INPUT" || j.status === "PAUSED_CAPTCHA";
    });
  }, [jobs, platformFilter, renderNowMs]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="LinkedIn & Unstop Apply Copilot"
        subtitle="Uses your main Cadence Firebase login & Internships & Mail resumes automatically. Easy Apply runs sequentially; custom forms go to a separate review list."
        actions={
          authToken ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={runningSearch}
                onClick={() => void handleRunSearchNow()}
                className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-60"
              >
                <Rocket className="h-3.5 w-3.5" />
                {runningSearch ? "Searching..." : "Run Search & Match"}
              </button>
              <button
                disabled={runningApply || autoApplyQueue.length === 0}
                onClick={() => void handleRunAutoApply({ batchCount: 5 })}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {runningApply ? "Applying..." : "Start Auto-Apply Batch (5)"}
              </button>
              <button
                onClick={() => void syncFromMainVault(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync Vault
              </button>
            </div>
          ) : null
        }
      />

      {!authReady ? (
        <Panel className="p-6 text-[13px] text-muted">Loading Cadence Firebase session...</Panel>
      ) : !authToken ? (
        <Panel className="mx-auto max-w-md p-6">
          <div className="flex items-center gap-2">
            <LogOut className="h-4 w-4 text-ink" />
            <h2 className="text-[14px] font-semibold text-ink">Sign In to Cadence First</h2>
          </div>
          <p className="mt-1.5 text-[12px] text-muted">
            Apply Copilot uses your main Cadence Firebase login automatically — no separate password needed. Sign in from the Overview workspace to continue.
          </p>
          <div className="mt-4">
            <Link
              href="/"
              className="inline-flex items-center rounded-md bg-ink px-4 py-2 text-[12px] font-medium text-canvas hover:opacity-90"
            >
              Go to Sign In →
            </Link>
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
                <span className="text-[13px] font-semibold text-ink">Single Auth &amp; Synced Vault</span>
                <StatusBadge
                  label={`${syncedResumes.length} Resumes Synced`}
                  tone={syncedResumes.length > 0 ? "success" : "warning"}
                />
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">
                {session?.email || user?.email} · {vaultRoles.filter((r) => r.enabled).length} Target Roles
              </p>
              <Link
                href="/internships"
                className="mt-1 inline-block text-[11px] font-medium text-ink underline"
              >
                Edit Resumes &amp; Roles in Internships &amp; Mail →
              </Link>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Sequential Auto-Apply Quota</span>
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-muted">
                Applied today: {todayApplied} · Auto-Queue: {autoApplyQueue.length} · Extra Details: {needsExtraDetailsList.length}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                {extBridgeStatus || "1 tab at a time · auto-closes after submit or if custom inputs required"}
              </p>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Extension Bridge</span>
                <div className="flex items-center gap-1.5">
                  <StatusBadge
                    label={user?.extensionStatus || "DISCONNECTED"}
                    tone={
                      user?.extensionStatus === "CONNECTED"
                        ? "success"
                        : user?.extensionStatus === "PAUSED_CAPTCHA"
                        ? "warning"
                        : "danger"
                    }
                  />
                  <button
                    disabled={busy}
                    onClick={() => void handleGeneratePairing()}
                    className="rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-subtle"
                  >
                    {pairingToken ? "Regen" : "Pair Token"}
                  </button>
                </div>
              </div>
              <p className="mt-1.5 break-all font-mono text-[11px] text-muted">
                {pairingToken ||
                  (user?.extensionLastSeenAt
                    ? `Extension active · Last poll: ${new Date(user.extensionLastSeenAt).toLocaleTimeString()}`
                    : "Reload v1.3.0 extension in chrome://extensions & pair once")}
              </p>
            </Panel>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: "queue" as const, label: `Auto-Apply Queue (${autoApplyQueue.length})` },
                { id: "extra" as const, label: `Needs Extra Details (${needsExtraDetailsList.length})` },
                { id: "apps" as const, label: `Applied History (${applications.length})` },
                { id: "profile" as const, label: `Synced Profile & Answers (${answers.length})` },
                { id: "schedules" as const, label: `Schedules (${schedules.length})` },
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

            {activeTab === "queue" || activeTab === "extra" ? (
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
            ) : null}
          </div>

          {activeTab === "queue" ? (
            <Panel className="p-5">
              {schedules.some((s) => s.enabled && s.mode !== "AUTO") ? (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-ink">
                  <span>
                    Your active schedule is currently in{" "}
                    <strong>
                      {schedules.find((s) => s.enabled && s.mode !== "AUTO")?.mode}
                    </strong>{" "}
                    mode (pauses before submit). Switch to AUTO for hands-free submission.
                  </span>
                  <button
                    disabled={busy}
                    onClick={() => void handleSwitchScheduleToAuto()}
                    className="rounded bg-ink px-2.5 py-1 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                  >
                    Switch to AUTO Mode
                  </button>
                </div>
              ) : null}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-ink">
                    Easy-Apply &amp; Quick Unstop Queue ({autoApplyQueue.length})
                  </h3>
                  <p className="text-[11px] text-muted">
                    Only relevant role-matched internships appear here. Extension fills 1 tab at a time using your Internships &amp; Mail resumes; any form needing extra answers moves automatically to &quot;Needs Extra Details&quot;.
                  </p>
                </div>
                {autoApplyQueue.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <button
                      disabled={runningApply}
                      onClick={() => void handleRunAutoApply({ batchCount: 1 })}
                      className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      Auto-Apply Next (1)
                    </button>
                    <button
                      disabled={runningApply}
                      onClick={() => void handleRunAutoApply({ batchCount: 5 })}
                      className="inline-flex items-center gap-1 rounded bg-ink px-3 py-1.5 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      {runningApply ? "Applying..." : "Start Auto-Apply Batch (5)"}
                    </button>
                  </div>
                ) : null}
              </div>
              {autoApplyQueue.length === 0 ? (
                <div className="rounded-md border border-dashed border-line p-6 text-center text-[12px] text-muted">
                  No queued easy-apply jobs right now. Click &quot;Run Search &amp; Match&quot; above to scan Unstop &amp; LinkedIn with your synced resumes.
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
                        <th className="py-2 pr-3">Synced Resume</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {autoApplyQueue.map((j) => (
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
                            {(j.location || j.closesAt) ? (
                              <div className="text-[10px] text-muted">
                                {j.location}
                                {j.closesAt
                                  ? `${j.location ? " · " : ""}Open until ${new Date(
                                      j.closesAt
                                    ).toLocaleDateString()}`
                                  : ""}
                              </div>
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
                              tone={j.status === "FORM_FILLED_READY" ? "success" : "info"}
                            />
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                disabled={runningApply}
                                onClick={() => void handleRunAutoApply({ batchCount: 1, jobId: j.id })}
                                className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-0.5 text-[10px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                              >
                                <Play className="h-2.5 w-2.5" />
                                Auto-Apply
                              </button>
                              <button
                                onClick={() => void handleJobStatusChange(j.id, "APPLIED")}
                                className="rounded border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink hover:bg-subtle"
                              >
                                Mark Applied
                              </button>
                              <button
                                onClick={() => void handleJobStatusChange(j.id, "SKIPPED")}
                                className="rounded border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted hover:text-ink"
                              >
                                Skip
                              </button>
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

          {activeTab === "extra" ? (
            <Panel className="p-5">
              <div className="mb-3">
                <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  Needs Extra Details / Custom Forms ({needsExtraDetailsList.length})
                </h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  Jobs that asked custom screening questions, external portal forms, or login/CAPTCHA checks were safely closed and placed here — zero guessing and zero tab spam. Save an answer once to reuse it automatically across future companies.
                </p>
              </div>

              {needsExtraDetailsList.length === 0 ? (
                <div className="rounded-md border border-dashed border-line p-6 text-center text-[12px] text-muted">
                  No jobs waiting for extra details.
                </div>
              ) : (
                <div className="space-y-3">
                  {needsExtraDetailsList.map((j) => (
                    <div
                      key={j.id}
                      className="rounded-md border border-line bg-canvas p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge label={j.platform} tone="info" />
                          <a
                            href={j.jobUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[13px] font-semibold text-ink underline"
                          >
                            {j.title} — {j.company}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <span className="font-mono text-[11px] text-muted">
                            {j.matchScore}% · {j.matchedResumeName || "Matched Resume"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <a
                            href={j.jobUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
                          >
                            Open Form
                          </a>
                          <button
                            onClick={() => void handleJobStatusChange(j.id, "APPLIED")}
                            className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-subtle"
                          >
                            Mark Applied
                          </button>
                          <button
                            onClick={() => void handleJobStatusChange(j.id, "SKIPPED")}
                            className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
                          >
                            Skip
                          </button>
                        </div>
                      </div>

                      {j.missingQuestions && j.missingQuestions.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {j.missingQuestions.map((q, idx) => (
                            <span
                              key={idx}
                              className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-ink"
                            >
                              Missing: {q}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                        <input
                          value={inlineAnswers[j.id] || ""}
                          onChange={(e) =>
                            setInlineAnswers((prev) => ({ ...prev, [j.id]: e.target.value }))
                          }
                          placeholder={
                            j.missingQuestions?.[0]
                              ? `Type answer for "${j.missingQuestions[0]}" to save & retry...`
                              : "Save reusable answer (optional) and retry auto-apply..."
                          }
                          className="flex-1 rounded border border-line bg-surface px-3 py-1.5 text-[12px] text-ink"
                        />
                        <button
                          disabled={busy}
                          onClick={() => void handleSaveInlineAnswerAndRetry(j)}
                          className="inline-flex items-center justify-center gap-1 rounded bg-ink px-3 py-1.5 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Save Answer &amp; Retry Auto-Apply
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          ) : null}

          {activeTab === "apps" ? (
            <Panel className="p-5">
              <h3 className="mb-3 text-[14px] font-semibold text-ink">Applications &amp; Run History</h3>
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
                        <th className="py-2 pr-3">Notes</th>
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
                          <td className="py-2 pr-3">
                            <StatusBadge
                              label={a.status}
                              tone={a.status === "APPLIED" ? "success" : "warning"}
                            />
                          </td>
                          <td className="py-2 pr-3 text-[11px] text-muted">{a.notes || "-"}</td>
                          <td className="py-2 font-mono text-muted">{new Date(a.appliedAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : null}

          {activeTab === "profile" ? (
            <div className="space-y-4">
              <Panel className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                      <Sparkles className="h-4 w-4 text-emerald-500" />
                      Live Synced Profile &amp; Resumes (From Internships &amp; Mail)
                    </h3>
                    <p className="text-[11px] text-muted">
                      No duplicate input required — Copilot automatically pulls your verified PDF resume data &amp; target roles from Internships &amp; Mail.
                    </p>
                  </div>
                  <Link
                    href="/internships"
                    className="rounded border border-line bg-canvas px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                  >
                    Manage Resumes / Roles →
                  </Link>
                </div>

                {profile ? (
                  <div className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-line bg-canvas p-4 text-[12px] md:grid-cols-3">
                    <div><span className="text-muted">Name:</span> <strong className="text-ink">{profile.fullName || "-"}</strong></div>
                    <div><span className="text-muted">Email:</span> <strong className="text-ink">{profile.email || "-"}</strong></div>
                    <div><span className="text-muted">Phone:</span> <strong className="text-ink">{profile.phone || "-"}</strong></div>
                    <div><span className="text-muted">College:</span> <strong className="text-ink">{profile.college || "-"}</strong></div>
                    <div><span className="text-muted">GitHub:</span> <strong className="text-ink">{profile.githubUrl || "-"}</strong></div>
                    <div><span className="text-muted">LinkedIn:</span> <strong className="text-ink">{profile.linkedinUrl || "-"}</strong></div>
                    <div><span className="text-muted">Degree:</span> <strong className="text-ink">{profile.degree || "-"}</strong></div>
                    <div><span className="text-muted">Specialization:</span> <strong className="text-ink">{profile.branch || "-"}</strong></div>
                    <div><span className="text-muted">Graduating Year:</span> <strong className="text-ink">{profile.graduationYear || "-"}</strong></div>
                    <div className="md:col-span-3">
                      <span className="text-muted">Verified Skills:</span>{" "}
                      <span className="font-mono text-[11px] text-ink">
                        {profile.skills.length > 0 ? profile.skills.join(", ") : "Upload & verify PDF in Internships & Mail"}
                      </span>
                    </div>
                  </div>
                ) : null}

                <form
                  onSubmit={(e) => void handleSaveExtractedBasics(e)}
                  className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-line bg-subtle/40 p-4 md:grid-cols-3"
                >
                  <div className="md:col-span-3">
                    <div className="text-[12px] font-semibold text-ink">
                      Auto-Extracted Academic &amp; Form Basics (Used for Unstop Dropdowns &amp; Chips)
                    </div>
                    <p className="text-[11px] text-muted">
                      Pulled from your Resume PDF — adjust once if needed (e.g. Course Specialization &amp; Graduating Year).
                    </p>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Degree</label>
                    <input value={eduDegree} onChange={(e) => setEduDegree(e.target.value)} placeholder="B.Tech/BE" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Course Specialization</label>
                    <input value={eduBranch} onChange={(e) => setEduBranch(e.target.value)} placeholder="Computer Science and Engineering" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Graduating Year</label>
                    <input value={eduGradYear} onChange={(e) => setEduGradYear(e.target.value)} placeholder="2027" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Institute / College</label>
                    <input value={eduCollege} onChange={(e) => setEduCollege(e.target.value)} placeholder="Institute name" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">CGPA / Percentage</label>
                    <input value={eduCgpa} onChange={(e) => setEduCgpa(e.target.value)} placeholder="8.5" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">Current City</label>
                    <input value={eduCity} onChange={(e) => setEduCity(e.target.value)} placeholder="Noida" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-[12px] text-ink" />
                  </div>
                  <div className="md:col-span-3">
                    <button disabled={busy} type="submit" className="rounded-md bg-ink px-3.5 py-1.5 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50">
                      Save Academic Basics
                    </button>
                  </div>
                </form>

                <div className="mt-4 space-y-2">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted">
                    Synced Role → Resume Mappings ({syncedResumes.length})
                  </div>
                  {syncedResumes.length === 0 ? (
                    <p className="text-[12px] text-muted">
                      No resumes synced yet. Upload a resume &amp; add target roles in Internships &amp; Mail, then click &quot;Sync Vault&quot;.
                    </p>
                  ) : (
                    syncedResumes.map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2 text-[12px]"
                      >
                        <div className="flex items-center gap-2 font-mono text-muted">
                          <FileText className="h-3.5 w-3.5 text-ink" />
                          <strong className="text-ink">{r.roleLabel}</strong> → {r.fileName}
                        </div>
                        <span className="text-[10px] text-muted">
                          {r.keywords.slice(0, 6).join(", ")}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </Panel>

              <Panel className="p-5">
                <h3 className="text-[14px] font-semibold text-ink">Reusable Answer Memory Vault</h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  Custom screening answers saved here are reused automatically whenever a LinkedIn or Unstop form asks matching questions.
                </p>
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
            </div>
          ) : null}

          {activeTab === "schedules" ? (
            <Panel className="p-5">
              <div>
                <h3 className="text-[14px] font-semibold text-ink">
                  Automated Discovery &amp; Sequential Apply Schedules
                </h3>
                <p className="text-[11px] text-muted">
                  Uses your synced roles by default. In AUTO mode, Easy Apply &amp; Quick Unstop jobs with 0 missing questions submit sequentially 1 tab at a time up to daily cap.
                </p>
              </div>

              <form onSubmit={(e) => void handleAddSchedule(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Schedule Name
                  </label>
                  <input
                    value={schName}
                    onChange={(e) => setSchName(e.target.value)}
                    placeholder="e.g. Daily Internships Auto-Apply"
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
                    <option value="UNSTOP">Unstop Only</option>
                    <option value="LINKEDIN">LinkedIn Only</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Automation Mode
                  </label>
                  <select
                    value={schMode}
                    onChange={(e) => setSchMode(e.target.value as "AUTO" | "ASSISTED" | "PAUSED")}
                    className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-[12px] text-ink"
                  >
                    <option value="AUTO">AUTO (Auto-submit Easy Forms + Review Custom)</option>
                    <option value="ASSISTED">ASSISTED (Pre-fill + 1-click user confirm)</option>
                    <option value="PAUSED">PAUSED</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                    Target Roles (auto-loaded from Internships &amp; Mail)
                  </label>
                  <input
                    value={effectiveSchRoles}
                    onChange={(e) => setSchRolesCustom(e.target.value)}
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
                        Roles: {s.roleKeywords.join(", ")} · Limit: {s.dailyApplyLimit}/day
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
                        onClick={() => void handleRunSearchNow(s.id)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" />
                        Run Now
                      </button>
                      <button
                        onClick={() => void handleToggleSchedule(s)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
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
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}
        </>
      )}
    </div>
  );
}
