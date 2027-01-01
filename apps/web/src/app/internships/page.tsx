"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mail,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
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
import {
  JobSource,
  OpportunityType,
  ResumeVaultItem,
  WorkMode,
} from "@/lib/types";

const CRAWLER_SOURCES = [
  "Unstop Internships",
  "HN Who's Hiring",
  "YC Startups /careers",
  "Greenhouse / Lever / Ashby",
  "Jobicy & Himalayas",
  "Remotive & Arbeitnow",
  "India Portal Search",
  "Official /careers",
];

function getContactBadgeMeta(
  status?: string,
  hasEmail = true
): { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral" } {
  if (!hasEmail || status === "no_public_contact") {
    return { label: "No Public Contact · Apply Direct", tone: "warning" };
  }
  switch (status) {
    case "verified_public":
    case "verified":
      return { label: "Verified Public · MX Valid", tone: "success" };
    case "mx_verified":
      return { label: "MX Verified (Inbox Unknown)", tone: "info" };
    case "domain_valid":
      return { label: "Domain Valid (No MX)", tone: "neutral" };
    case "risky_contact":
    case "risky":
      return { label: "Risky Contact · Blocked", tone: "danger" };
    case "invalid_or_bounced":
      return { label: "Suppressed / Invalid", tone: "danger" };
    default:
      return { label: "Mailbox Unknown", tone: "neutral" };
  }
}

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
    resumes,
    roleProfiles,
    uploadResume,
    verifyParsedResume,
    deleteResume,
    downloadResumePdf,
    addRoleProfile,
    updateRoleResumeFile,
    mapRoleToResume,
    updateRoleConfig,
    deleteRoleProfile,
    toggleRoleProfile,
    assignJobResume,
    discoverInternships,
    discoveryTelemetry,
    suppressions,
    suppressEmail,
    removeSuppressedEmail,
    updateEmailDraft,
    sendTailoredMail,
    sendAllQueuedMails,
    campaignStatus,
    refreshCampaignStatus,
    runDailyCampaign,
    enrichOpportunityContact,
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
    pushToast,
  } = useApp();

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"All" | JobSource>("All");
  const [mailFilterTab, setMailFilterTab] = useState<"all" | "ready" | "sent" | "apply-link">("all");
  const [runningCampaign, setRunningCampaign] = useState(false);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>(internships[0]?.id ?? "");
  const [activeTab, setActiveTab] = useState<"email" | "resume" | "jd">("email");

  // Resume Vault & Profile Verification state (Phase P2)
  const [uploadingResume, setUploadingResume] = useState(false);
  const [editingProfileResumeId, setEditingProfileResumeId] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState({
    candidateName: "",
    email: "",
    phone: "",
    githubUrl: "",
    linkedinUrl: "",
    portfolioUrl: "",
    skillsText: "",
    educationText: "",
    experienceText: "",
    projectsText: "",
    rawSummary: "",
  });

  // Existing Role Edit state (Phase P2)
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleDraft, setRoleDraft] = useState({
    roleName: "",
    skillsText: "",
    opportunityType: "both" as OpportunityType,
    workMode: "any" as WorkMode,
    preferredExperience: "Fresher / 0-2 yrs",
    locationPref: "Any / Remote",
    dailyQuota: 5,
    scheduleTime: "09:30",
  });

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
  const [runningDiscovery, setRunningDiscovery] = useState(false);

  // Add new role + resume form state
  const [showAddRole, setShowAddRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleKeywords, setNewRoleKeywords] = useState("");
  const [newRoleOppType, setNewRoleOppType] = useState<OpportunityType>("both");
  const [newRoleWorkMode, setNewRoleWorkMode] = useState<WorkMode>("any");
  const [newRoleExp, setNewRoleExp] = useState("Fresher / 0-2 yrs");
  const [newRoleLocation, setNewRoleLocation] = useState("Any / Remote");
  const [newRoleDailyQuota, setNewRoleDailyQuota] = useState(5);
  const [newRoleScheduleTime, setNewRoleScheduleTime] = useState("09:30");
  const [selectedVaultResumeId, setSelectedVaultResumeId] = useState("");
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
    const list = internships.filter((j) => {
      const matchesSource = sourceFilter === "All" || j.source === sourceFilter;
      const hasEmailableContact =
        j.mailStatus !== "sent" &&
        Boolean(j.recipientEmail && j.recipientEmail.includes("@")) &&
        j.verificationStatus !== "risky_contact" &&
        j.verificationStatus !== "invalid_or_bounced" &&
        j.verificationStatus !== "no_public_contact";
      const matchesTab =
        mailFilterTab === "all"
          ? true
          : mailFilterTab === "ready"
            ? hasEmailableContact
            : mailFilterTab === "sent"
              ? j.mailStatus === "sent"
              : j.mailStatus !== "sent" && !hasEmailableContact;
      const matchesQuery =
        !q ||
        j.role.toLowerCase().includes(q) ||
        j.company.toLowerCase().includes(q) ||
        j.attachedResumeName.toLowerCase().includes(q) ||
        j.techStack.some((t) => t.toLowerCase().includes(q));
      return matchesSource && matchesTab && matchesQuery;
    });
    // Float Ready-to-Email verified HR opportunities first before Apply-Link items
    return [...list].sort((a, b) => {
      const rank = (x: typeof a) => {
        if (
          x.mailStatus !== "sent" &&
          x.recipientEmail &&
          (x.verificationStatus === "verified_public" ||
            x.verificationStatus === "mx_verified" ||
            x.verificationStatus === "verified")
        ) {
          return 0;
        }
        if (x.mailStatus === "sent") return 2;
        return 1;
      };
      return rank(a) - rank(b);
    });
  }, [internships, mailFilterTab, query, sourceFilter]);

  const activeJob = useMemo(
    () => internships.find((j) => j.id === selectedId) ?? filtered[0] ?? internships[0],
    [filtered, internships, selectedId]
  );

  const sentCount = useMemo(
    () => internships.filter((j) => j.mailStatus === "sent").length,
    [internships]
  );

  const queuedCount = useMemo(
    () =>
      internships.filter(
        (j) =>
          j.mailStatus !== "sent" &&
          Boolean(j.recipientEmail && j.recipientEmail.includes("@")) &&
          j.verificationStatus !== "risky_contact" &&
          j.verificationStatus !== "invalid_or_bounced" &&
          j.verificationStatus !== "no_public_contact"
      ).length,
    [internships]
  );

  const openVerifyEditor = (resItem: ResumeVaultItem) => {
    const p = resItem.parsedProfile;
    setEditingProfileResumeId(resItem.id);
    setProfileDraft({
      candidateName: p?.candidateName || "",
      email: p?.email || "",
      phone: p?.phone || "",
      githubUrl: p?.githubUrl || "",
      linkedinUrl: p?.linkedinUrl || "",
      portfolioUrl: p?.portfolioUrl || "",
      skillsText: (p?.skills || []).join(", "),
      educationText: (p?.education || []).join("\n"),
      experienceText: (p?.experience || []).join("\n"),
      projectsText: (p?.projects || [])
        .map((proj) => (proj.summary ? `${proj.name} | ${proj.summary}` : proj.name))
        .join("\n"),
      rawSummary: p?.rawSummary || "",
    });
  };

  const openRoleEditor = (rp: (typeof roleProfiles)[number]) => {
    setEditingRoleId(rp.id);
    setRoleDraft({
      roleName: rp.roleName,
      skillsText: (rp.requiredSkills || rp.keywords).join(", "),
      opportunityType: rp.opportunityType || "both",
      workMode: rp.workMode || "any",
      preferredExperience: rp.preferredExperience || "Fresher / 0-2 yrs",
      locationPref: rp.locationPref || "Any / Remote",
      dailyQuota: rp.dailyQuota ?? 5,
      scheduleTime: (rp.scheduleTimes || ["09:30"])[0] || "09:30",
    });
  };

  const handleSaveRoleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoleId || !roleDraft.roleName.trim()) return;
    const skills = roleDraft.skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    await updateRoleConfig(editingRoleId, {
      roleName: roleDraft.roleName.trim(),
      keywords: skills.length > 0 ? skills : ["Internship"],
      requiredSkills: skills.length > 0 ? skills : ["Internship"],
      opportunityType: roleDraft.opportunityType,
      workMode: roleDraft.workMode,
      preferredExperience: roleDraft.preferredExperience.trim() || "Fresher / 0-2 yrs",
      locationPref: roleDraft.locationPref.trim() || "Any / Remote",
      dailyQuota: Math.max(1, Math.min(50, Number(roleDraft.dailyQuota) || 5)),
      scheduleTimes: roleDraft.scheduleTime ? [roleDraft.scheduleTime] : ["09:30"],
    });
    setEditingRoleId(null);
  };

  const handleVaultPdfUpload = async (file: File, existingResumeId?: string) => {
    if (file.size > 10 * 1024 * 1024) {
      pushToast({
        title: "PDF Too Large",
        detail: `${file.name} exceeds 10 MB max upload limit.`,
        tone: "warning",
      });
      return;
    }
    setUploadingResume(true);
    try {
      const b64 = await readFileAsBase64(file);
      const res = await uploadResume(file.name, b64, existingResumeId);
      if (res.ok && res.resume) {
        openVerifyEditor(res.resume);
      }
    } finally {
      setUploadingResume(false);
    }
  };

  const handleSaveVerifiedProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfileResumeId) return;
    setSavingProfile(true);
    try {
      const parsedProjects = profileDraft.projectsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [namePart, ...rest] = line.split("|");
          return {
            name: (namePart || "").trim(),
            summary: rest.join("|").trim(),
            tech: [],
          };
        });
      const res = await verifyParsedResume(editingProfileResumeId, {
        candidateName: profileDraft.candidateName.trim(),
        email: profileDraft.email.trim(),
        phone: profileDraft.phone.trim(),
        githubUrl: profileDraft.githubUrl.trim(),
        linkedinUrl: profileDraft.linkedinUrl.trim(),
        portfolioUrl: profileDraft.portfolioUrl.trim(),
        skills: profileDraft.skillsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        education: profileDraft.educationText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        experience: profileDraft.experienceText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        projects: parsedProjects,
        rawSummary: profileDraft.rawSummary.trim(),
        verifiedByUser: true,
      });
      if (res.ok) {
        setEditingProfileResumeId(null);
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    const keywords = newRoleKeywords
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const vaultItem = resumes.find((r) => r.id === selectedVaultResumeId);
    const fileName =
      vaultItem?.fileName ||
      newResumeName.trim() ||
      `Om_Maurya_${newRoleName.trim().replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;
    await addRoleProfile(
      newRoleName.trim(),
      keywords.length > 0 ? keywords : ["Internship", "Engineering"],
      fileName,
      vaultItem ? Math.max(1, Math.round(vaultItem.sizeBytes / 1024)) : newResumeSizeKb,
      vaultItem ? undefined : newResumeBase64,
      {
        resumeId: vaultItem?.id || undefined,
        opportunityType: newRoleOppType,
        preferredExperience: newRoleExp.trim() || "Fresher / 0-2 yrs",
        locationPref: newRoleLocation.trim() || "Any / Remote",
        workMode: newRoleWorkMode,
        dailyQuota: Math.max(1, Math.min(50, Number(newRoleDailyQuota) || 5)),
        scheduleTimes: newRoleScheduleTime ? [newRoleScheduleTime] : ["09:30"],
      }
    );
    setNewRoleName("");
    setNewRoleKeywords("");
    setSelectedVaultResumeId("");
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
              type="button"
              disabled={runningDiscovery}
              onClick={async () => {
                setRunningDiscovery(true);
                try {
                  await discoverInternships();
                } finally {
                  setRunningDiscovery(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
            >
              {runningDiscovery ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {runningDiscovery
                ? "Scanning ATS & Feeds..."
                : "Run Auto-Discovery (Zero Manual URL)"}
            </button>
            <button
              type="button"
              disabled={runningCampaign}
              onClick={async () => {
                setRunningCampaign(true);
                try {
                  await runDailyCampaign(Math.min(10, dailyMailCap || 10));
                } finally {
                  setRunningCampaign(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {runningCampaign ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {runningCampaign
                ? "Running Daily 10 Engine..."
                : `Run Daily 10 Campaign (${campaignStatus?.sentToday ?? sentCount}/10)`}
            </button>
            <button
              onClick={sendAllQueuedMails}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
            >
              <Send className="h-3.5 w-3.5" />
              Send Ready Queue ({queuedCount})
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
                <span
                  title="Short-lived access token auto-refreshes silently using your encrypted Vault refresh_token. No reconnect required."
                  className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300"
                >
                  Auto-refresh ON · Next token cycle {formatRunTimestamp(gmailStatus.tokenExpiresAt)}
                </span>
              )}
            </div>
            <p className="text-[12px] text-muted">
              {gmailStatus.status === "revoked"
                ? gmailStatus.lastError ||
                  "Gmail OAuth permission was revoked or expired. Reconnect Google OAuth2 to resume sending."
                : gmailStatus.connected
                  ? "Connected permanently via encrypted Vault refresh token (AES-256-GCM). Access tokens auto-renew hourly — no manual reconnect needed."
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

      {/* Step 1A: Multi-Resume PDF Vault & Profile Verification */}
      <Panel className="no-print p-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">
              PDF Resume Vault &amp; Extracted Profile Verification ({resumes.length})
            </h2>
            <p className="text-[12px] text-muted">
              Upload multiple PDF resumes (max 10 MB each). Review extracted skills &amp; projects and confirm before AI outreach uses them.
            </p>
          </div>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90">
            {uploadingResume ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {uploadingResume ? "Parsing PDF..." : "Upload PDF Resume"}
            <input
              type="file"
              accept=".pdf"
              disabled={uploadingResume}
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) await handleVaultPdfUpload(file);
              }}
            />
          </label>
        </div>

        {resumes.length === 0 ? (
          <div className="rounded-md border border-dashed border-line bg-canvas px-4 py-5 text-center text-[12px] text-muted">
            No PDF resumes uploaded yet. Upload your first PDF resume above or directly while adding a role below.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {resumes.map((resItem) => {
              const prof = resItem.parsedProfile;
              const isVerified = Boolean(prof?.verifiedByUser);
              const conf = prof?.confidenceScore ?? 0;
              return (
                <div
                  key={resItem.id}
                  className="rounded-md border border-line bg-canvas p-3 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span className="truncate font-mono text-[12px] font-semibold text-ink">
                          {resItem.fileName}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted">
                        <span>v{resItem.version}</span>
                        <span>·</span>
                        <span>{Math.max(1, Math.round(resItem.sizeBytes / 1024))} KB</span>
                        <span>·</span>
                        <span>Confidence {conf}%</span>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        isVerified
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {isVerified ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      {isVerified ? "Verified" : "Verify Needed"}
                    </span>
                  </div>

                  {prof && (
                    <div className="rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-muted space-y-0.5">
                      <div className="truncate text-ink font-medium">
                        {prof.candidateName || "Name not detected"}
                        {prof.email ? ` · ${prof.email}` : ""}
                      </div>
                      <div className="truncate font-mono text-[10px]">
                        Skills: {prof.skills.length > 0 ? prof.skills.slice(0, 5).join(", ") : "None detected"}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => openVerifyEditor(resItem)}
                      className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[10px] font-medium text-ink hover:bg-subtle"
                    >
                      <Pencil className="h-2.5 w-2.5" />
                      {isVerified ? "Edit Profile" : "Verify Extracted Info"}
                    </button>
                    <div className="flex items-center gap-1">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[10px] font-medium text-muted hover:text-ink">
                        <Upload className="h-2.5 w-2.5" />
                        v{resItem.version + 1}
                        <input
                          type="file"
                          accept=".pdf"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) await handleVaultPdfUpload(f, resItem.id);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        title="Download PDF"
                        onClick={() => downloadResumePdf(resItem.id, resItem.fileName)}
                        className="rounded border border-line bg-surface p-1 text-muted hover:text-ink"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={
                          resItem.mappedRoleIds.length > 0
                            ? "Mapped to active role — remap role first"
                            : "Delete unmapped resume"
                        }
                        disabled={resItem.mappedRoleIds.length > 0}
                        onClick={() => deleteResume(resItem.id)}
                        className="rounded border border-line bg-surface p-1 text-muted hover:text-rose-500 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {editingProfileResumeId && (
          <form
            onSubmit={handleSaveVerifiedProfile}
            className="rounded-md border border-amber-500/40 bg-canvas p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-line pb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-ink">
                  Verify Extracted Candidate Profile
                </h3>
                <p className="text-[11px] text-muted">
                  Confirm or correct extracted resume details. Do not rely on unverified parser guesses in outreach emails.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProfileResumeId(null)}
                className="rounded border border-line bg-surface p-1 text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Full Name
                </label>
                <input
                  value={profileDraft.candidateName}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, candidateName: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Email
                </label>
                <input
                  value={profileDraft.email}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, email: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Phone
                </label>
                <input
                  value={profileDraft.phone}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, phone: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  GitHub URL
                </label>
                <input
                  value={profileDraft.githubUrl}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, githubUrl: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-mono text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  LinkedIn URL
                </label>
                <input
                  value={profileDraft.linkedinUrl}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, linkedinUrl: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-mono text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Portfolio URL
                </label>
                <input
                  value={profileDraft.portfolioUrl}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, portfolioUrl: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-mono text-ink outline-none focus:border-ink"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-muted">
                Verified Technical Skills (comma-separated)
              </label>
              <input
                value={profileDraft.skillsText}
                onChange={(e) =>
                  setProfileDraft((p) => ({ ...p, skillsText: e.target.value }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Education (one entry per line)
                </label>
                <textarea
                  rows={2}
                  value={profileDraft.educationText}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, educationText: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Experience Highlights (one entry per line)
                </label>
                <textarea
                  rows={2}
                  value={profileDraft.experienceText}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, experienceText: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-ink outline-none focus:border-ink"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Extracted Projects (Name | Summary, one per line)
                </label>
                <textarea
                  rows={2}
                  value={profileDraft.projectsText}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, projectsText: e.target.value }))
                  }
                  placeholder="Cadence Ops | Automated repo + mail orchestration"
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-ink outline-none focus:border-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-muted">
                  Profile Summary
                </label>
                <textarea
                  rows={2}
                  value={profileDraft.rawSummary}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, rawSummary: e.target.value }))
                  }
                  className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] text-ink outline-none focus:border-ink"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProfileResumeId(null)}
                className="rounded border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-1.5 rounded bg-ink px-3 py-1.5 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {savingProfile ? "Saving..." : "Confirm & Mark Verified"}
              </button>
            </div>
          </form>
        )}
      </Panel>

      {/* Step 1B: User Role Profiles & Strict Role-Resume Mapping */}
      <Panel className="no-print p-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">
              Target Roles &amp; Role–Resume Mapping ({roleProfiles.length})
            </h2>
            <p className="text-[12px] text-muted">
              Add unlimited internship or full-time roles and strictly map each role to its dedicated PDF resume, daily cap, and work-mode preferences.
            </p>
          </div>
          <button
            onClick={() => setShowAddRole((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Role + Map Resume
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
                placeholder="e.g. Backend Developer"
                required
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-muted">
                Required Skills / Keywords
              </label>
              <input
                value={newRoleKeywords}
                onChange={(e) => setNewRoleKeywords(e.target.value)}
                placeholder="Node.js, PostgreSQL, Redis, Fastify"
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-muted">
                Role Type
              </label>
              <select
                value={newRoleOppType}
                onChange={(e) => setNewRoleOppType(e.target.value as OpportunityType)}
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              >
                <option value="both">Both</option>
                <option value="internship">Internship</option>
                <option value="fulltime">Full-Time</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-muted">
                Work Mode
              </label>
              <select
                value={newRoleWorkMode}
                onChange={(e) => setNewRoleWorkMode(e.target.value as WorkMode)}
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              >
                <option value="any">Any</option>
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-muted">
                Experience
              </label>
              <input
                value={newRoleExp}
                onChange={(e) => setNewRoleExp(e.target.value)}
                placeholder="Fresher / 0-2 yrs"
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-muted">
                Location Preference
              </label>
              <input
                value={newRoleLocation}
                onChange={(e) => setNewRoleLocation(e.target.value)}
                placeholder="Bengaluru / Remote"
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-muted">
                Daily Limit
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={newRoleDailyQuota}
                onChange={(e) => setNewRoleDailyQuota(Number(e.target.value))}
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-muted">
                Role Schedule Time
              </label>
              <input
                type="time"
                value={newRoleScheduleTime}
                onChange={(e) => setNewRoleScheduleTime(e.target.value)}
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-12 flex flex-col gap-2 sm:flex-row sm:items-end">
              {resumes.length > 0 && (
                <div className="sm:w-72">
                  <label className="block text-[11px] font-medium text-muted">
                    Select Resume from Vault (or upload new)
                  </label>
                  <select
                    value={selectedVaultResumeId}
                    onChange={(e) => setSelectedVaultResumeId(e.target.value)}
                    className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
                  >
                    <option value="">-- Upload new PDF below --</option>
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.fileName} (v{r.version}
                        {r.parsedProfile?.verifiedByUser ? " · Verified" : ""})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!selectedVaultResumeId && (
                <label className="flex-1 cursor-pointer truncate rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-muted hover:text-ink">
                  {newResumeName || "Choose Role Resume (.pdf max 10 MB)..."}
                  <input
                    type="file"
                    accept=".pdf"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (file.size > 10 * 1024 * 1024) {
                          pushToast({
                            title: "PDF Too Large",
                            detail: `${file.name} exceeds 10 MB max upload limit.`,
                            tone: "warning",
                          });
                          return;
                        }
                        setNewResumeName(file.name);
                        setNewResumeSizeKb(Math.max(12, Math.round(file.size / 1024)));
                        const b64 = await readFileAsBase64(file);
                        setNewResumeBase64(b64);
                      }
                    }}
                  />
                </label>
              )}
              <button
                type="submit"
                className="shrink-0 rounded bg-ink px-3.5 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
              >
                Save &amp; Map Role
              </button>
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold text-ink">
                      {rp.roleName}
                    </span>
                    <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted">
                      {rp.opportunityType || "both"} · {rp.workMode || "any"}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                    {(rp.requiredSkills || rp.keywords).slice(0, 4).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <ToggleSwitch
                    checked={rp.enabled}
                    onChange={() => toggleRoleProfile(rp.id)}
                    label={`Toggle ${rp.roleName}`}
                  />
                  <button
                    type="button"
                    title="Edit Role"
                    onClick={() => openRoleEditor(rp)}
                    className="rounded border border-line bg-surface p-1 text-muted hover:text-ink"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete Role"
                    onClick={() => deleteRoleProfile(rp.id)}
                    className="rounded border border-line bg-surface p-1 text-muted hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {resumes.length > 0 && (
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] text-muted">
                    Strict Mapped Resume
                  </label>
                  <select
                    value={rp.mappedResumeId || ""}
                    onChange={(e) => {
                      if (e.target.value) {
                        void mapRoleToResume(rp.id, e.target.value);
                      }
                    }}
                    className="w-full rounded border border-line bg-surface px-2 py-1 font-mono text-[11px] text-ink outline-none focus:border-ink"
                  >
                    {!rp.mappedResumeId && (
                      <option value="">{rp.resumeFileName} (inline)</option>
                    )}
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.fileName} (v{r.version})
                      </option>
                    ))}
                  </select>
                </div>
              )}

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
                      e.target.value = "";
                      if (file) {
                        if (file.size > 10 * 1024 * 1024) {
                          pushToast({
                            title: "PDF Too Large",
                            detail: `${file.name} exceeds 10 MB max upload limit.`,
                            tone: "warning",
                          });
                          return;
                        }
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
              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-muted">
                <span>
                  {rp.resumeSizeKb} KB · {rp.dailyQuota ?? 5}/day ·{" "}
                  {(rp.scheduleTimes || ["09:30"]).join(",")}
                </span>
                <span>
                  {rp.preferredExperience || "0-2 yrs"} · {rp.locationPref || "Remote"}
                </span>
              </div>
            </div>
          ))}
        </div>

        {editingRoleId && (
          <form
            onSubmit={handleSaveRoleEdit}
            className="grid grid-cols-1 gap-2.5 rounded-md border border-line bg-canvas p-3.5 sm:grid-cols-12"
          >
            <div className="sm:col-span-12 flex items-center justify-between border-b border-line pb-2">
              <span className="text-[12px] font-semibold text-ink">
                Edit Role Preferences &amp; Daily Limits
              </span>
              <button
                type="button"
                onClick={() => setEditingRoleId(null)}
                className="rounded border border-line bg-surface p-1 text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[10px] font-medium text-muted">Role Name</label>
              <input
                value={roleDraft.roleName}
                onChange={(e) => setRoleDraft((d) => ({ ...d, roleName: e.target.value }))}
                required
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[10px] font-medium text-muted">Required Skills</label>
              <input
                value={roleDraft.skillsText}
                onChange={(e) => setRoleDraft((d) => ({ ...d, skillsText: e.target.value }))}
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium text-muted">Type</label>
              <select
                value={roleDraft.opportunityType}
                onChange={(e) =>
                  setRoleDraft((d) => ({
                    ...d,
                    opportunityType: e.target.value as OpportunityType,
                  }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              >
                <option value="both">Both</option>
                <option value="internship">Internship</option>
                <option value="fulltime">Full-Time</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium text-muted">Work Mode</label>
              <select
                value={roleDraft.workMode}
                onChange={(e) =>
                  setRoleDraft((d) => ({ ...d, workMode: e.target.value as WorkMode }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              >
                <option value="any">Any</option>
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[10px] font-medium text-muted">Experience</label>
              <input
                value={roleDraft.preferredExperience}
                onChange={(e) =>
                  setRoleDraft((d) => ({ ...d, preferredExperience: e.target.value }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[10px] font-medium text-muted">Location</label>
              <input
                value={roleDraft.locationPref}
                onChange={(e) => setRoleDraft((d) => ({ ...d, locationPref: e.target.value }))}
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium text-muted">Daily Limit</label>
              <input
                type="number"
                min={1}
                max={50}
                value={roleDraft.dailyQuota}
                onChange={(e) =>
                  setRoleDraft((d) => ({ ...d, dailyQuota: Number(e.target.value) }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium text-muted">Schedule</label>
              <input
                type="time"
                value={roleDraft.scheduleTime}
                onChange={(e) =>
                  setRoleDraft((d) => ({ ...d, scheduleTime: e.target.value }))
                }
                className="mt-1 w-full rounded border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink"
              />
            </div>
            <div className="sm:col-span-2 flex items-end justify-end">
              <button
                type="submit"
                className="w-full rounded bg-ink px-3 py-1.5 text-[12px] font-medium text-canvas hover:opacity-90"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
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
                Scheduled Times (Auto-Discover + Send):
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
              {mailSettings.scheduleMode === "per-role" && (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  + Role Times Active
                </span>
              )}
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
          onSubmit={async (e) => {
            e.preventDefault();
            if (customCareerUrl.trim()) {
              setRunningDiscovery(true);
              try {
                await discoverInternships(customCareerUrl.trim());
                setCustomCareerUrl("");
              } finally {
                setRunningDiscovery(false);
              }
            }
          }}
          className="flex flex-col gap-2 border-t border-line pt-2.5 sm:flex-row sm:items-center"
        >
          <input
            type="url"
            value={customCareerUrl}
            onChange={(e) => setCustomCareerUrl(e.target.value)}
            placeholder="Optional: paste a public /careers URL to inspect (SSRF-protected) or click Run Auto-Discovery above..."
            className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-ink"
          />
          <button
            type="submit"
            disabled={runningDiscovery}
            className="shrink-0 rounded-md border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-subtle disabled:opacity-60"
          >
            Crawl Career URL
          </button>
        </form>

        {discoveryTelemetry && (
          <div className="space-y-2.5 border-t border-line pt-2.5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-7">
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Listings Scanned</div>
                <div className="font-mono text-[13px] font-semibold text-ink">
                  {discoveryTelemetry.listingsFound}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Fresh (≤30d)</div>
                <div className="font-mono text-[13px] font-semibold text-sky-600 dark:text-sky-400">
                  {discoveryTelemetry.freshListings ?? discoveryTelemetry.activeInternships}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Expired Skipped</div>
                <div className="font-mono text-[13px] font-semibold text-muted">
                  {discoveryTelemetry.expiredSkipped ?? 0}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Matched (≥60%)</div>
                <div className="font-mono text-[13px] font-semibold text-emerald-600 dark:text-emerald-400">
                  {discoveryTelemetry.relevantMatches}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Duplicates Blocked</div>
                <div className="font-mono text-[13px] font-semibold text-ink">
                  {discoveryTelemetry.duplicatesRemoved}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Sites Checked (1x)</div>
                <div className="font-mono text-[13px] font-semibold text-ink">
                  {discoveryTelemetry.websitesChecked ?? discoveryTelemetry.careerPagesChecked}
                </div>
              </div>
              <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
                <div className="text-[10px] text-muted">Verified HR Emails</div>
                <div className="font-mono text-[13px] font-semibold text-emerald-600 dark:text-emerald-400">
                  {discoveryTelemetry.verifiedContacts}
                </div>
              </div>
            </div>

            {Array.isArray(discoveryTelemetry.sourceBreakdown) &&
              discoveryTelemetry.sourceBreakdown.length > 0 && (
                <details className="rounded border border-line bg-canvas px-3 py-2">
                  <summary className="cursor-pointer font-mono text-[11px] font-medium text-ink">
                    Per-Source Scan Breakdown ({discoveryTelemetry.sourceBreakdown.length} sources · {formatRunTimestamp(discoveryTelemetry.createdAt)})
                  </summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px]">
                      <thead>
                        <tr className="border-b border-line text-[10px] text-muted">
                          <th className="py-1 pr-3">Source</th>
                          <th className="py-1 pr-3">Status</th>
                          <th className="py-1 pr-3 text-right">Listings</th>
                          <th className="py-1 pr-3 text-right">Fresh</th>
                          <th className="py-1 pr-3 text-right">Matched</th>
                          <th className="py-1 pr-3 text-right">Dups</th>
                          <th className="py-1 pr-3 text-right">Verified HR</th>
                          <th className="py-1 text-right">Cursor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/60">
                        {discoveryTelemetry.sourceBreakdown.map((sb) => (
                          <tr key={sb.source}>
                            <td className="py-1 pr-3 font-medium text-ink">{sb.source}</td>
                            <td className="py-1 pr-3">
                              <span
                                className={
                                  (sb.status || "checked") === "checked" && !sb.throttled
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : sb.throttled || sb.status === "skipped_throttled"
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-rose-500"
                                }
                              >
                                {sb.throttled ? "skipped_throttled" : sb.status || "checked"}
                              </span>
                            </td>
                            <td className="py-1 pr-3 text-right tabular-nums">{sb.listingsFound}</td>
                            <td className="py-1 pr-3 text-right tabular-nums">{sb.freshListings}</td>
                            <td className="py-1 pr-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                              {sb.relevantMatches}
                            </td>
                            <td className="py-1 pr-3 text-right tabular-nums">{sb.duplicatesSkipped}</td>
                            <td className="py-1 pr-3 text-right tabular-nums">{sb.verifiedContacts}</td>
                            <td className="py-1 text-right tabular-nums text-muted">
                              {typeof sb.nextCursor === "number" ? sb.nextCursor : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
          </div>
        )}
      </Panel>

      {/* Daily 10 Autonomous Email Campaign Progress & Execution Logs */}
      <Panel className="no-print p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-500" />
            <h2 className="text-[14px] font-semibold text-ink">
              Daily 10 Application Campaign Status
            </h2>
            <StatusBadge
              label={
                runningCampaign || campaignStatus?.isRunning
                  ? "Running Discovery + Gmail Loop"
                  : campaignStatus?.campaign.status === "completed"
                    ? "Daily Target Achieved (10/10)"
                    : campaignStatus?.campaign.status === "partial_shortage"
                      ? "Partial · Needs More Verified HR"
                      : campaignStatus?.campaign.status === "error"
                        ? "Blocked / Error"
                        : "Ready"
              }
              tone={
                campaignStatus?.campaign.status === "completed"
                  ? "success"
                  : campaignStatus?.campaign.status === "error"
                    ? "danger"
                    : campaignStatus?.isRunning || runningCampaign
                      ? "info"
                      : "neutral"
              }
            />
          </div>
          <button
            type="button"
            onClick={() => void refreshCampaignStatus()}
            className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh Status
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Daily Target</div>
            <div className="font-mono text-[13px] font-semibold text-ink">
              {campaignStatus?.targetCount ?? 10}
            </div>
          </div>
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Sent Today (Gmail)</div>
            <div className="font-mono text-[13px] font-semibold text-emerald-600 dark:text-emerald-400">
              {campaignStatus?.sentToday ?? sentCount}
            </div>
          </div>
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Remaining</div>
            <div className="font-mono text-[13px] font-semibold text-ink">
              {campaignStatus?.remaining ?? Math.max(0, 10 - sentCount)}
            </div>
          </div>
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Verified HR Ready</div>
            <div className="font-mono text-[13px] font-semibold text-sky-600 dark:text-sky-400">
              {campaignStatus?.readyToEmailCount ?? queuedCount}
            </div>
          </div>
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Apply-Link Leads</div>
            <div className="font-mono text-[13px] font-semibold text-amber-600 dark:text-amber-400">
              {campaignStatus?.applyLinkCount ?? Math.max(0, internships.length - sentCount - queuedCount)}
            </div>
          </div>
          <div className="rounded border border-line bg-canvas px-2.5 py-1.5">
            <div className="text-[10px] text-muted">Failed Today</div>
            <div className="font-mono text-[13px] font-semibold text-rose-500">
              {campaignStatus?.campaign.failedCount ?? 0}
            </div>
          </div>
        </div>

        {(campaignStatus?.campaign.summaryLog?.length || 0) > 0 && (
          <div className="rounded border border-line bg-canvas p-2.5 max-h-36 overflow-y-auto space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              Campaign Execution Logs
            </div>
            {campaignStatus!.campaign.summaryLog.slice(-10).map((line, idx) => (
              <div key={idx} className="font-mono text-[10px] text-muted leading-snug">
                {line}
              </div>
            ))}
          </div>
        )}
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

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", `All (${internships.length})`],
                ["ready", `Ready to Email (${queuedCount})`],
                ["sent", `Sent (${sentCount})`],
                [
                  "apply-link",
                  `Apply Link (${Math.max(0, internships.length - sentCount - queuedCount)})`,
                ],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMailFilterTab(id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  mailFilterTab === id
                    ? "border-ink bg-ink text-canvas"
                    : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        label={
                          job.mailStatus === "sent"
                            ? "Mail Sent"
                            : !job.recipientEmail
                              ? "Apply Link"
                              : job.mailStatus === "queued"
                                ? "Queued"
                                : "Drafted"
                        }
                        tone={
                          job.mailStatus === "sent"
                            ? "success"
                            : !job.recipientEmail
                              ? "warning"
                              : job.mailStatus === "queued"
                                ? "info"
                                : "neutral"
                        }
                      />
                      <span className="font-mono text-[10px] text-muted">
                        {job.atsProvider ? `${job.atsProvider.toUpperCase()} ATS` : job.source}
                      </span>
                    </div>
                    <span className="font-mono text-muted">
                      {job.stipend} ·{" "}
                      {typeof (job.freshnessDays ?? job.matchBreakdown?.freshnessDays) === "number"
                        ? `${job.freshnessDays ?? job.matchBreakdown?.freshnessDays}d ago`
                        : job.postedAgo}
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
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-ink">
                      {activeJob.role}
                    </h2>
                    {activeJob.matchBreakdown && (
                      <StatusBadge
                        label={activeJob.matchBreakdown.tier}
                        tone={
                          activeJob.matchScore >= 85
                            ? "success"
                            : activeJob.matchScore >= 70
                              ? "info"
                              : "warning"
                        }
                      />
                    )}
                  </div>
                  <p className="text-[12px] text-muted">
                    {activeJob.company} ·{" "}
                    {activeJob.recipientEmail || "No public email (Apply Direct)"} ·{" "}
                    <span className="font-mono">
                      {activeJob.atsProvider ? `${activeJob.atsProvider.toUpperCase()} ATS` : activeJob.source}
                    </span>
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

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-[11px] font-medium uppercase tracking-wider text-muted">
                        Recipient HR / Careers Email &amp; Verification
                      </label>
                      <div className="flex items-center gap-1.5">
                        {(() => {
                          const meta = getContactBadgeMeta(
                            activeJob.verificationStatus,
                            Boolean(activeJob.recipientEmail)
                          );
                          return <StatusBadge label={meta.label} tone={meta.tone} />;
                        })()}
                        {!activeJob.recipientEmail && (
                          <button
                            type="button"
                            disabled={enrichingId === activeJob.id}
                            onClick={async () => {
                              setEnrichingId(activeJob.id);
                              try {
                                await enrichOpportunityContact(activeJob.id);
                              } finally {
                                setEnrichingId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                          >
                            {enrichingId === activeJob.id ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <Search className="h-2.5 w-2.5" />
                            )}
                            {enrichingId === activeJob.id ? "Searching HR..." : "Find HR Email"}
                          </button>
                        )}
                        {activeJob.recipientEmail && (
                          <button
                            type="button"
                            onClick={() => suppressEmail(activeJob.recipientEmail, "user_opt_out")}
                            className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] font-medium text-muted hover:text-rose-500"
                            title="Add address to suppression list so it is never emailed"
                          >
                            Suppress / Opt-Out
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      readOnly
                      value={
                        activeJob.recipientEmail ||
                        `No public email published — use Official Apply URL (${activeJob.applyUrl || activeJob.sourceUrl})`
                      }
                      className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-[12px] text-muted"
                    />
                    {activeJob.contactSourceUrl && (
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
                        <span className="truncate">
                          Source:{" "}
                          <a
                            href={activeJob.contactSourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline hover:text-ink"
                          >
                            {activeJob.contactSourceUrl}
                          </a>
                        </span>
                        {activeJob.contactCheckedAt && (
                          <span className="shrink-0">
                            · Checked {formatRunTimestamp(activeJob.contactCheckedAt)}
                          </span>
                        )}
                      </div>
                    )}
                    {activeJob.contactEvidenceSnippet && (
                      <div className="truncate font-mono text-[10px] text-muted/80">
                        Evidence: {activeJob.contactEvidenceSnippet}
                      </div>
                    )}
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
                    <a
                      href={activeJob.applyUrl || activeJob.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-ink"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {activeJob.recipientEmail ? activeJob.sourceUrl : "Open Official Apply Page"}
                    </a>
                    <div className="flex items-center gap-2">
                      {activeJob.mailStatus === "sent" && (
                        <button
                          type="button"
                          onClick={() => sendTailoredMail(activeJob.id)}
                          disabled={
                            !activeJob.recipientEmail ||
                            activeJob.verificationStatus === "invalid_or_bounced" ||
                            activeJob.verificationStatus === "risky_contact" ||
                            activeJob.verificationStatus === "no_public_contact"
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-2 text-[11px] font-medium text-ink hover:bg-subtle disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Resend via Gmail
                        </button>
                      )}
                      <button
                        onClick={() => sendTailoredMail(activeJob.id)}
                        disabled={
                          activeJob.mailStatus === "sent" ||
                          !activeJob.recipientEmail ||
                          activeJob.verificationStatus === "invalid_or_bounced" ||
                          activeJob.verificationStatus === "risky_contact" ||
                          activeJob.verificationStatus === "no_public_contact"
                        }
                        className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-[12px] font-medium text-canvas hover:opacity-90 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {activeJob.mailStatus === "sent"
                          ? "Already Dispatched"
                          : !activeJob.recipientEmail
                            ? "No Verified Public Email"
                            : "Send Mail + Role Resume"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: Role Resume Alignment */}
              {activeTab === "resume" && (
                <div className="mt-4 space-y-4">
                  {activeJob.matchBreakdown && (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {[
                        ["Skills (35%)", activeJob.matchBreakdown.skillsScore],
                        ["Role (25%)", activeJob.matchBreakdown.roleScore],
                        ["Exp (15%)", activeJob.matchBreakdown.experienceScore],
                        ["Edu (10%)", activeJob.matchBreakdown.educationScore],
                        ["Loc (5%)", activeJob.matchBreakdown.locationScore],
                        ["Proj (10%)", activeJob.matchBreakdown.projectsScore],
                      ].map(([label, score]) => (
                        <div
                          key={String(label)}
                          className="rounded border border-line bg-canvas px-2.5 py-1.5 text-center"
                        >
                          <div className="text-[10px] text-muted">{label}</div>
                          <div className="font-mono text-[12px] font-semibold text-ink">
                            {score}%
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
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

      {suppressions.length > 0 && (
        <Panel className="no-print p-4 space-y-2.5">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <h2 className="text-[13px] font-semibold text-ink">
              Suppression &amp; Do-Not-Contact Guard ({suppressions.length})
            </h2>
            <span className="text-[11px] text-muted">
              Suppressed contacts and domains are strictly blocked from outreach
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {suppressions.map((s) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-1.5 rounded border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink"
              >
                {s.email} ({s.reason})
                <button
                  type="button"
                  onClick={() => removeSuppressedEmail(s.email)}
                  className="text-muted hover:text-ink"
                  title="Remove from suppression list"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
