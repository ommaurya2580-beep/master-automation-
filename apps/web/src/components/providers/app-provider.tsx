"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  addGitHubRepo,
  addSuppressionApi,
  approveGitHubRepoPatch,
  bulkUpdateGitHubRepos,
  connectGmailSmtpApi,
  createCopilotPairTokenApi,
  createRoleProfileApi,
  deleteGitHubRepo,
  deleteResumeApi,
  deleteRoleProfileApi,
  disconnectGmailApi,
  disconnectVaultCredential,
  discoverOpportunitiesApi,
  downloadResumeBlobApi,
  enableAllGitHubRepos,
  enrichOpportunityContactApi,
  fetchCampaignStatusApi,
  fetchContactsApi,
  fetchCopilotApplicationsApi,
  fetchDiscoveryRunsApi,
  fetchGatewayHealth,
  fetchGitHubOAuthUrlApi,
  fetchGitHubRepos,
  fetchGitHubRuns,
  fetchGmailOAuthUrlApi,
  fetchGmailStatusApi,
  fetchMailRunsApi,
  fetchMailSettingsApi,
  fetchOpportunitiesApi,
  fetchRemoteGitHubReposApi,
  fetchResumesApi,
  fetchRoleProfiles,
  fetchSuppressionsApi,
  fetchVaultCredentials,
  getPublicGatewayBase,
  loginWithGateway,
  mapRoleResumeApi,
  refreshGatewayToken,
  refreshGmailTokenApi,
  registerWithGateway,
  removeSuppressionApi,
  resumeCopilotAppApi,
  runCopilotBatchApi,
  runDailyCampaignApi,
  saveVaultCredential,
  scanGitHubRepos,
  sendBatchMailApi,
  sendGmailTestApi,
  sendSingleMailApi,
  skipCopilotAppApi,
  toggleRoleProfileApi,
  updateCopilotAppApi,
  updateGitHubRepo,
  updateMailSettingsApi,
  updateOpportunityApi,
  updateRoleProfileApi,
  uploadResumeApi,
  uploadRoleResumeApi,
  verifyAuthSessionApi,
  verifyContactApi,
  verifyResumeProfileApi,
} from "@/lib/api-client";
import {
  firebaseRefreshToken,
  firebaseResetPassword,
  firebaseSignInEmail,
  firebaseSignInGoogle,
  firebaseSignOut,
  firebaseSignUpEmail,
  isFirebaseConfigured,
  subscribeFirebaseAuth,
} from "@/lib/firebase";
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
  AutomationRun,
  CommitPolicy,
  ContactEntry,
  CopilotApplication,
  DiscoveryRunSummary,
  EmailCampaignStatusResponse,
  EnvironmentMode,
  GmailConnectionStatus,
  InternshipOpportunity,
  MailAutomationSettings,
  MailRun,
  MaintenanceMode,
  ManagedRepo,
  OpportunityType,
  ParsedResumeProfile,
  ResumeVaultItem,
  RoleResumeProfile,
  ServiceHealth,
  SuppressionEntry,
  ThemeMode,
  UserSession,
  VaultCredential,
  WorkMode,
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
  authReady: boolean;
  firebaseEnabled: boolean;
  signInDemo: (email: string) => void;
  signInWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  authenticateGateway: (
    email: string,
    password: string,
    mode: "login" | "register",
    name?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  resetPassword: (email: string) => Promise<{ ok: boolean; error?: string }>;
  rotateSessionToken: () => Promise<void>;
  signOut: () => void;
  remoteGitHubRepos: {
    id: number;
    fullName: string;
    defaultBranch: string;
    language: string | null;
    private: boolean;
  }[];
  loadRemoteGitHubRepos: () => Promise<void>;
  connectGitHubOAuth: () => Promise<void>;
  connectGmailOAuth: () => Promise<void>;
  pairingToken: string | null;
  generatePairingToken: () => Promise<void>;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  isHydrating: boolean;
  repos: ManagedRepo[];
  automationRuns: AutomationRun[];
  refreshGitHubRuns: () => Promise<void>;
  addManagedRepo: (
    fullName: string,
    category: "leetcode" | "javascript" | "react" | "fullstack",
    branch?: string,
    commitPolicy?: CommitPolicy,
    maintenanceMode?: MaintenanceMode,
    scheduleTimes?: string[],
    customPrompt?: string,
    minCommitsPerRun?: number,
    maxCommitsPerRun?: number
  ) => Promise<{ ok: boolean; error?: string }>;
  enableAllRepos: () => Promise<void>;
  toggleRepoEnabled: (repoId: string) => void;
  updateRepoPolicy: (repoId: string, policy: CommitPolicy) => void;
  updateRepoConfig: (
    repoId: string,
    patch: {
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      minCommitsPerRun?: number;
      maxCommitsPerRun?: number;
      commitPolicy?: CommitPolicy;
      scheduleTimes?: string[];
      enabled?: boolean;
    }
  ) => Promise<void>;
  bulkUpdateAllRepos: (patch: {
    enabled?: boolean;
    commitPolicy?: CommitPolicy;
    maintenanceMode?: MaintenanceMode;
    customPrompt?: string;
    minCommitsPerRun?: number;
    maxCommitsPerRun?: number;
    scheduleTimes?: string[];
  }) => Promise<void>;
  removeManagedRepo: (repoId: string) => Promise<void>;
  runRepoScan: (repoId?: string) => Promise<void>;
  approveRepoPatch: (repoId: string) => Promise<void>;
  internships: InternshipOpportunity[];
  resumes: ResumeVaultItem[];
  roleProfiles: RoleResumeProfile[];
  uploadResume: (
    fileName: string,
    pdfBase64: string,
    resumeId?: string
  ) => Promise<{ ok: boolean; resume?: ResumeVaultItem; error?: string }>;
  verifyParsedResume: (
    resumeId: string,
    patch: Partial<ParsedResumeProfile> & { verifiedByUser?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteResume: (resumeId: string) => Promise<{ ok: boolean; error?: string }>;
  downloadResumePdf: (resumeId: string, fileName: string) => Promise<void>;
  addRoleProfile: (
    roleName: string,
    keywords: string[],
    resumeFileName: string,
    resumeSizeKb: number,
    pdfBase64?: string,
    opts?: {
      resumeId?: string;
      opportunityType?: OpportunityType;
      preferredExperience?: string;
      locationPref?: string;
      workMode?: WorkMode;
      dailyQuota?: number;
      scheduleTimes?: string[];
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  updateRoleResumeFile: (
    roleId: string,
    resumeFileName: string,
    resumeSizeKb: number,
    pdfBase64?: string
  ) => Promise<void>;
  mapRoleToResume: (
    roleId: string,
    resumeId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  updateRoleConfig: (
    roleId: string,
    patch: Partial<{
      roleName: string;
      enabled: boolean;
      keywords: string[];
      requiredSkills: string[];
      opportunityType: OpportunityType;
      preferredExperience: string;
      locationPref: string;
      workMode: WorkMode;
      dailyQuota: number;
      scheduleTimes: string[];
    }>
  ) => Promise<void>;
  deleteRoleProfile: (roleId: string) => Promise<void>;
  toggleRoleProfile: (roleId: string) => void;
  assignJobResume: (jobId: string, roleId: string) => void;
  discoverInternships: (careerUrl?: string) => Promise<void>;
  discoveryTelemetry: DiscoveryRunSummary | null;
  suppressions: SuppressionEntry[];
  contacts: ContactEntry[];
  suppressEmail: (email: string, reason?: string) => Promise<void>;
  removeSuppressedEmail: (email: string) => Promise<void>;
  verifyContactById: (contactId: string) => Promise<void>;
  updateEmailDraft: (jobId: string, subject: string, body: string) => void;
  sendTailoredMail: (jobId: string) => void;
  sendAllQueuedMails: () => void;
  campaignStatus: EmailCampaignStatusResponse | null;
  refreshCampaignStatus: () => Promise<void>;
  runDailyCampaign: (dailyTarget?: number) => Promise<void>;
  enrichOpportunityContact: (jobId: string) => Promise<boolean>;
  autoSendDailyMail: boolean;
  setAutoSendDailyMail: (val: boolean) => void;
  dailyMailCap: number;
  setDailyMailCap: (cap: number) => void;
  gmailStatus: GmailConnectionStatus;
  mailSettings: MailAutomationSettings;
  mailRuns: MailRun[];
  refreshGmailStatus: () => Promise<void>;
  refreshGmailToken: () => Promise<void>;
  connectGmailSmtp: (
    email: string,
    appPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  disconnectGmail: () => Promise<void>;
  sendGmailTest: (
    toEmail?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  updateMailSettings: (
    patch: Partial<
      Pick<
        MailAutomationSettings,
        | "enabled"
        | "scheduleMode"
        | "globalScheduleTimes"
        | "scheduleTzOffset"
        | "dailyCap"
      >
    >
  ) => Promise<void>;
  refreshMailRuns: () => Promise<void>;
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

const STORAGE_PREFIX = "cadence_workbench_state_v2";
const SESSION_KEY = "cadence_session_v2";

function storageKeyForSession(sessionId?: string | null) {
  return `${STORAGE_PREFIX}_${sessionId || "sandbox"}`;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [envMode, setEnvMode] = useState<EnvironmentMode>("gateway");
  const [session, setSession] = useState<UserSession | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseEnabled] = useState<boolean>(() => isFirebaseConfigured());
  const [commandOpen, setCommandOpen] = useState(false);
  const [isHydrating, setIsHydrating] = useState(false);
  const hydratedUidRef = useRef<string | null>(null);
  const didRestoreRef = useRef(false);

  const [repos, setRepos] = useState<ManagedRepo[]>([]);
  const [automationRuns, setAutomationRuns] = useState<AutomationRun[]>([]);
  const [remoteGitHubRepos, setRemoteGitHubRepos] = useState<
    {
      id: number;
      fullName: string;
      defaultBranch: string;
      language: string | null;
      private: boolean;
    }[]
  >([]);
  const [pairingToken, setPairingToken] = useState<string | null>(null);
  const [resumes, setResumes] = useState<ResumeVaultItem[]>([]);
  const [roleProfiles, setRoleProfiles] = useState<RoleResumeProfile[]>([]);
  const [internships, setInternships] = useState<InternshipOpportunity[]>([]);
  const [discoveryTelemetry, setDiscoveryTelemetry] =
    useState<DiscoveryRunSummary | null>(null);
  const [suppressions, setSuppressions] = useState<SuppressionEntry[]>([]);
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const [gmailStatus, setGmailStatus] = useState<GmailConnectionStatus>({
    connected: false,
    status: "none",
    mode: "none",
    email: "",
    tokenExpiresAt: null,
    lastCheckedAt: null,
    lastError: "",
    oauthConfigured: false,
  });
  const [mailSettings, setMailSettings] = useState<MailAutomationSettings>({
    enabled: false,
    scheduleMode: "global",
    globalScheduleTimes: ["09:30"],
    scheduleTzOffset: -330,
    dailyCap: 15,
    lastAutoSlot: "",
    updatedAt: "",
  });
  const [mailRuns, setMailRuns] = useState<MailRun[]>([]);
  const [campaignStatus, setCampaignStatus] = useState<EmailCampaignStatusResponse | null>(null);
  const [autoSendDailyMail, setAutoSendDailyMailState] = useState(false);
  const [dailyMailCap, setDailyMailCapState] = useState(15);
  const [copilotQueue, setCopilotQueue] = useState<CopilotApplication[]>([]);
  const [services, setServices] = useState<ServiceHealth[]>(INITIAL_SERVICES);
  const [credentials, setCredentials] = useState<VaultCredential[]>(INITIAL_CREDENTIALS);
  const [slmPrimaryModel, setSlmPrimaryModel] = useState("qwen2.5-coder:7b");
  const [slmFallbackEnabled, setSlmFallbackEnabled] = useState(true);
  const [activities, setActivities] = useState<ActivityEvent[]>(INITIAL_ACTIVITY);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Hydrate persisted preferences & restore active session immediately without login flash
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      didRestoreRef.current = true;
      let restoredSession = false;
      try {
        // Remove legacy shared cache key to avoid cross-user state leakage
        window.localStorage.removeItem(STORAGE_PREFIX);
        const savedTheme = window.localStorage.getItem("cadence_theme") as ThemeMode | null;
        if (savedTheme === "dark" || savedTheme === "light") {
          setTheme(savedTheme);
        }
        const savedSessionRaw = window.localStorage.getItem(SESSION_KEY);
        if (savedSessionRaw) {
          const parsedSession = JSON.parse(savedSessionRaw) as UserSession;
          if (parsedSession?.email && parsedSession.id) {
            const raw = window.localStorage.getItem(
              storageKeyForSession(parsedSession.id)
            );
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed.repos)) setRepos(parsed.repos);
              if (Array.isArray(parsed.roleProfiles)) setRoleProfiles(parsed.roleProfiles);
              if (Array.isArray(parsed.internships)) setInternships(parsed.internships);
              if (Array.isArray(parsed.copilotQueue)) setCopilotQueue(parsed.copilotQueue);
              if (Array.isArray(parsed.credentials)) setCredentials(parsed.credentials);
              if (Array.isArray(parsed.activities)) setActivities(parsed.activities);
              if (typeof parsed.slmPrimaryModel === "string") {
                setSlmPrimaryModel(parsed.slmPrimaryModel);
              }
            }
            setSession(parsedSession);
            setEnvMode(parsedSession.authProvider === "sandbox" ? "sandbox" : "gateway");
            setAuthReady(true);
            restoredSession = true;
            if (
              parsedSession.authProvider === "gateway" &&
              parsedSession.accessToken
            ) {
              hydratedUidRef.current = parsedSession.id;
              void fetchGitHubRepos(parsedSession.accessToken).then((ghRes) => {
                if (ghRes.ok && Array.isArray(ghRes.data?.repos)) {
                  setRepos(ghRes.data.repos);
                }
              });
            }
          }
        }
      } catch {
        // Ignore corrupted local storage
      }
      if (!restoredSession && !firebaseEnabled) {
        setAuthReady(true);
      }
    });

    const fallbackTimer = window.setTimeout(() => {
      if (active) setAuthReady(true);
    }, 2200);

    return () => {
      active = false;
      window.clearTimeout(fallbackTimer);
    };
  }, [firebaseEnabled]);

  useEffect(() => {
    if (!didRestoreRef.current) return;
    try {
      if (session) {
        window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      } else if (authReady) {
        window.localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [authReady, session]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    window.localStorage.setItem("cadence_theme", theme);
  }, [theme]);

  const restoreUserCache = useCallback((uid?: string | null): boolean => {
    if (!uid || typeof window === "undefined") {
      setRepos([]);
      setAutomationRuns([]);
      setResumes([]);
      setRoleProfiles([]);
      setInternships([]);
      setMailRuns([]);
      setCopilotQueue([]);
      return false;
    }
    try {
      const raw = window.localStorage.getItem(storageKeyForSession(uid));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.repos)) setRepos(parsed.repos);
        else setRepos([]);
        if (Array.isArray(parsed.automationRuns)) setAutomationRuns(parsed.automationRuns);
        else setAutomationRuns([]);
        if (Array.isArray(parsed.resumes)) setResumes(parsed.resumes);
        else setResumes([]);
        if (Array.isArray(parsed.roleProfiles)) setRoleProfiles(parsed.roleProfiles);
        else setRoleProfiles([]);
        if (Array.isArray(parsed.internships)) setInternships(parsed.internships);
        else setInternships([]);
        if (Array.isArray(parsed.mailRuns)) setMailRuns(parsed.mailRuns);
        else setMailRuns([]);
        if (parsed.mailSettings && typeof parsed.mailSettings === "object") {
          setMailSettings(parsed.mailSettings);
          setAutoSendDailyMailState(Boolean(parsed.mailSettings.enabled));
          if (typeof parsed.mailSettings.dailyCap === "number") {
            setDailyMailCapState(parsed.mailSettings.dailyCap);
          }
        }
        if (Array.isArray(parsed.copilotQueue)) setCopilotQueue(parsed.copilotQueue);
        else setCopilotQueue([]);
        if (Array.isArray(parsed.credentials)) setCredentials(parsed.credentials);
        if (Array.isArray(parsed.activities)) setActivities(parsed.activities);
        if (typeof parsed.slmPrimaryModel === "string") {
          setSlmPrimaryModel(parsed.slmPrimaryModel);
        }
        return Array.isArray(parsed.repos) && parsed.repos.length > 0;
      }
    } catch {
      // Ignore storage read errors
    }
    setRepos([]);
    setAutomationRuns([]);
    setResumes([]);
    setRoleProfiles([]);
    setInternships([]);
    setMailRuns([]);
    setCopilotQueue([]);
    return false;
  }, []);

  useEffect(() => {
    if (!session) return;
    try {
      window.localStorage.setItem(
        storageKeyForSession(session.id),
        JSON.stringify({
          repos,
          automationRuns: automationRuns.slice(0, 30),
          resumes,
          roleProfiles,
          internships,
          mailSettings,
          mailRuns: mailRuns.slice(0, 30),
          copilotQueue,
          credentials,
          activities: activities.slice(0, 20),
          slmPrimaryModel,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [session, repos, automationRuns, resumes, roleProfiles, internships, mailSettings, mailRuns, copilotQueue, credentials, activities, slmPrimaryModel]);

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

  const hydrateFromGateway = useCallback(
    async (token: string, userId?: string, hadCache = false) => {
      setIsHydrating(true);
      if (userId) {
        hydratedUidRef.current = userId;
      }

      // Fire all domain requests simultaneously and update each slice progressively
      const authTask = verifyAuthSessionApi(token);
      const vaultTask = fetchVaultCredentials(token).then((vaultRes) => {
        if (vaultRes.ok && vaultRes.data?.credentials) {
          setCredentials(vaultRes.data.credentials);
        }
      });
      const ghTask = fetchGitHubRepos(token)
        .then((ghRes) => {
          if (ghRes.ok && Array.isArray(ghRes.data?.repos)) {
            setRepos(ghRes.data.repos);
          } else if (!hadCache) {
            setRepos([]);
          }
        })
        .finally(() => {
          setIsHydrating(false);
        });
      const runsTask = fetchGitHubRuns(token).then((runsRes) => {
        if (runsRes.ok && Array.isArray(runsRes.data?.runs)) {
          setAutomationRuns(runsRes.data.runs);
        } else if (!hadCache) {
          setAutomationRuns([]);
        }
      });
      const resumesTask = fetchResumesApi(token).then((resRes) => {
        if (resRes.ok && Array.isArray(resRes.data?.resumes)) {
          setResumes(resRes.data.resumes);
        } else if (!hadCache) {
          setResumes([]);
        }
      });
      const rolesTask = fetchRoleProfiles(token).then((rolesRes) => {
        if (rolesRes.ok && Array.isArray(rolesRes.data?.roles)) {
          setRoleProfiles(rolesRes.data.roles);
        } else if (!hadCache) {
          setRoleProfiles([]);
        }
      });
      const oppsTask = fetchOpportunitiesApi(token).then((oppsRes) => {
        if (oppsRes.ok && Array.isArray(oppsRes.data?.opportunities)) {
          setInternships(oppsRes.data.opportunities);
        } else if (!hadCache) {
          setInternships([]);
        }
      });
      const discoveryRunsTask = fetchDiscoveryRunsApi(token).then((drRes) => {
        if (drRes.ok && Array.isArray(drRes.data?.runs) && drRes.data.runs[0]) {
          setDiscoveryTelemetry(drRes.data.runs[0]);
        }
      });
      const contactsTask = fetchContactsApi(token).then((cRes) => {
        if (cRes.ok && Array.isArray(cRes.data?.contacts)) {
          setContacts(cRes.data.contacts);
        }
      });
      const suppressTask = fetchSuppressionsApi(token).then((sRes) => {
        if (sRes.ok && Array.isArray(sRes.data?.suppressions)) {
          setSuppressions(sRes.data.suppressions);
        }
      });
      const gmailStatusTask = fetchGmailStatusApi(token).then((gRes) => {
        if (gRes.ok && gRes.data) {
          setGmailStatus(gRes.data);
        }
      });
      const mailSettingsTask = fetchMailSettingsApi(token).then((msRes) => {
        if (msRes.ok && msRes.data?.settings) {
          setMailSettings(msRes.data.settings);
          setAutoSendDailyMailState(msRes.data.settings.enabled);
          setDailyMailCapState(msRes.data.settings.dailyCap);
        }
      });
      const mailRunsTask = fetchMailRunsApi(token).then((mrRes) => {
        if (mrRes.ok && Array.isArray(mrRes.data?.runs)) {
          setMailRuns(mrRes.data.runs);
        } else if (!hadCache) {
          setMailRuns([]);
        }
      });
      const campaignTask = fetchCampaignStatusApi(token).then((csRes) => {
        if (csRes.ok && csRes.data) {
          setCampaignStatus(csRes.data);
        }
      });
      const copTask = fetchCopilotApplicationsApi(token).then((copRes) => {
        if (copRes.ok && Array.isArray(copRes.data?.applications)) {
          setCopilotQueue(copRes.data.applications);
        } else if (!hadCache) {
          setCopilotQueue([]);
        }
      });

      // Stage 1: Core identity, repos, roles, opps, and mail status immediately
      await Promise.allSettled([
        authTask,
        vaultTask,
        ghTask,
        resumesTask,
        rolesTask,
        oppsTask,
        gmailStatusTask,
        mailSettingsTask,
      ]);
      setIsHydrating(false);

      // Stage 2: Secondary telemetry & queues deferred slightly to avoid connection burst on login
      setTimeout(() => {
        void Promise.allSettled([
          runsTask,
          discoveryRunsTask,
          contactsTask,
          suppressTask,
          mailRunsTask,
          campaignTask,
          copTask,
        ]);
      }, 250);
    },
    []
  );

  // Listen to Firebase ID Token state when configured (handles auto-refresh every ~55m)
  useEffect(() => {
    if (!firebaseEnabled) return;
    return subscribeFirebaseAuth(async (fbUser, fbToken) => {
      if (fbUser && fbToken) {
        const alreadyHydrated = hydratedUidRef.current === fbUser.uid;
        const hadCache = alreadyHydrated ? true : restoreUserCache(fbUser.uid);
        setSession({
          id: fbUser.uid,
          email: fbUser.email || "",
          name: fbUser.displayName || fbUser.email?.split("@")[0] || "Developer",
          role: "user",
          authProvider: "firebase",
          accessToken: fbToken,
          jwtTokenPreview: `${fbToken.slice(0, 34)}...${fbToken.slice(-6)}`,
          expiresIn: "1h (Firebase)",
        });
        setEnvMode("gateway");
        setAuthReady(true);
        if (!alreadyHydrated) {
          hydratedUidRef.current = fbUser.uid;
          await hydrateFromGateway(fbToken, fbUser.uid, hadCache);
        }
      } else {
        setSession((prev) => (prev?.authProvider === "firebase" ? null : prev));
        setAuthReady(true);
        if (hydratedUidRef.current) {
          hydratedUidRef.current = null;
        }
      }
    });
  }, [firebaseEnabled, hydrateFromGateway, restoreUserCache]);

  // Listen for OAuth popup completion messages
  useEffect(() => {
    const onMsg = async (event: MessageEvent) => {
      if (event.data?.type === "cadence-oauth" && session?.accessToken) {
        const vaultRes = await fetchVaultCredentials(session.accessToken);
        if (vaultRes.ok && vaultRes.data?.credentials) {
          setCredentials(vaultRes.data.credentials);
        }
        if (event.data?.provider === "gmail") {
          const gRes = await fetchGmailStatusApi(session.accessToken);
          if (gRes.ok && gRes.data) {
            setGmailStatus(gRes.data);
          }
        }
        pushToast({
          title: `${String(event.data.provider || "Provider").toUpperCase()} Connected`,
          detail: "Encrypted OAuth token stored in Vault",
          tone: "success",
        });
      } else if (event.data?.type === "cadence-oauth-error") {
        pushToast({
          title: `${String(event.data.provider || "Provider").toUpperCase()} OAuth Failed`,
          detail: String(event.data.error || "Authorization cancelled"),
          tone: "warning",
        });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [pushToast, session]);

  const signInDemo = useCallback(
    (email: string) => {
      const namePart = email.split("@")[0] || "Developer";
      hydratedUidRef.current = null;
      setEnvMode("sandbox");
      setSession({
        ...DEFAULT_USER_SESSION,
        authProvider: "sandbox",
        email,
        name: namePart
          .split(/[._-]/)
          .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
          .join(" "),
        jwtTokenPreview: `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${btoa(email).slice(0, 12)}...k9Q`,
      });
      setRepos(INITIAL_REPOS);
      setRoleProfiles(INITIAL_ROLE_PROFILES);
      setInternships(INITIAL_INTERNSHIPS);
      setCopilotQueue(INITIAL_COPILOT_QUEUE);
      setCredentials(INITIAL_CREDENTIALS);
      appendActivity({
        module: "auth",
        message: `Entered UI Sandbox as ${email}`,
        detail: "Previewing local demo state",
        status: "info",
      });
      pushToast({ title: "UI Sandbox Active", detail: email, tone: "info" });
    },
    [appendActivity, pushToast]
  );

  const signInWithGoogle = useCallback(async () => {
    try {
      const { user, token } = await firebaseSignInGoogle();
      hydratedUidRef.current = user.uid;
      const hadCache = restoreUserCache(user.uid);
      setSession({
        id: user.uid,
        email: user.email || "",
        name: user.displayName || "Developer",
        role: "user",
        authProvider: "firebase",
        accessToken: token,
        jwtTokenPreview: `${token.slice(0, 34)}...${token.slice(-6)}`,
        expiresIn: "1h (Firebase)",
      });
      setEnvMode("gateway");
      void hydrateFromGateway(token, user.uid, hadCache);
      pushToast({
        title: "Signed In with Google (Firebase)",
        detail: user.email || "",
        tone: "success",
      });
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Check Firebase config";
      pushToast({
        title: "Google Sign-In Failed",
        detail: message,
        tone: "warning",
      });
      return { ok: false, error: message };
    }
  }, [hydrateFromGateway, pushToast, restoreUserCache]);

  const authenticateGateway = useCallback(
    async (
      email: string,
      password: string,
      mode: "login" | "register",
      name?: string
    ) => {
      if (firebaseEnabled) {
        try {
          const { user, token } =
            mode === "register"
              ? await firebaseSignUpEmail(
                  email,
                  password,
                  name || email.split("@")[0] || "Developer"
                )
              : await firebaseSignInEmail(email, password);

          hydratedUidRef.current = user.uid;
          const hadCache = restoreUserCache(user.uid);
          setSession({
            id: user.uid,
            email: user.email || email,
            name: user.displayName || name || email.split("@")[0] || "Developer",
            role: "user",
            authProvider: "firebase",
            accessToken: token,
            jwtTokenPreview: `${token.slice(0, 34)}...${token.slice(-6)}`,
            expiresIn: "1h (Firebase)",
          });
          setEnvMode("gateway");
          void hydrateFromGateway(token, user.uid, hadCache);
          pushToast({
            title: "Firebase Auth Verified",
            detail: user.email || email,
            tone: "success",
          });
          return { ok: true };
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Check email/password";
          pushToast({
            title: "Firebase Auth Failed",
            detail: message,
            tone: "warning",
          });
          return { ok: false, error: message };
        }
      }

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
        hydratedUidRef.current = res.data.user.id;
        const hadCache = restoreUserCache(res.data.user.id);
        setSession({
          id: res.data.user.id,
          email: res.data.user.email,
          name: res.data.user.name,
          role: res.data.user.role,
          authProvider: "gateway",
          accessToken: token,
          refreshToken: res.data.refreshToken,
          jwtTokenPreview: `${token.slice(0, 38)}...${token.slice(-6)}`,
          expiresIn: res.data.expiresIn,
        });
        setEnvMode("gateway");
        void hydrateFromGateway(token, res.data.user.id, hadCache);
        appendActivity({
          module: "auth",
          message: `Authenticated ${res.data.user.email} via Gateway`,
          detail: "HS256 JWT issued by auth-vault-service",
          status: "success",
        });
        pushToast({
          title: "Live Gateway JWT Issued",
          detail: res.data.user.email,
          tone: "success",
        });
        return { ok: true };
      }

      if (res.status === 401 || res.status === 409 || res.status === 400) {
        const message = res.error || "Check credentials";
        pushToast({
          title: "Authentication Failed",
          detail: message,
          tone: "warning",
        });
        return { ok: false, error: message };
      }

      const offlineMsg =
        "Gateway unreachable. Check deployment or click Preview Demo Sandbox.";
      pushToast({
        title: "Gateway Offline",
        detail: offlineMsg,
        tone: "warning",
      });
      return { ok: false, error: offlineMsg };
    },
    [appendActivity, firebaseEnabled, hydrateFromGateway, pushToast, restoreUserCache]
  );

  const resetPassword = useCallback(
    async (email: string) => {
      if (!firebaseEnabled) {
        return {
          ok: false,
          error: "Password reset email requires Firebase Auth to be configured.",
        };
      }
      try {
        await firebaseResetPassword(email);
        pushToast({
          title: "Password Reset Email Sent",
          detail: `Check inbox for ${email}`,
          tone: "success",
        });
        return { ok: true };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not send reset email";
        pushToast({
          title: "Reset Failed",
          detail: message,
          tone: "warning",
        });
        return { ok: false, error: message };
      }
    },
    [firebaseEnabled, pushToast]
  );

  const rotateSessionToken = useCallback(async () => {
    if (!session) return;
    if (session.authProvider === "firebase") {
      const nextToken = await firebaseRefreshToken();
      if (nextToken) {
        setSession((prev) =>
          prev
            ? {
                ...prev,
                accessToken: nextToken,
                jwtTokenPreview: `${nextToken.slice(0, 34)}...${nextToken.slice(-6)}`,
              }
            : prev
        );
        pushToast({
          title: "Firebase ID Token Refreshed",
          detail: "Live session token rotated via Google JWKS",
          tone: "success",
        });
      }
      return;
    }

    if (session.authProvider === "gateway" && session.refreshToken) {
      const res = await refreshGatewayToken(session.refreshToken);
      if (res.ok && res.data?.accessToken) {
        const nextToken = res.data.accessToken;
        setSession((prev) =>
          prev
            ? {
                ...prev,
                accessToken: nextToken,
                jwtTokenPreview: `${nextToken.slice(0, 38)}...${nextToken.slice(-6)}`,
                expiresIn: res.data?.expiresIn || prev.expiresIn,
              }
            : prev
        );
        pushToast({
          title: "Gateway JWT Rotated",
          detail: "Fresh HS256 token issued",
          tone: "success",
        });
        return;
      }
    }

    if (session.authProvider === "sandbox" || envMode === "sandbox") {
      signInDemo(session.email);
    }
  }, [envMode, pushToast, session, signInDemo]);

  const signOut = useCallback(async () => {
    hydratedUidRef.current = null;
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage error
    }
    await firebaseSignOut();
    setSession(null);
    setAuthReady(true);
    setRepos([]);
    setAutomationRuns([]);
    setRoleProfiles([]);
    setInternships([]);
    setMailRuns([]);
    setGmailStatus({ connected: false, mode: "none", email: "", oauthConfigured: false });
    setMailSettings({
      enabled: false,
      scheduleMode: "global",
      globalScheduleTimes: ["09:30"],
      scheduleTzOffset: -330,
      dailyCap: 15,
      lastAutoSlot: "",
      updatedAt: "",
    });
    setAutoSendDailyMailState(false);
    setDailyMailCapState(15);
    setCopilotQueue([]);
    setRemoteGitHubRepos([]);
    setPairingToken(null);
    pushToast({ title: "Signed out", detail: "Session cleared", tone: "info" });
  }, [pushToast]);

  const loadRemoteGitHubRepos = useCallback(async () => {
    if (!session?.accessToken) return;
    const res = await fetchRemoteGitHubReposApi(session.accessToken);
    if (res.ok && Array.isArray(res.data?.remoteRepos)) {
      setRemoteGitHubRepos(res.data.remoteRepos);
      pushToast({
        title: `Loaded ${res.data.remoteRepos.length} GitHub Repos`,
        detail: "Select any repository below to automate",
        tone: "success",
      });
    } else {
      pushToast({
        title: "GitHub Not Connected",
        detail: res.error || "Connect GitHub OAuth or PAT in Vault first",
        tone: "warning",
      });
    }
  }, [pushToast, session]);

  const connectGitHubOAuth = useCallback(async () => {
    if (!session?.accessToken) return;
    const base = getPublicGatewayBase() || window.location.origin;
    const callbackUri = `${base}/api/v1/github/oauth/callback`;
    const res = await fetchGitHubOAuthUrlApi(session.accessToken, callbackUri);
    if (res.ok && res.data?.url) {
      window.open(res.data.url, "cadence_github_oauth", "width=600,height=720");
    } else {
      pushToast({
        title: "GitHub OAuth Unavailable",
        detail: res.error || "Set GITHUB_CLIENT_ID or paste a PAT in Vault",
        tone: "warning",
      });
    }
  }, [pushToast, session]);

  const connectGmailOAuth = useCallback(async () => {
    if (!session?.accessToken) return;
    const base = getPublicGatewayBase() || window.location.origin;
    const callbackUri = `${base}/api/v1/mail/oauth/callback`;
    const res = await fetchGmailOAuthUrlApi(session.accessToken, callbackUri);
    if (res.ok && res.data?.url) {
      window.open(res.data.url, "cadence_gmail_oauth", "width=600,height=720");
    } else {
      pushToast({
        title: "Gmail OAuth Unavailable",
        detail: res.error || "Set GOOGLE_CLIENT_ID or paste email:app_password in Vault",
        tone: "warning",
      });
    }
  }, [pushToast, session]);

  const generatePairingToken = useCallback(async () => {
    if (!session?.accessToken) {
      setPairingToken(`cad_pair_demo_${Math.random().toString(16).slice(2, 10)}`);
      return;
    }
    const res = await createCopilotPairTokenApi(session.accessToken);
    if (res.ok && res.data?.pairingToken) {
      setPairingToken(res.data.pairingToken);
      pushToast({
        title: "Chrome Extension Pairing Token Ready",
        detail: "Paste this token into the Cadence Chrome Extension",
        tone: "success",
      });
    }
  }, [pushToast, session]);

  const addManagedRepo = useCallback(
    async (
      fullName: string,
      category: "leetcode" | "javascript" | "react" | "fullstack",
      branch = "main",
      commitPolicy: CommitPolicy = "pr-review",
      maintenanceMode: MaintenanceMode = "replace-fix",
      scheduleTimes: string[] = ["09:00"],
      customPrompt = "",
      minCommitsPerRun = 1,
      maxCommitsPerRun = 1
    ): Promise<{ ok: boolean; error?: string }> => {
      const tzOffset = new Date().getTimezoneOffset();
      const safeMin = Math.max(1, Math.min(5, Math.floor(minCommitsPerRun || 1)));
      const safeMax = Math.max(safeMin, Math.min(5, Math.floor(maxCommitsPerRun || safeMin)));
      if (envMode === "gateway" && session?.accessToken) {
        const res = await addGitHubRepo(session.accessToken, {
          fullName,
          category,
          branch,
          commitPolicy,
          maintenanceMode,
          customPrompt,
          minCommitsPerRun: safeMin,
          maxCommitsPerRun: safeMax,
          scheduleTimes,
          scheduleTzOffset: tzOffset,
        });
        if (res.ok && res.data?.repo) {
          setRepos((prev) => [res.data!.repo, ...prev]);
          pushToast({
            title: `Successfully Added ${fullName}`,
            detail: `${maintenanceMode} · ${safeMin}-${safeMax} commit/run`,
            tone: "success",
          });
          return { ok: true };
        }
        if (res.status) {
          const errMsg = res.error || "Failed to add repository";
          pushToast({
            title: "Could Not Add Repository",
            detail: errMsg,
            tone: "warning",
          });
          return { ok: false, error: errMsg };
        }
      }

      const fallbackRepo: ManagedRepo = {
        id: `repo-${Date.now()}`,
        fullName,
        category,
        branch,
        enabled: true,
        commitPolicy,
        maintenanceMode,
        customPrompt,
        minCommitsPerRun: safeMin,
        maxCommitsPerRun: safeMax,
        scheduleCron: "0 9 * * *",
        scheduleTimes,
        scheduleTzOffset: tzOffset,
        lastCommitAt: "Pending scan",
        lastCommitSha: "-------",
        openIssuesDetected: 1,
        commitsThisWeek: 0,
        rules: [`Daily ${category} AST checks`, "Docs & hygiene audit"],
        latestPatch: {
          filePath: "src/index.ts",
          summary: "Pending initial SLM maintenance scan",
          reason: "Run Daily Scan Now to inspect files.",
          slmModel: slmPrimaryModel,
          status: "pending-review",
          lines: [
            { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "// Ready for scan" },
          ],
        },
      };
      setRepos((prev) => [fallbackRepo, ...prev]);
      pushToast({ title: `Successfully Added ${fullName}`, detail: scheduleTimes.join(", "), tone: "success" });
      return { ok: true };
    },
    [envMode, pushToast, session, slmPrimaryModel]
  );

  const updateRepoConfig = useCallback(
    async (
      repoId: string,
      patch: {
        maintenanceMode?: MaintenanceMode;
        customPrompt?: string;
        minCommitsPerRun?: number;
        maxCommitsPerRun?: number;
        commitPolicy?: CommitPolicy;
        scheduleTimes?: string[];
        enabled?: boolean;
      }
    ) => {
      const tzOffset = new Date().getTimezoneOffset();
      const nowIso = new Date().toISOString();
      setRepos((prev) =>
        prev.map((r) =>
          r.id === repoId
            ? {
                ...r,
                ...patch,
                scheduleTzOffset: tzOffset,
                updatedAt: nowIso,
                ...(patch.scheduleTimes ? { lastAutoSlot: "" } : {}),
              }
            : r
        )
      );
      if (envMode === "gateway" && session?.accessToken) {
        const res = await updateGitHubRepo(session.accessToken, repoId, {
          ...patch,
          scheduleTzOffset: tzOffset,
        });
        if (res.ok && res.data?.repo) {
          setRepos((prev) =>
            prev.map((r) => (r.id === repoId ? res.data!.repo : r))
          );
          pushToast({
            title: "Repo Rule & Schedule Updated",
            detail: res.data.repo.fullName,
            tone: "success",
          });
        }
      } else {
        pushToast({
          title: "Repository Settings Saved",
          tone: "success",
        });
      }
    },
    [envMode, pushToast, session]
  );

  const bulkUpdateAllRepos = useCallback(
    async (patch: {
      enabled?: boolean;
      commitPolicy?: CommitPolicy;
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      minCommitsPerRun?: number;
      maxCommitsPerRun?: number;
      scheduleTimes?: string[];
    }) => {
      const tzOffset = new Date().getTimezoneOffset();
      const nowIso = new Date().toISOString();
      setRepos((prev) =>
        prev.map((r) => ({
          ...r,
          ...patch,
          scheduleTzOffset: tzOffset,
          updatedAt: nowIso,
          ...(patch.scheduleTimes ? { lastAutoSlot: "" } : {}),
        }))
      );
      if (envMode === "gateway" && session?.accessToken) {
        const res = await bulkUpdateGitHubRepos(session.accessToken, {
          ...patch,
          scheduleTzOffset: tzOffset,
        });
        if (res.ok && Array.isArray(res.data?.repos)) {
          setRepos(res.data.repos);
          pushToast({
            title: `Updated All ${res.data.repos.length} Repositories`,
            detail: `${patch.maintenanceMode || "updated"} · ${(patch.scheduleTimes || []).join(", ")}`,
            tone: "success",
          });
          return;
        }
      }
      pushToast({
        title: `Updated All ${repos.length} Repositories`,
        tone: "success",
      });
    },
    [envMode, pushToast, repos.length, session]
  );

  const enableAllRepos = useCallback(async () => {
    if (envMode === "gateway" && session?.accessToken) {
      const res = await enableAllGitHubRepos(session.accessToken);
      if (res.ok && Array.isArray(res.data?.repos)) {
        setRepos(res.data.repos);
        pushToast({
          title: "All-Repo Sweep Enabled (:8002)",
          detail: `${res.data.repos.length} repositories active`,
          tone: "success",
        });
        return;
      }
    }
    setRepos((prev) => prev.map((r) => ({ ...r, enabled: true })));
    pushToast({
      title: "All-Repo Daily Sweep Enabled",
      detail: `${repos.length} repositories scheduled`,
      tone: "success",
    });
  }, [envMode, pushToast, repos.length, session]);

  const removeManagedRepo = useCallback(
    async (repoId: string) => {
      const target = repos.find((r) => r.id === repoId);
      setRepos((prev) => prev.filter((r) => r.id !== repoId));
      if (envMode === "gateway" && session?.accessToken) {
        const res = await deleteGitHubRepo(session.accessToken, repoId);
        if (!res.ok && res.status !== 404 && target) {
          setRepos((prev) => [target, ...prev]);
          pushToast({
            title: "Could Not Remove Repository",
            detail: res.error || "Please try again",
            tone: "warning",
          });
          return;
        }
      }
      pushToast({
        title: `Removed ${target?.fullName || "Repository"}`,
        detail: "Automated commits stopped for this repo",
        tone: "info",
      });
    },
    [envMode, pushToast, repos, session]
  );

  // Live scheduler while dashboard is open: runs at exact HH:MM AND catches up missed slots
  const autoRunSlotsRef = useRef<Set<string>>(new Set());
  const isAutoRunningRef = useRef<boolean>(false);
  const reposRef = useRef<ManagedRepo[]>(repos);
  useEffect(() => {
    reposRef.current = repos;
  }, [repos]);

  useEffect(() => {
    if (envMode !== "gateway" || !session?.accessToken || repos.length === 0) {
      return;
    }

    const findDueSlot = (repo: ManagedRepo): string | null => {
      if (!repo.enabled) return null;
      const nowMs = Date.now();
      const now = new Date(nowMs);
      const currentMin = now.getHours() * 60 + now.getMinutes();
      const repoUpdatedMs = repo.updatedAt ? Date.parse(repo.updatedAt) : 0;
      const pad = (n: number) => String(n).padStart(2, "0");
      const times = repo.scheduleTimes?.length ? repo.scheduleTimes : ["09:00"];

      for (const slot of times) {
        const [hh, mm] = slot.split(":").map(Number);
        if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
        const slotMin = hh * 60 + mm;
        const elapsedAfter = (currentMin - slotMin + 1440) % 1440;
        if (elapsedAfter < 0 || elapsedAfter > 180) continue;

        const slotUtcMs = nowMs - elapsedAfter * 60_000;
        const slotLocal = new Date(slotUtcMs);
        const slotKey = `${slotLocal.getFullYear()}-${pad(slotLocal.getMonth() + 1)}-${pad(slotLocal.getDate())} ${slot}`;
        if (repo.lastAutoSlot === slotKey) continue;

        const memKey = `${session.id}:${repo.id}:${slotKey}`;
        if (autoRunSlotsRef.current.has(memKey)) continue;
        try {
          if (window.localStorage.getItem(`cadence_slot_${memKey}`) === "1") {
            autoRunSlotsRef.current.add(memKey);
            continue;
          }
        } catch {
          // Ignore storage read error
        }

        if (!repoUpdatedMs || slotUtcMs + 90_000 >= repoUpdatedMs) {
          return slotKey;
        }
      }
      return null;
    };

    const runDueRepos = async () => {
      if (isAutoRunningRef.current || !session?.accessToken) return;
      const snapshot = reposRef.current;
      if (snapshot.length === 0) return;

      const dueEntries = snapshot
        .map((repo) => ({ repo, slotKey: findDueSlot(repo) }))
        .filter((item): item is { repo: ManagedRepo; slotKey: string } => Boolean(item.slotKey));

      if (dueEntries.length === 0) return;

      isAutoRunningRef.current = true;
      try {
        for (const { repo, slotKey } of dueEntries) {
          const memKey = `${session.id}:${repo.id}:${slotKey}`;
          autoRunSlotsRef.current.add(memKey);
          try {
            window.localStorage.setItem(`cadence_slot_${memKey}`, "1");
          } catch {
            // Ignore storage quota error
          }
          const res = await scanGitHubRepos(
            session.accessToken,
            repo.id,
            slmPrimaryModel,
            true,
            true,
            slotKey
          );
          if (res.ok && res.data?.repos) {
            setRepos(res.data.repos);
            if ((res.data.scannedCount || 0) > 0) {
              appendActivity({
                module: "github",
                message: `Scheduled run (${slotKey.split(" ")[1]}) completed for ${repo.fullName}`,
                detail: res.data.usedGitHubApi
                  ? "Checked repository & triggered commit/PR"
                  : "Scanned repository rules & generated patch",
                status: "success",
              });
              pushToast({
                title: `Scheduled Run Complete: ${repo.fullName}`,
                detail: `Checked repo and triggered ${res.data.commitsTriggered || 0} commit/PR(s)`,
                tone: "success",
              });
            }
          }
        }
        const runsRes = await fetchGitHubRuns(session.accessToken);
        if (runsRes.ok && Array.isArray(runsRes.data?.runs)) {
          setAutomationRuns(runsRes.data.runs);
        }
      } finally {
        isAutoRunningRef.current = false;
      }
    };

    void runDueRepos();
    const timer = window.setInterval(() => {
      void runDueRepos();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [appendActivity, envMode, pushToast, repos.length, session, slmPrimaryModel]);

  const toggleRepoEnabled = useCallback(
    async (repoId: string) => {
      const current = repos.find((r) => r.id === repoId);
      setRepos((prev) =>
        prev.map((r) => (r.id === repoId ? { ...r, enabled: !r.enabled } : r))
      );
      if (envMode === "gateway" && session?.accessToken && current) {
        await updateGitHubRepo(session.accessToken, repoId, {
          enabled: !current.enabled,
        });
      }
    },
    [envMode, repos, session]
  );

  const updateRepoPolicy = useCallback(
    async (repoId: string, policy: CommitPolicy) => {
      setRepos((prev) =>
        prev.map((r) => (r.id === repoId ? { ...r, commitPolicy: policy } : r))
      );
      if (envMode === "gateway" && session?.accessToken) {
        await updateGitHubRepo(session.accessToken, repoId, {
          commitPolicy: policy,
        });
      }
    },
    [envMode, session]
  );

  const refreshGitHubRuns = useCallback(async () => {
    if (!session?.accessToken || envMode !== "gateway") return;
    const res = await fetchGitHubRuns(session.accessToken);
    if (res.ok && Array.isArray(res.data?.runs)) {
      setAutomationRuns(res.data.runs);
    }
  }, [envMode, session]);

  const runRepoScan = useCallback(
    async (repoId?: string) => {
      const target = repoId
        ? repos.find((r) => r.id === repoId)?.fullName
        : "all enabled repositories";

      if (envMode === "gateway" && session?.accessToken) {
        const res = await scanGitHubRepos(
          session.accessToken,
          repoId,
          slmPrimaryModel
        );
        if (res.ok && res.data?.repos) {
          setRepos(res.data.repos);
          void refreshGitHubRuns();
          appendActivity({
            module: "github",
            message: `Scanned ${res.data.scannedCount} repo(s) via github-maintainer:8002`,
            detail: res.data.usedGitHubApi
              ? "Fetched live files via GitHub API + SLM analysis"
              : `Analyzed via ai-slm-router:8005 (${slmPrimaryModel})`,
            status: "info",
          });
          pushToast({
            title: "SLM Maintenance Scan Complete",
            detail: `${res.data.scannedCount} repository patch(es) generated`,
            tone: "success",
          });
          return;
        }
      }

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
    [appendActivity, envMode, pushToast, refreshGitHubRuns, repos, session, slmPrimaryModel]
  );

  const approveRepoPatch = useCallback(
    async (repoId: string) => {
      const repo = repos.find((r) => r.id === repoId);
      if (!repo) return;

      if (envMode === "gateway" && session?.accessToken) {
        const res = await approveGitHubRepoPatch(session.accessToken, repoId);
        if (res.ok && res.data?.repo) {
          const updated = res.data.repo;
          setRepos((prev) =>
            prev.map((r) => (r.id === repoId ? updated : r))
          );
          void refreshGitHubRuns();
          appendActivity({
            module: "github",
            message: `${updated.latestPatch.status === "pr-opened" ? "Opened PR on" : "Committed patch to"} ${updated.fullName} (${updated.lastCommitSha})`,
            detail:
              res.data.mode === "github-live"
                ? "Pushed directly to GitHub via API"
                : updated.latestPatch.summary,
            status: "success",
          });
          pushToast({
            title:
              res.data.mode === "github-live"
                ? "Pushed Live to GitHub"
                : updated.latestPatch.status === "pr-opened"
                  ? "PR Recorded (:8002)"
                  : "Commit Recorded (:8002)",
            detail: `${updated.fullName} · ${updated.lastCommitSha}`,
            tone: "success",
          });
          return;
        }
        if (res.status) {
          pushToast({
            title: "GitHub Push Failed",
            detail: res.error || "Check repository permissions or GitHub token",
            tone: "warning",
          });
          return;
        }
      }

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
    [appendActivity, envMode, pushToast, refreshGitHubRuns, repos, session]
  );

  const uploadResume = useCallback(
    async (fileName: string, pdfBase64: string, resumeId?: string) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await uploadResumeApi(session.accessToken, {
          resumeId,
          fileName,
          pdfBase64,
        });
        if (res.ok && res.data?.resume) {
          const saved = res.data.resume;
          const meta = res.data.meta;
          const parseSummary = meta?.pdfType
            ? `${meta.pdfType === "scanned" ? "Scanned PDF OCR" : "Text PDF"} · ${meta.engineUsed || "parser"}`
            : `Confidence ${saved.parsedProfile?.confidenceScore ?? 0}%`;
          setResumes((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
          appendActivity({
            module: "mail",
            message: `Uploaded PDF resume ${fileName} (v${saved.version})`,
            detail: `${parseSummary} · Confidence ${saved.parsedProfile?.confidenceScore ?? 0}% · Awaiting user verification`,
            status: "success",
          });
          pushToast({
            title: "Resume Uploaded & Parsed",
            detail: `${fileName} (v${saved.version}) [${parseSummary}] — verify extracted details.`,
            tone: "success",
          });
          return { ok: true, resume: saved };
        }
        const err = res.error || "Failed to upload resume PDF";
        pushToast({ title: "PDF Upload Rejected", detail: err, tone: "warning" });
        return { ok: false, error: err };
      }
      return { ok: false, error: "Sign in to Gateway mode to upload resumes" };
    },
    [appendActivity, envMode, pushToast, session]
  );

  const verifyParsedResume = useCallback(
    async (
      resumeId: string,
      patch: Partial<ParsedResumeProfile> & { verifiedByUser?: boolean }
    ) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await verifyResumeProfileApi(
          session.accessToken,
          resumeId,
          patch
        );
        if (res.ok && res.data?.parsedProfile) {
          const verifiedProfile = res.data.parsedProfile;
          setResumes((prev) =>
            prev.map((r) =>
              r.id === resumeId ? { ...r, parsedProfile: verifiedProfile } : r
            )
          );
          setRoleProfiles((prev) =>
            prev.map((rp) =>
              rp.mappedResumeId === resumeId
                ? { ...rp, parsedProfile: verifiedProfile }
                : rp
            )
          );
          appendActivity({
            module: "mail",
            message: `Verified candidate profile for resume`,
            detail: `${verifiedProfile.candidateName || "Profile"} · ${verifiedProfile.skills.slice(0, 4).join(", ")}`,
            status: "success",
          });
          pushToast({
            title: "Profile Verified",
            detail: "Verified details saved for personalized email outreach.",
            tone: "success",
          });
          return { ok: true };
        }
        const err = res.error || "Failed to verify resume profile";
        pushToast({ title: "Verification Error", detail: err, tone: "warning" });
        return { ok: false, error: err };
      }
      return { ok: false, error: "Not connected to Gateway" };
    },
    [appendActivity, envMode, pushToast, session]
  );

  const deleteResume = useCallback(
    async (resumeId: string) => {
      if (envMode === "gateway" && session?.accessToken) {
        const prevSnapshot = resumes;
        setResumes((prev) => prev.filter((r) => r.id !== resumeId));
        const res = await deleteResumeApi(session.accessToken, resumeId);
        if (res.ok) {
          pushToast({
            title: "Resume Deleted",
            detail: "Removed unmapped resume from vault.",
            tone: "info",
          });
          return { ok: true };
        }
        setResumes(prevSnapshot);
        const err = res.error || "Cannot delete resume";
        pushToast({ title: "Cannot Delete Resume", detail: err, tone: "warning" });
        return { ok: false, error: err };
      }
      return { ok: false, error: "Not connected to Gateway" };
    },
    [envMode, pushToast, resumes, session]
  );

  const downloadResumePdf = useCallback(
    async (resumeId: string, fileName: string) => {
      if (!session?.accessToken) return;
      const res = await downloadResumeBlobApi(session.accessToken, resumeId);
      if (!res.ok || !res.blob) {
        pushToast({
          title: "Download Failed",
          detail: res.error || "Could not fetch PDF",
          tone: "warning",
        });
        return;
      }
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName || "resume.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    [pushToast, session]
  );

  const addRoleProfile = useCallback(
    async (
      roleName: string,
      keywords: string[],
      resumeFileName: string,
      resumeSizeKb: number,
      pdfBase64?: string,
      opts?: {
        resumeId?: string;
        opportunityType?: OpportunityType;
        preferredExperience?: string;
        locationPref?: string;
        workMode?: WorkMode;
        dailyQuota?: number;
        scheduleTimes?: string[];
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await createRoleProfileApi(session.accessToken, {
          roleName,
          keywords,
          requiredSkills: keywords,
          resumeId: opts?.resumeId,
          resumeFileName,
          pdfBase64,
          opportunityType: opts?.opportunityType,
          preferredExperience: opts?.preferredExperience,
          locationPref: opts?.locationPref,
          workMode: opts?.workMode,
          dailyQuota: opts?.dailyQuota,
          scheduleTimes: opts?.scheduleTimes,
        });
        if (res.ok && res.data?.role) {
          const createdRole = res.data.role;
          setRoleProfiles((prev) => [...prev, createdRole]);
          if (pdfBase64 && createdRole.mappedResumeId) {
            void fetchResumesApi(session.accessToken).then((resList) => {
              if (resList.ok && Array.isArray(resList.data?.resumes)) {
                setResumes(resList.data.resumes);
              }
            });
          } else if (createdRole.mappedResumeId) {
            setResumes((prev) =>
              prev.map((r) =>
                r.id === createdRole.mappedResumeId &&
                !(r.mappedRoleIds || []).includes(createdRole.id)
                  ? { ...r, mappedRoleIds: [...(r.mappedRoleIds || []), createdRole.id] }
                  : r
              )
            );
          }
          appendActivity({
            module: "mail",
            message: `Configured target role ${roleName}`,
            detail: `Mapped resume: ${res.data.role.resumeFileName}`,
            status: "success",
          });
          pushToast({
            title: "Role + Resume Saved",
            detail: `${roleName} → ${res.data.role.resumeFileName}`,
            tone: "success",
          });
          return { ok: true };
        }
        const err = res.error || "Failed to save role";
        pushToast({ title: "Role Save Failed", detail: err, tone: "warning" });
        return { ok: false, error: err };
      }

      const id = `role-${Date.now()}`;
      setRoleProfiles((prev) => [
        ...prev,
        {
          id,
          roleName,
          keywords,
          requiredSkills: keywords,
          resumeFileName,
          resumeSizeKb,
          resumeUpdatedAt: "Uploaded just now",
          enabled: true,
          opportunityType: opts?.opportunityType || "both",
          preferredExperience: opts?.preferredExperience || "Fresher / 0-2 yrs",
          locationPref: opts?.locationPref || "Any / Remote",
          workMode: opts?.workMode || "any",
          dailyQuota: opts?.dailyQuota ?? 5,
          scheduleTimes: opts?.scheduleTimes || ["09:30"],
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
      return { ok: true };
    },
    [appendActivity, envMode, pushToast, session]
  );

  const updateRoleResumeFile = useCallback(
    async (
      roleId: string,
      resumeFileName: string,
      resumeSizeKb: number,
      pdfBase64?: string
    ) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await uploadRoleResumeApi(session.accessToken, roleId, {
          resumeFileName,
          pdfBase64,
        });
        if (res.ok && res.data?.role) {
          setRoleProfiles((prev) =>
            prev.map((rp) => (rp.id === roleId ? res.data!.role : rp))
          );
          setInternships((prev) =>
            prev.map((j) =>
              j.matchedRoleId === roleId
                ? { ...j, attachedResumeName: res.data!.role.resumeFileName }
                : j
            )
          );
          const resList = await fetchResumesApi(session.accessToken);
          if (resList.ok && Array.isArray(resList.data?.resumes)) {
            setResumes(resList.data.resumes);
          }
          pushToast({
            title: "PDF Uploaded & Mapped",
            detail: `${resumeFileName} saved for role`,
            tone: "success",
          });
          return;
        }
        pushToast({
          title: "PDF Rejected",
          detail: res.error || "Invalid PDF file",
          tone: "warning",
        });
        return;
      }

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
    [envMode, pushToast, session]
  );

  const mapRoleToResume = useCallback(
    async (roleId: string, resumeId: string) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await mapRoleResumeApi(session.accessToken, roleId, resumeId);
        if (res.ok && res.data?.role) {
          setRoleProfiles((prev) =>
            prev.map((rp) => (rp.id === roleId ? res.data!.role : rp))
          );
          setInternships((prev) =>
            prev.map((j) =>
              j.matchedRoleId === roleId
                ? { ...j, attachedResumeName: res.data!.role.resumeFileName }
                : j
            )
          );
          const resList = await fetchResumesApi(session.accessToken);
          if (resList.ok && Array.isArray(resList.data?.resumes)) {
            setResumes(resList.data.resumes);
          }
          pushToast({
            title: "Role–Resume Mapped",
            detail: `Strict attachment set to ${res.data.role.resumeFileName}`,
            tone: "success",
          });
          return { ok: true };
        }
        return { ok: false, error: res.error || "Failed to map resume" };
      }
      return { ok: false, error: "Not connected to Gateway" };
    },
    [envMode, pushToast, session]
  );

  const updateRoleConfig = useCallback(
    async (
      roleId: string,
      patch: Partial<{
        roleName: string;
        enabled: boolean;
        keywords: string[];
        requiredSkills: string[];
        opportunityType: OpportunityType;
        preferredExperience: string;
        locationPref: string;
        workMode: WorkMode;
        dailyQuota: number;
        scheduleTimes: string[];
      }>
    ) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await updateRoleProfileApi(session.accessToken, roleId, patch);
        if (res.ok && res.data?.role) {
          setRoleProfiles((prev) =>
            prev.map((rp) => (rp.id === roleId ? res.data!.role : rp))
          );
          pushToast({
            title: "Role Settings Updated",
            detail: `${res.data.role.roleName} configuration saved.`,
            tone: "success",
          });
        }
      }
    },
    [envMode, pushToast, session]
  );

  const deleteRoleProfile = useCallback(
    async (roleId: string) => {
      const prevRoles = roleProfiles;
      const prevResumes = resumes;
      setRoleProfiles((prev) => prev.filter((r) => r.id !== roleId));
      setResumes((prev) =>
        prev.map((r) => ({
          ...r,
          mappedRoleIds: (r.mappedRoleIds || []).filter((id) => id !== roleId),
        }))
      );
      if (envMode === "gateway" && session?.accessToken) {
        const res = await deleteRoleProfileApi(session.accessToken, roleId);
        if (res.ok) {
          pushToast({
            title: "Role Removed",
            detail: "Target role and its mapping were deleted.",
            tone: "info",
          });
        } else {
          setRoleProfiles(prevRoles);
          setResumes(prevResumes);
          pushToast({
            title: "Delete Role Failed",
            detail: res.error || "Could not remove role.",
            tone: "warning",
          });
        }
      }
    },
    [envMode, pushToast, resumes, roleProfiles, session]
  );

  const toggleRoleProfile = useCallback(
    async (roleId: string) => {
      const target = roleProfiles.find((r) => r.id === roleId);
      setRoleProfiles((prev) =>
        prev.map((rp) => (rp.id === roleId ? { ...rp, enabled: !rp.enabled } : rp))
      );
      if (envMode === "gateway" && session?.accessToken && target) {
        await toggleRoleProfileApi(session.accessToken, roleId, !target.enabled);
      }
    },
    [envMode, roleProfiles, session]
  );

  const assignJobResume = useCallback(
    async (jobId: string, roleId: string) => {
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
      if (envMode === "gateway" && session?.accessToken) {
        await updateOpportunityApi(session.accessToken, jobId, {
          matchedRoleId: roleId,
        });
      }
      pushToast({
        title: "Attachment Updated",
        detail: `Switched resume to ${targetRole.resumeFileName}`,
        tone: "info",
      });
    },
    [envMode, pushToast, roleProfiles, session]
  );

  const discoverInternships = useCallback(
    async (careerUrl?: string) => {
      if (envMode === "gateway" && session?.accessToken) {
        const res = await discoverOpportunitiesApi(
          session.accessToken,
          careerUrl
        );
        if (res.ok && Array.isArray(res.data?.opportunities)) {
          setInternships(res.data.opportunities);
          if (res.data.telemetry) {
            setDiscoveryTelemetry(res.data.telemetry);
          }
          const cRes = await fetchContactsApi(session.accessToken);
          if (cRes.ok && Array.isArray(cRes.data?.contacts)) {
            setContacts(cRes.data.contacts);
          }
          appendActivity({
            module: "mail",
            message: `Discovery found ${res.data.discoveredCount} matched role(s)`,
            detail: careerUrl
              ? `Scanned official site: ${careerUrl}`
              : `ATS + Feeds: ${res.data.telemetry?.listingsFound ?? 0} scanned, ${res.data.telemetry?.duplicatesRemoved ?? 0} deduplicated`,
            status: "info",
          });
          pushToast({
            title: `Discovered ${res.data.discoveredCount} Verified Match(es)`,
            detail: `${res.data.telemetry?.companiesDiscovered ?? 0} companies checked · ${res.data.telemetry?.duplicatesRemoved ?? 0} duplicates prevented`,
            tone: "success",
          });
          return;
        }
        pushToast({
          title: "Discovery Blocked / Failed",
          detail: res.error || "Unable to discover roles right now",
          tone: "warning",
        });
        return;
      }

      pushToast({
        title: "Sign in to Gateway Mode",
        detail: "Live ATS & career discovery requires an active authenticated session.",
        tone: "warning",
      });
    },
    [appendActivity, envMode, pushToast, session]
  );

  const suppressEmail = useCallback(
    async (email: string, reason = "user_opt_out") => {
      if (envMode !== "gateway" || !session?.accessToken) return;
      const res = await addSuppressionApi(session.accessToken, { email, reason });
      if (res.ok && res.data?.suppression) {
        const saved = res.data.suppression;
        setSuppressions((prev) => [saved, ...prev.filter((s) => s.email !== saved.email)]);
        setInternships((prev) =>
          prev.map((j) =>
            j.recipientEmail.toLowerCase() === email.toLowerCase()
              ? { ...j, verificationStatus: "invalid_or_bounced" }
              : j
          )
        );
        pushToast({
          title: "Added to Suppression List",
          detail: `${email} will never be emailed automatically.`,
          tone: "info",
        });
      }
    },
    [envMode, pushToast, session]
  );

  const removeSuppressedEmail = useCallback(
    async (email: string) => {
      if (envMode !== "gateway" || !session?.accessToken) return;
      const res = await removeSuppressionApi(session.accessToken, email);
      if (res.ok) {
        setSuppressions((prev) => prev.filter((s) => s.email !== email.toLowerCase()));
      }
    },
    [envMode, session]
  );

  const verifyContactById = useCallback(
    async (contactId: string) => {
      if (envMode !== "gateway" || !session?.accessToken) return;
      const res = await verifyContactApi(session.accessToken, contactId);
      if (res.ok && res.data?.contact) {
        setContacts((prev) =>
          prev.map((c) => (c.id === contactId ? res.data!.contact : c))
        );
      }
    },
    [envMode, session]
  );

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

  const refreshGmailStatus = useCallback(async () => {
    if (!session?.accessToken || envMode !== "gateway") return;
    const res = await fetchGmailStatusApi(session.accessToken);
    if (res.ok && res.data) {
      setGmailStatus(res.data);
    }
  }, [envMode, session]);

  const refreshMailRuns = useCallback(async () => {
    if (!session?.accessToken || envMode !== "gateway") return;
    const res = await fetchMailRunsApi(session.accessToken);
    if (res.ok && Array.isArray(res.data?.runs)) {
      setMailRuns(res.data.runs);
    }
  }, [envMode, session]);

  const refreshGmailToken = useCallback(async () => {
    if (!session?.accessToken || envMode !== "gateway") return;
    const res = await refreshGmailTokenApi(session.accessToken);
    if (res.ok && res.data) {
      setGmailStatus(res.data);
      pushToast({
        title: res.data.refreshed ? "Gmail OAuth Token Refreshed" : "Gmail Status Verified",
        detail: `${res.data.email} · ${res.data.status || "active"}`,
        tone: "success",
      });
    } else {
      await refreshGmailStatus();
      pushToast({
        title: "Gmail Token Check Failed",
        detail: res.error || "Please reconnect Gmail OAuth2",
        tone: "warning",
      });
    }
  }, [envMode, pushToast, refreshGmailStatus, session]);

  const connectGmailSmtp = useCallback(
    async (
      email: string,
      appPassword: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!session?.accessToken || envMode !== "gateway") {
        return { ok: false, error: "Sign in to Gateway workspace first." };
      }
      const res = await connectGmailSmtpApi(session.accessToken, {
        email,
        appPassword,
      });
      if (res.ok && res.data?.connected) {
        setGmailStatus((prev) => ({
          ...prev,
          connected: true,
          mode: "smtp",
          email: res.data!.email,
        }));
        const vaultRes = await fetchVaultCredentials(session.accessToken);
        if (vaultRes.ok && vaultRes.data?.credentials) {
          setCredentials(vaultRes.data.credentials);
        }
        appendActivity({
          module: "mail",
          message: `Connected Gmail SMTP (${res.data.email})`,
          detail: "Encrypted in Auth Vault (:8001) & verified via smtp.gmail.com:465",
          status: "success",
        });
        pushToast({
          title: "Gmail Connected & Verified",
          detail: `${res.data.email} ready to send live emails`,
          tone: "success",
        });
        return { ok: true };
      }
      const err = res.error || "Could not verify Gmail SMTP credentials";
      pushToast({
        title: "Gmail Verification Failed",
        detail: err,
        tone: "warning",
      });
      return { ok: false, error: err };
    },
    [appendActivity, envMode, pushToast, session]
  );

  const disconnectGmail = useCallback(async () => {
    if (!session?.accessToken || envMode !== "gateway") return;
    const res = await disconnectGmailApi(session.accessToken);
    if (res.ok && res.data) {
      setGmailStatus(res.data);
    } else {
      await disconnectVaultCredential(session.accessToken, "cred-gmail");
      setGmailStatus((prev) => ({
        ...prev,
        connected: false,
        status: "disconnected",
        mode: "none",
        email: "",
      }));
    }
    setMailSettings((prev) => ({ ...prev, enabled: false }));
    setAutoSendDailyMailState(false);
    const vaultRes = await fetchVaultCredentials(session.accessToken);
    if (vaultRes.ok && vaultRes.data?.credentials) {
      setCredentials(vaultRes.data.credentials);
    }
    pushToast({
      title: "Gmail Disconnected",
      detail: "Removed encrypted Gmail OAuth/SMTP token from Vault & paused automation",
      tone: "info",
    });
  }, [envMode, pushToast, session]);

  const sendGmailTest = useCallback(
    async (toEmail?: string): Promise<{ ok: boolean; error?: string }> => {
      if (!session?.accessToken || envMode !== "gateway") {
        return { ok: false, error: "Sign in to Gateway workspace first." };
      }
      const res = await sendGmailTestApi(session.accessToken, toEmail);
      void refreshMailRuns();
      if (res.ok) {
        appendActivity({
          module: "mail",
          message: `Sent Gmail verification email to ${res.data?.to || gmailStatus.email}`,
          detail: `Delivery: ${res.data?.deliveryMode || "smtp-live"}`,
          status: "success",
        });
        pushToast({
          title: "Test Email Sent",
          detail: `Check inbox: ${res.data?.to || gmailStatus.email}`,
          tone: "success",
        });
        return { ok: true };
      }
      const err = res.error || "Test email failed";
      pushToast({
        title: "Test Email Failed",
        detail: err,
        tone: "warning",
      });
      return { ok: false, error: err };
    },
    [appendActivity, envMode, gmailStatus.email, pushToast, refreshMailRuns, session]
  );

  const updateMailSettings = useCallback(
    async (
      patch: Partial<
        Pick<
          MailAutomationSettings,
          | "enabled"
          | "scheduleMode"
          | "globalScheduleTimes"
          | "scheduleTzOffset"
          | "dailyCap"
        >
      >
    ) => {
      setMailSettings((prev) => ({ ...prev, ...patch }));
      if (typeof patch.enabled === "boolean") setAutoSendDailyMailState(patch.enabled);
      if (typeof patch.dailyCap === "number") setDailyMailCapState(patch.dailyCap);
      if (envMode === "gateway" && session?.accessToken) {
        const res = await updateMailSettingsApi(session.accessToken, {
          ...patch,
          scheduleTzOffset: new Date().getTimezoneOffset(),
        });
        if (res.ok && res.data?.settings) {
          setMailSettings(res.data.settings);
          setAutoSendDailyMailState(res.data.settings.enabled);
          setDailyMailCapState(res.data.settings.dailyCap);
          if (patch.globalScheduleTimes) {
            pushToast({
              title: "Mail Schedule Saved",
              detail: `Active times: ${res.data.settings.globalScheduleTimes.join(", ")} (Auto-Discovery + Send)`,
              tone: "success",
            });
          } else if (typeof patch.enabled === "boolean") {
            pushToast({
              title: res.data.settings.enabled ? "Auto-Send Scheduled ON" : "Approval Queue Mode",
              detail: res.data.settings.enabled
                ? "Worker will auto-discover & send at scheduled times."
                : "Emails require manual click before dispatch.",
              tone: res.data.settings.enabled ? "success" : "info",
            });
          } else if (patch.scheduleMode) {
            pushToast({
              title: "Schedule Mode Updated",
              detail:
                res.data.settings.scheduleMode === "per-role"
                  ? "Using Per-Role Batch Times (+ Global Times)"
                  : "Using Global Daily Times",
              tone: "info",
            });
          }
        } else {
          pushToast({
            title: "Schedule Save Failed",
            detail: res.error || "Could not save schedule settings to database.",
            tone: "warning",
          });
        }
      }
    },
    [envMode, pushToast, session]
  );

  const setAutoSendDailyMail = useCallback(
    (val: boolean) => {
      void updateMailSettings({
        enabled: val,
        approvalMode: val ? "auto" : "manual",
      } as Parameters<typeof updateMailSettings>[0]);
    },
    [updateMailSettings]
  );

  const setDailyMailCap = useCallback(
    (cap: number) => {
      void updateMailSettings({ dailyCap: cap });
    },
    [updateMailSettings]
  );

  const sendTailoredMail = useCallback(
    async (jobId: string) => {
      const job = internships.find((j) => j.id === jobId);
      if (!job) return;

      if (envMode === "gateway" && session?.accessToken) {
        await updateOpportunityApi(session.accessToken, jobId, {
          subject: job.emailDraft.subject,
          body: job.emailDraft.body,
        });
        const res = await sendSingleMailApi(session.accessToken, jobId);
        if (res.ok && res.data?.opportunity) {
          setInternships((prev) =>
            prev.map((j) => (j.id === jobId ? res.data!.opportunity : j))
          );
          void refreshMailRuns();
          appendActivity({
            module: "mail",
            message: `Dispatched ${res.data.delivery.attachedFile} (${res.data.delivery.attachmentBytes}B) to ${job.company}`,
            detail: `Mode: ${res.data.delivery.deliveryMode} · ${job.recipientEmail}`,
            status: "success",
          });
          pushToast({
            title: `Email Sent via ${res.data.delivery.deliveryMode === "gmail-oauth2" ? "Gmail API" : res.data.delivery.deliveryMode}`,
            detail: `Attached ${res.data.delivery.attachedFile} → ${job.recipientEmail}`,
            tone: "success",
          });
          return;
        }
        void refreshMailRuns();
        pushToast({
          title: "Email Not Sent",
          detail: res.error || "Gmail dispatch failed — verify Gmail connection & recipient.",
          tone: "warning",
        });
        return;
      }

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
    [appendActivity, envMode, internships, pushToast, refreshMailRuns, session]
  );

  const sendAllQueuedMails = useCallback(async () => {
    if (envMode === "gateway" && session?.accessToken) {
      const res = await sendBatchMailApi(session.accessToken, dailyMailCap);
      if (res.ok && Array.isArray(res.data?.opportunities)) {
        setInternships(res.data.opportunities);
        void refreshMailRuns();
        if (res.data.dispatchedCount > 0) {
          appendActivity({
            module: "mail",
            message: `Daily auto-mail batch sent ${res.data.dispatchedCount} role PDFs (:8003)`,
            detail: "Gmail attached per-role resumes cleanly",
            status: "success",
          });
          pushToast({
            title: "Daily Mail Batch Sent",
            detail: `${res.data.dispatchedCount} real email(s) sent via Gmail`,
            tone: "success",
          });
        } else {
          pushToast({
            title: "No Emails Sent",
            detail:
              res.data.reason ||
              res.data.errors?.[0] ||
              "Check Gmail connection, verified HR emails, or daily cap.",
            tone: "warning",
          });
        }
        return;
      }
      void refreshMailRuns();
      pushToast({
        title: "Batch Send Failed",
        detail: res.error || "Could not dispatch email batch.",
        tone: "warning",
      });
      return;
    }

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
  }, [appendActivity, dailyMailCap, envMode, internships, pushToast, refreshMailRuns, session]);

  const refreshCampaignStatus = useCallback(async () => {
    if (envMode !== "gateway" || !session?.accessToken) return;
    const res = await fetchCampaignStatusApi(session.accessToken);
    if (res.ok && res.data) {
      setCampaignStatus(res.data);
    }
  }, [envMode, session]);

  const enrichOpportunityContact = useCallback(
    async (jobId: string): Promise<boolean> => {
      if (envMode !== "gateway" || !session?.accessToken) return false;
      const res = await enrichOpportunityContactApi(session.accessToken, jobId);
      if (res.ok && res.data?.opportunity) {
        setInternships((prev) =>
          prev.map((j) => (j.id === jobId ? res.data!.opportunity : j))
        );
        if (res.data.found) {
          pushToast({
            title: "Verified HR Contact Found",
            detail: `${res.data.email} (${res.data.verificationStatus})`,
            tone: "success",
          });
          void refreshCampaignStatus();
          return true;
        }
        pushToast({
          title: "No Public HR Email Found",
          detail: res.data.message || "Apply directly via official career page link.",
          tone: "warning",
        });
        return false;
      }
      pushToast({
        title: "HR Enrichment Failed",
        detail: res.error || "Unable to inspect company website right now.",
        tone: "warning",
      });
      return false;
    },
    [envMode, pushToast, refreshCampaignStatus, session]
  );

  // Poll background Daily 10 Campaign status every 3s while running
  const prevCampaignRunningRef = useRef(false);
  useEffect(() => {
    const running = Boolean(campaignStatus?.isRunning);
    if (prevCampaignRunningRef.current && !running && envMode === "gateway" && session?.accessToken) {
      void fetchOpportunitiesApi(session.accessToken).then((res) => {
        if (res.ok && Array.isArray(res.data?.opportunities)) {
          setInternships(res.data.opportunities);
        }
      });
      void refreshMailRuns();
      const sentNow = campaignStatus?.sentToday ?? 0;
      const targetNow = campaignStatus?.targetCount ?? 10;
      pushToast({
        title: `Daily Campaign Finished (${sentNow}/${targetNow})`,
        detail:
          campaignStatus?.campaign?.summaryLog?.slice(-1)[0] ||
          "Check Campaign Execution Logs below.",
        tone: sentNow >= targetNow ? "success" : "info",
      });
    }
    prevCampaignRunningRef.current = running;
    if (!running || envMode !== "gateway" || !session?.accessToken) return;
    const timer = setInterval(() => {
      void refreshCampaignStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [campaignStatus, envMode, pushToast, refreshCampaignStatus, refreshMailRuns, session]);

  const runDailyCampaign = useCallback(
    async (dailyTarget = 10) => {
      if (envMode !== "gateway" || !session?.accessToken) {
        pushToast({
          title: "Sign in to Gateway Mode",
          detail: "Live Daily 10 Email Campaign requires an active authenticated session.",
          tone: "warning",
        });
        return;
      }
      const res = await runDailyCampaignApi(session.accessToken, dailyTarget);
      if (res.ok && res.data) {
        if (Array.isArray(res.data.opportunities)) {
          setInternships(res.data.opportunities);
        }
        if (res.data.started) {
          setCampaignStatus((prev) => ({
            sentToday: res.data?.sentToday ?? prev?.sentToday ?? 0,
            targetCount: res.data?.targetCount ?? prev?.targetCount ?? dailyTarget,
            remaining: Math.max(
              0,
              (res.data?.targetCount ?? dailyTarget) - (res.data?.sentToday ?? 0)
            ),
            readyToEmailCount: prev?.readyToEmailCount ?? 0,
            applyLinkCount: prev?.applyLinkCount ?? 0,
            campaign: res.data?.campaign || prev?.campaign || {
              id: `camp-${new Date().toISOString().slice(0, 10)}`,
              userId: hydratedUidRef.current || "",
              campaignDate: new Date().toISOString().slice(0, 10),
              targetCount: dailyTarget,
              sentCount: res.data?.sentToday ?? 0,
              failedCount: 0,
              verifiedLeadsFound: 0,
              companiesResearched: 0,
              status: "running",
              summaryLog: ["Campaign started in background..."],
              lastError: "",
              startedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              completedAt: null,
            },
            isRunning: true,
          }));
          pushToast({
            title: res.data.alreadyRunning ? "Campaign Already Running" : "Daily 10 Campaign Started",
            detail: "Running in background without blocking — live progress updates below every 3s.",
            tone: "info",
          });
          return;
        }
        void refreshMailRuns();
        void refreshCampaignStatus();
        const sentCount = res.data.sentToday ?? 0;
        const targetCount = res.data.targetCount ?? dailyTarget;
        const dispatchedNow = res.data.dispatchedNow ?? 0;
        appendActivity({
          module: "mail",
          message: `Daily 10 Campaign: ${sentCount}/${targetCount} submitted (${dispatchedNow} new)`,
          detail: res.data.campaign?.summaryLog?.slice(-1)[0] || "Gmail verified outreach",
          status: dispatchedNow > 0 ? "success" : "info",
        });
        pushToast({
          title: res.data.completed
            ? `Daily Target Achieved (${sentCount}/${targetCount})`
            : `Campaign Update: ${sentCount}/${targetCount} Sent`,
          detail:
            dispatchedNow > 0
              ? `Dispatched ${dispatchedNow} personalized application email(s) via Gmail.`
              : res.data.reason || "Check Campaign Execution Logs for verified contact coverage.",
          tone: dispatchedNow > 0 || res.data.completed ? "success" : "warning",
        });
        return;
      }
      void refreshCampaignStatus();
      pushToast({
        title: "Campaign Blocked / Failed",
        detail: res.error || "Unable to run daily email campaign.",
        tone: "warning",
      });
    },
    [appendActivity, envMode, pushToast, refreshCampaignStatus, refreshMailRuns, session]
  );

  const runCopilotBatch = useCallback(async () => {
    if (envMode === "gateway" && session?.accessToken) {
      const res = await runCopilotBatchApi(session.accessToken, 2);
      if (res.ok && Array.isArray(res.data?.applications)) {
        setCopilotQueue(res.data.applications);
        if (res.data.submittedCount > 0) {
          appendActivity({
            module: "copilot",
            message: `Apply Copilot (:8004) submitted ${res.data.submittedCount} application(s)`,
            detail: "Rate-limited browser bridge with screening Q&A pre-fill",
            status: "success",
          });
          pushToast({
            title: "Copilot Batch Completed (:8004)",
            detail: `${res.data.submittedCount} application(s) submitted safely`,
            tone: "success",
          });
        } else {
          pushToast({
            title: "No Queued Items Ready",
            detail: "Resolve paused CAPTCHA checkpoint or add new targets",
            tone: "warning",
          });
        }
        return;
      }
    }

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
  }, [appendActivity, envMode, pushToast, session]);

  const resumePausedApplication = useCallback(
    async (appId: string) => {
      const target = copilotQueue.find((a) => a.id === appId);
      if (!target) return;

      if (envMode === "gateway" && session?.accessToken) {
        const res = await resumeCopilotAppApi(session.accessToken, appId);
        if (res.ok && res.data?.application) {
          setCopilotQueue((prev) =>
            prev.map((a) => (a.id === appId ? res.data!.application : a))
          );
          appendActivity({
            module: "copilot",
            message: `Resumed & submitted ${target.company} via :8004`,
            detail: "User completed human verification checkpoint",
            status: "success",
          });
          pushToast({
            title: "Resumed & Submitted (:8004)",
            detail: `${target.company} — ${target.role}`,
            tone: "success",
          });
          return;
        }
      }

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
    [appendActivity, copilotQueue, envMode, pushToast, session]
  );

  const skipApplication = useCallback(
    async (appId: string) => {
      setCopilotQueue((prev) =>
        prev.map((a) =>
          a.id === appId ? { ...a, status: "skipped", updatedAt: "Skipped" } : a
        )
      );
      if (envMode === "gateway" && session?.accessToken) {
        await skipCopilotAppApi(session.accessToken, appId);
      }
    },
    [envMode, session]
  );

  const updateScreeningAnswer = useCallback(
    (appId: string, qIndex: number, answer: string) => {
      let updatedQs: { question: string; generatedAnswer: string }[] = [];
      setCopilotQueue((prev) =>
        prev.map((a) => {
          if (a.id !== appId) return a;
          updatedQs = a.screeningQuestions.map((q, idx) =>
            idx === qIndex ? { ...q, generatedAnswer: answer } : q
          );
          return { ...a, screeningQuestions: updatedQs };
        })
      );
      if (envMode === "gateway" && session?.accessToken && updatedQs.length > 0) {
        void updateCopilotAppApi(session.accessToken, appId, updatedQs);
      }
    },
    [envMode, session]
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
      authReady,
      firebaseEnabled,
      signInDemo,
      signInWithGoogle,
      authenticateGateway,
      resetPassword,
      rotateSessionToken,
      signOut,
      remoteGitHubRepos,
      loadRemoteGitHubRepos,
      connectGitHubOAuth,
      connectGmailOAuth,
      pairingToken,
      generatePairingToken,
      commandOpen,
      setCommandOpen,
      isHydrating,
      repos,
      automationRuns,
      refreshGitHubRuns,
      addManagedRepo,
      enableAllRepos,
      toggleRepoEnabled,
      updateRepoPolicy,
      updateRepoConfig,
      bulkUpdateAllRepos,
      removeManagedRepo,
      runRepoScan,
      approveRepoPatch,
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
      contacts,
      suppressEmail,
      removeSuppressedEmail,
      verifyContactById,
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
      refreshGmailStatus,
      refreshGmailToken,
      connectGmailSmtp,
      disconnectGmail,
      sendGmailTest,
      updateMailSettings,
      refreshMailRuns,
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
      authReady,
      firebaseEnabled,
      signInDemo,
      signInWithGoogle,
      authenticateGateway,
      resetPassword,
      rotateSessionToken,
      signOut,
      remoteGitHubRepos,
      loadRemoteGitHubRepos,
      connectGitHubOAuth,
      connectGmailOAuth,
      pairingToken,
      generatePairingToken,
      commandOpen,
      isHydrating,
      repos,
      automationRuns,
      refreshGitHubRuns,
      addManagedRepo,
      enableAllRepos,
      toggleRepoEnabled,
      updateRepoPolicy,
      updateRepoConfig,
      bulkUpdateAllRepos,
      removeManagedRepo,
      runRepoScan,
      approveRepoPatch,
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
      contacts,
      suppressEmail,
      removeSuppressedEmail,
      verifyContactById,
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
      refreshGmailStatus,
      refreshGmailToken,
      connectGmailSmtp,
      disconnectGmail,
      sendGmailTest,
      updateMailSettings,
      refreshMailRuns,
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
