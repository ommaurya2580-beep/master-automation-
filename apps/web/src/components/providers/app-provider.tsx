"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  disconnectVaultCredential,
  fetchGatewayHealth,
  fetchVaultCredentials,
  loginWithGateway,
  registerWithGateway,
  saveVaultCredential,
} from "@/lib/api-client";
import {
  DEFAULT_USER_SESSION,
  INITIAL_ACTIVITY,
  INITIAL_COPILOT_QUEUE,
  INITIAL_CREDENTIALS,
  INITIAL_INTERNSHIPS,
  INITIAL_REPOS,
  INITIAL_ROLE_PROFILES,
  INITIAL_SERVICES,
} from "@/lib/mock-data";
import {
  ActivityEvent,
  CommitPolicy,
  CopilotApplication,
  EnvironmentMode,
  InternshipOpportunity,
  ManagedRepo,
  RoleResumeProfile,
  ServiceHealth,
  ThemeMode,
  UserSession,
  VaultCredential,
} from "@/lib/types";

export interface ToastNotice {
  id: string;
  title: string;
  detail?: string;
  tone: "success" | "warning" | "info";
}

interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  envMode: EnvironmentMode;
  setEnvMode: (mode: EnvironmentMode) => void;
  session: UserSession | null;
  signInDemo: (email: string) => void;
  authenticateGateway: (
    email: string,
    password: string,
    mode: "login" | "register",
    name?: string
  ) => Promise<void>;
  signOut: () => void;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  repos: ManagedRepo[];
  toggleRepoEnabled: (repoId: string) => void;
  updateRepoPolicy: (repoId: string, policy: CommitPolicy) => void;
  runRepoScan: (repoId?: string) => void;
  approveRepoPatch: (repoId: string) => void;
  internships: InternshipOpportunity[];
  roleProfiles: RoleResumeProfile[];
  addRoleProfile: (
    roleName: string,
    keywords: string[],
    resumeFileName: string,
    resumeSizeKb: number
  ) => void;
  updateRoleResumeFile: (
    roleId: string,
    resumeFileName: string,
    resumeSizeKb: number
  ) => void;
  toggleRoleProfile: (roleId: string) => void;
  assignJobResume: (jobId: string, roleId: string) => void;
  discoverInternships: () => void;
  updateEmailDraft: (jobId: string, subject: string, body: string) => void;
  sendTailoredMail: (jobId: string) => void;
  sendAllQueuedMails: () => void;
  autoSendDailyMail: boolean;
  setAutoSendDailyMail: (val: boolean) => void;
  dailyMailCap: number;
  setDailyMailCap: (cap: number) => void;
  copilotQueue: CopilotApplication[];
  runCopilotBatch: () => void;
  resumePausedApplication: (appId: string) => void;
  skipApplication: (appId: string) => void;
  updateScreeningAnswer: (appId: string, qIndex: number, answer: string) => void;
  services: ServiceHealth[];
  pingServices: () => void;
  credentials: VaultCredential[];
  toggleCredential: (credId: string, newValue?: string) => void;
  slmPrimaryModel: string;
  setSlmPrimaryModel: (model: string) => void;
  slmFallbackEnabled: boolean;
  setSlmFallbackEnabled: (val: boolean) => void;
  activities: ActivityEvent[];
  toasts: ToastNotice[];
  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastNotice, "id">) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const STORAGE_KEY = "cadence_workbench_state_v2";

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [envMode, setEnvMode] = useState<EnvironmentMode>("gateway");
  const [session, setSession] = useState<UserSession | null>(DEFAULT_USER_SESSION);
  const [commandOpen, setCommandOpen] = useState(false);

  const [repos, setRepos] = useState<ManagedRepo[]>(INITIAL_REPOS);
  const [roleProfiles, setRoleProfiles] = useState<RoleResumeProfile[]>(
    INITIAL_ROLE_PROFILES
  );
  const [internships, setInternships] = useState<InternshipOpportunity[]>(INITIAL_INTERNSHIPS);
  const [autoSendDailyMail, setAutoSendDailyMail] = useState(false);
  const [dailyMailCap, setDailyMailCap] = useState(15);
  const [copilotQueue, setCopilotQueue] = useState<CopilotApplication[]>(INITIAL_COPILOT_QUEUE);
  const [services, setServices] = useState<ServiceHealth[]>(INITIAL_SERVICES);
  const [credentials, setCredentials] = useState<VaultCredential[]>(INITIAL_CREDENTIALS);
  const [slmPrimaryModel, setSlmPrimaryModel] = useState("qwen2.5-coder:7b");
  const [slmFallbackEnabled, setSlmFallbackEnabled] = useState(true);
  const [activities, setActivities] = useState<ActivityEvent[]>(INITIAL_ACTIVITY);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Hydrate persisted preferences & state without hydration mismatch
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const savedTheme = window.localStorage.getItem("cadence_theme") as ThemeMode | null;
        if (savedTheme === "dark" || savedTheme === "light") {
          setTheme(savedTheme);
        }
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.repos)) setRepos(parsed.repos);
          if (Array.isArray(parsed.roleProfiles)) setRoleProfiles(parsed.roleProfiles);
          if (Array.isArray(parsed.internships)) setInternships(parsed.internships);
          if (Array.isArray(parsed.copilotQueue)) setCopilotQueue(parsed.copilotQueue);
          if (Array.isArray(parsed.activities)) setActivities(parsed.activities);
          if (typeof parsed.slmPrimaryModel === "string") {
            setSlmPrimaryModel(parsed.slmPrimaryModel);
          }
        }
      } catch {
        // Ignore corrupted local storage
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    window.localStorage.setItem("cadence_theme", theme);
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          repos,
          roleProfiles,
          internships,
          copilotQueue,
          activities: activities.slice(0, 20),
          slmPrimaryModel,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [repos, roleProfiles, internships, copilotQueue, activities, slmPrimaryModel]);

  // Global Cmd/Ctrl + K shortcut
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastNotice, "id">) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4200);
    },
    [dismissToast]
  );

  const appendActivity = useCallback(
    (event: Omit<ActivityEvent, "id" | "timestamp">) => {
      const now = new Date();
      const timestamp = now.toTimeString().slice(0, 5);
      setActivities((prev) => [
        {
          id: `evt-${Date.now()}`,
          timestamp,
          ...event,
        },
        ...prev.slice(0, 24),
      ]);
    },
    []
  );

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const signInDemo = useCallback(
    (email: string) => {
      const namePart = email.split("@")[0] || "Developer";
      setSession({
        email,
        name: namePart
          .split(/[._-]/)
          .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
          .join(" "),
        role: "admin",
        jwtTokenPreview: `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${btoa(email).slice(0, 12)}...k9Q`,
        expiresIn: "24h 00m",
      });
      appendActivity({
        module: "auth",
        message: `Issued fresh JWT session for ${email}`,
        detail: "Gateway bearer token refreshed",
        status: "success",
      });
      pushToast({ title: "JWT Session Active", detail: email, tone: "success" });
    },
    [appendActivity, pushToast]
  );

  const authenticateGateway = useCallback(
    async (
      email: string,
      password: string,
      mode: "login" | "register",
      name?: string
    ) => {
      const res =
        mode === "register"
          ? await registerWithGateway(
              email,
              password,
              name || email.split("@")[0] || "Developer"
            )
          : await loginWithGateway(email, password);

      if (res.ok && res.data) {
        const token = res.data.accessToken;
        setSession({
          id: res.data.user.id,
          email: res.data.user.email,
          name: res.data.user.name,
          role: res.data.user.role,
          accessToken: token,
          jwtTokenPreview: `${token.slice(0, 38)}...${token.slice(-6)}`,
          expiresIn: res.data.expiresIn,
        });
        setEnvMode("gateway");
        const vaultRes = await fetchVaultCredentials(token);
        if (vaultRes.ok && vaultRes.data?.credentials) {
          setCredentials(vaultRes.data.credentials);
        }
        appendActivity({
          module: "auth",
          message: `Authenticated ${res.data.user.email} via Gateway :8000`,
          detail: "HS256 JWT issued by auth-vault-service",
          status: "success",
        });
        pushToast({
          title: "Live Gateway JWT Issued",
          detail: res.data.user.email,
          tone: "success",
        });
        return;
      }

      if (res.status === 401 || res.status === 409 || res.status === 400) {
        pushToast({
          title: "Authentication Failed",
          detail: res.error || "Check credentials",
          tone: "warning",
        });
        return;
      }

      // Gateway unreachable fallback
      signInDemo(email);
    },
    [appendActivity, pushToast, signInDemo]
  );

  const signOut = useCallback(() => {
    setSession(null);
    pushToast({ title: "Signed out", detail: "JWT cleared from workspace", tone: "info" });
  }, [pushToast]);

  const toggleRepoEnabled = useCallback((repoId: string) => {
    setRepos((prev) =>
      prev.map((r) => (r.id === repoId ? { ...r, enabled: !r.enabled } : r))
    );
  }, []);

  const updateRepoPolicy = useCallback((repoId: string, policy: CommitPolicy) => {
    setRepos((prev) =>
      prev.map((r) => (r.id === repoId ? { ...r, commitPolicy: policy } : r))
    );
  }, []);

  const runRepoScan = useCallback(
    (repoId?: string) => {
      const target = repoId
        ? repos.find((r) => r.id === repoId)?.fullName
        : "all enabled repositories";
      setRepos((prev) =>
        prev.map((r) => {
          if (repoId && r.id !== repoId) return r;
          if (!repoId && !r.enabled) return r;
          return {
            ...r,
            lastCommitAt: "Scanned just now",
            latestPatch: {
              ...r.latestPatch,
              status: "pending-review",
            },
          };
        })
      );
      appendActivity({
        module: "github",
        message: `SLM maintenance scan completed for ${target}`,
        detail: `Analyzed AST & complexity via ${slmPrimaryModel}`,
        status: "info",
      });
      pushToast({
        title: "Maintenance Scan Complete",
        detail: `Generated clean patch diff for ${target}`,
        tone: "info",
      });
    },
    [appendActivity, pushToast, repos, slmPrimaryModel]
  );

  const approveRepoPatch = useCallback(
    (repoId: string) => {
      const repo = repos.find((r) => r.id === repoId);
      if (!repo) return;
      const nextStatus = repo.commitPolicy === "pr-review" ? "pr-opened" : "pushed";
      const sha = Math.random().toString(16).slice(2, 9);
      setRepos((prev) =>
        prev.map((r) =>
          r.id === repoId
            ? {
                ...r,
                lastCommitAt: "Just now",
                lastCommitSha: sha,
                commitsThisWeek: r.commitsThisWeek + 1,
                openIssuesDetected: Math.max(0, r.openIssuesDetected - 1),
                latestPatch: { ...r.latestPatch, status: nextStatus },
              }
            : r
        )
      );
      appendActivity({
        module: "github",
        message: `${nextStatus === "pr-opened" ? "Opened PR on" : "Committed patch to"} ${repo.fullName} (${sha})`,
        detail: repo.latestPatch.summary,
        status: "success",
      });
      pushToast({
        title: nextStatus === "pr-opened" ? "Pull Request Opened" : "Commit Pushed",
        detail: `${repo.fullName} · ${sha}`,
        tone: "success",
      });
    },
    [appendActivity, pushToast, repos]
  );

  const addRoleProfile = useCallback(
    (
      roleName: string,
      keywords: string[],
      resumeFileName: string,
      resumeSizeKb: number
    ) => {
      const id = `role-${Date.now()}`;
      setRoleProfiles((prev) => [
        ...prev,
        {
          id,
          roleName,
          keywords,
          resumeFileName,
          resumeSizeKb,
          resumeUpdatedAt: "Uploaded just now",
          enabled: true,
        },
      ]);
      appendActivity({
        module: "mail",
        message: `Added target role profile: ${roleName}`,
        detail: `Bound resume ${resumeFileName} (${resumeSizeKb} KB)`,
        status: "success",
      });
      pushToast({
        title: "Role Profile Added",
        detail: `${roleName} → ${resumeFileName}`,
        tone: "success",
      });
    },
    [appendActivity, pushToast]
  );

  const updateRoleResumeFile = useCallback(
    (roleId: string, resumeFileName: string, resumeSizeKb: number) => {
      setRoleProfiles((prev) =>
        prev.map((rp) =>
          rp.id === roleId
            ? {
                ...rp,
                resumeFileName,
                resumeSizeKb,
                resumeUpdatedAt: "Updated just now",
              }
            : rp
        )
      );
      setInternships((prev) =>
        prev.map((j) =>
          j.matchedRoleId === roleId
            ? { ...j, attachedResumeName: resumeFileName }
            : j
        )
      );
      pushToast({
        title: "Role Resume Updated",
        detail: `Attached ${resumeFileName} for all matching roles`,
        tone: "success",
      });
    },
    [pushToast]
  );

  const toggleRoleProfile = useCallback((roleId: string) => {
    setRoleProfiles((prev) =>
      prev.map((rp) => (rp.id === roleId ? { ...rp, enabled: !rp.enabled } : rp))
    );
  }, []);

  const assignJobResume = useCallback(
    (jobId: string, roleId: string) => {
      const targetRole = roleProfiles.find((r) => r.id === roleId);
      if (!targetRole) return;
      setInternships((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                matchedRoleId: targetRole.id,
                attachedResumeName: targetRole.resumeFileName,
              }
            : j
        )
      );
      pushToast({
        title: "Attachment Updated",
        detail: `Switched resume to ${targetRole.resumeFileName}`,
        tone: "info",
      });
    },
    [pushToast, roleProfiles]
  );

  const discoverInternships = useCallback(() => {
    const activeRoles = roleProfiles.filter((r) => r.enabled);
    const chosenRole =
      activeRoles[Math.floor(Math.random() * activeRoles.length)] ??
      roleProfiles[0];
    const newJob: InternshipOpportunity = {
      id: `job-${Date.now()}`,
      role: `${chosenRole?.roleName || "Software Engineering Intern"}`,
      company: "Arcadia Infra",
      location: "Bengaluru · Startup Career",
      stipend: "INR 40,000 / mo",
      source: "Startup Career",
      sourceUrl: "https://arcadiainfra.dev/careers/intern",
      matchedRoleId: chosenRole?.id || "role-fullstack",
      attachedResumeName:
        chosenRole?.resumeFileName || "Om_Maurya_FullStack_Resume.pdf",
      matchScore: 95,
      postedAgo: "Just now",
      techStack: chosenRole?.keywords.slice(0, 5) ?? [
        "TypeScript",
        "Next.js",
        "Python",
      ],
      recipientEmail: "eng-hiring@arcadiainfra.dev",
      mailStatus: "queued",
      jdSummary:
        "Discovered from startup career portal & official site crawler. Looking for an intern matching your configured role skills.",
      tailoredResume: {
        headline: `${chosenRole?.roleName || "Software Intern"} · ${chosenRole?.keywords.slice(0, 3).join(", ")}`,
        targetSummary:
          "Engineering student matching startup requirements with verified project work and role-specific resume attachment.",
        highlightedSkills: chosenRole?.keywords ?? ["TypeScript", "Next.js"],
        featuredProjects: [
          {
            name: "Cadence Career & Repo Ops",
            impact:
              "Unified microservices platform with JWT gateway, AST GitHub maintainer, and multi-role mail automation.",
            stack: ["Next.js", "TypeScript", "FastAPI", "Redis"],
          },
        ],
        atsScore: 95,
      },
      emailDraft: {
        subject: `Application: ${chosenRole?.roleName || "Software Intern"} — Om Maurya`,
        body: `Hi Arcadia Infra Team,

I found your opening on your official careers page for the ${chosenRole?.roleName || "Software Intern"} role.

Based on your stack requirements (${(chosenRole?.keywords ?? ["TypeScript"]).slice(0, 4).join(", ")}), I have attached my dedicated role resume (${chosenRole?.resumeFileName || "Resume.pdf"}) and would welcome a brief technical chat.

Best,
Om Maurya
github.com/om-maurya`,
      },
    };
    setInternships((prev) => [newJob, ...prev]);
    appendActivity({
      module: "mail",
      message: `Crawled startup & official sites → matched ${newJob.company}`,
      detail: `Auto-attached ${newJob.attachedResumeName} + drafted role-specific mail`,
      status: "info",
    });
    pushToast({
      title: "New Startup Role Discovered (95%)",
      detail: `${newJob.company} → Attached ${newJob.attachedResumeName}`,
      tone: "success",
    });
  }, [appendActivity, pushToast, roleProfiles]);

  const updateEmailDraft = useCallback(
    (jobId: string, subject: string, body: string) => {
      setInternships((prev) =>
        prev.map((j) =>
          j.id === jobId ? { ...j, emailDraft: { subject, body } } : j
        )
      );
    },
    []
  );

  const sendTailoredMail = useCallback(
    (jobId: string) => {
      const job = internships.find((j) => j.id === jobId);
      if (!job) return;
      setInternships((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, mailStatus: "sent" } : j))
      );
      appendActivity({
        module: "mail",
        message: `Sent ${job.attachedResumeName} to ${job.company}`,
        detail: `${job.recipientEmail} · Role-tailored pitch dispatched`,
        status: "success",
      });
      pushToast({
        title: "Role Email Dispatched",
        detail: `Sent ${job.attachedResumeName} to ${job.recipientEmail}`,
        tone: "success",
      });
    },
    [appendActivity, internships, pushToast]
  );

  const sendAllQueuedMails = useCallback(() => {
    const alreadySent = internships.filter((j) => j.mailStatus === "sent").length;
    const remainingCap = Math.max(0, dailyMailCap - alreadySent);
    let dispatched = 0;

    setInternships((prev) =>
      prev.map((j) => {
        if (j.mailStatus !== "sent" && dispatched < remainingCap) {
          dispatched += 1;
          return { ...j, mailStatus: "sent" };
        }
        return j;
      })
    );

    if (dispatched > 0) {
      appendActivity({
        module: "mail",
        message: `Daily auto-mail batch sent ${dispatched} role applications`,
        detail: "Matched each opportunity to its dedicated role PDF resume",
        status: "success",
      });
      pushToast({
        title: "Daily Mail Batch Sent",
        detail: `${dispatched} opportunity emails dispatched with role-specific resumes`,
        tone: "success",
      });
    } else {
      pushToast({
        title: "No Pending Mails or Cap Reached",
        detail: `Sent ${alreadySent}/${dailyMailCap} today`,
        tone: "warning",
      });
    }
  }, [appendActivity, dailyMailCap, internships, pushToast]);

  const runCopilotBatch = useCallback(() => {
    let submittedCount = 0;
    setCopilotQueue((prev) =>
      prev.map((item) => {
        if (item.status === "queued" && submittedCount < 2) {
          submittedCount += 1;
          return {
            ...item,
            status: "submitted",
            updatedAt: "Just now",
          };
        }
        return item;
      })
    );
    if (submittedCount > 0) {
      appendActivity({
        module: "copilot",
        message: `Apply Copilot submitted ${submittedCount} queued applications`,
        detail: "Respecting rate limits & screening Q&A pre-fill",
        status: "success",
      });
      pushToast({
        title: "Copilot Batch Completed",
        detail: `${submittedCount} application(s) submitted safely`,
        tone: "success",
      });
    } else {
      pushToast({
        title: "No Queued Items Ready",
        detail: "Resolve paused CAPTCHA checkpoint or add new targets",
        tone: "warning",
      });
    }
  }, [appendActivity, pushToast]);

  const resumePausedApplication = useCallback(
    (appId: string) => {
      const target = copilotQueue.find((a) => a.id === appId);
      if (!target) return;
      setCopilotQueue((prev) =>
        prev.map((a) =>
          a.id === appId
            ? {
                ...a,
                status: "submitted",
                pauseReason: undefined,
                updatedAt: "Resumed & submitted just now",
              }
            : a
        )
      );
      appendActivity({
        module: "copilot",
        message: `Resumed & submitted ${target.company} (${target.role})`,
        detail: "User completed human verification checkpoint",
        status: "success",
      });
      pushToast({
        title: "Application Resumed & Submitted",
        detail: `${target.company} — ${target.role}`,
        tone: "success",
      });
    },
    [appendActivity, copilotQueue, pushToast]
  );

  const skipApplication = useCallback((appId: string) => {
    setCopilotQueue((prev) =>
      prev.map((a) =>
        a.id === appId ? { ...a, status: "skipped", updatedAt: "Skipped" } : a
      )
    );
  }, []);

  const updateScreeningAnswer = useCallback(
    (appId: string, qIndex: number, answer: string) => {
      setCopilotQueue((prev) =>
        prev.map((a) => {
          if (a.id !== appId) return a;
          const nextQs = a.screeningQuestions.map((q, idx) =>
            idx === qIndex ? { ...q, generatedAnswer: answer } : q
          );
          return { ...a, screeningQuestions: nextQs };
        })
      );
    },
    []
  );

  const pingServices = useCallback(async () => {
    if (envMode === "gateway") {
      const res = await fetchGatewayHealth();
      if (res.ok && res.data) {
        setServices([res.data.gateway, ...res.data.services]);
        const upCount = [res.data.gateway, ...res.data.services].filter(
          (s) => s.status === "healthy"
        ).length;
        pushToast({
          title: "Live Gateway Health Mesh",
          detail: `${upCount}/6 services online via :8000`,
          tone: "success",
        });
        return;
      }
    }
    setServices((prev) =>
      prev.map((s) => ({
        ...s,
        latencyMs: Math.max(8, Math.round(s.latencyMs * (0.85 + Math.random() * 0.3))),
      }))
    );
    pushToast({
      title: "Sandbox Health Probe",
      detail: "Simulated probe (start Gateway :8000 for live mesh)",
      tone: "info",
    });
  }, [envMode, pushToast]);

  const toggleCredential = useCallback(
    async (credId: string, newValue?: string) => {
      const current = credentials.find((c) => c.id === credId);
      if (envMode === "gateway" && session?.accessToken && current) {
        if (newValue) {
          const res = await saveVaultCredential(session.accessToken, {
            id: current.id,
            provider: current.provider,
            label: current.label,
            secret: newValue,
            scopes: current.scopes,
          });
          if (res.ok && res.data?.credential) {
            setCredentials((prev) =>
              prev.map((c) => (c.id === credId ? res.data!.credential : c))
            );
            pushToast({
              title: "Saved to AES-256 Vault (:8001)",
              detail: `${current.provider} encrypted on disk`,
              tone: "success",
            });
            return;
          }
        } else if (current.connected) {
          const res = await disconnectVaultCredential(session.accessToken, credId);
          if (res.ok) {
            setCredentials((prev) =>
              prev.map((c) =>
                c.id === credId
                  ? { ...c, connected: false, lastVerified: "Disconnected" }
                  : c
              )
            );
            pushToast({
              title: "Credential Disconnected",
              detail: current.provider,
              tone: "info",
            });
            return;
          }
        }
      }

      setCredentials((prev) =>
        prev.map((c) => {
          if (c.id !== credId) return c;
          const nextConnected = newValue ? true : !c.connected;
          return {
            ...c,
            connected: nextConnected,
            maskedValue: newValue
              ? `${newValue.slice(0, 4)}••••••••${newValue.slice(-4)}`
              : c.maskedValue,
            lastVerified: nextConnected ? "Verified just now" : "Disconnected",
          };
        })
      );
      pushToast({
        title: "Credential Vault Updated",
        detail: "AES-256 encrypted record updated",
        tone: "info",
      });
    },
    [credentials, envMode, pushToast, session]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      theme,
      toggleTheme,
      envMode,
      setEnvMode,
      session,
      signInDemo,
      authenticateGateway,
      signOut,
      commandOpen,
      setCommandOpen,
      repos,
      toggleRepoEnabled,
      updateRepoPolicy,
      runRepoScan,
      approveRepoPatch,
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
      copilotQueue,
      runCopilotBatch,
      resumePausedApplication,
      skipApplication,
      updateScreeningAnswer,
      services,
      pingServices,
      credentials,
      toggleCredential,
      slmPrimaryModel,
      setSlmPrimaryModel,
      slmFallbackEnabled,
      setSlmFallbackEnabled,
      activities,
      toasts,
      dismissToast,
      pushToast,
    }),
    [
      theme,
      toggleTheme,
      envMode,
      session,
      signInDemo,
      authenticateGateway,
      signOut,
      commandOpen,
      repos,
      toggleRepoEnabled,
      updateRepoPolicy,
      runRepoScan,
      approveRepoPatch,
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
      dailyMailCap,
      copilotQueue,
      runCopilotBatch,
      resumePausedApplication,
      skipApplication,
      updateScreeningAnswer,
      services,
      pingServices,
      credentials,
      toggleCredential,
      slmPrimaryModel,
      slmFallbackEnabled,
      activities,
      toasts,
      dismissToast,
      pushToast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
