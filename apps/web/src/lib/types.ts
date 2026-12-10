export type ThemeMode = "light" | "dark";
export type EnvironmentMode = "sandbox" | "gateway";

export type RepoCategory = "leetcode" | "javascript" | "react" | "fullstack";
export type CommitPolicy = "pr-review" | "direct-commit";
export type MaintenanceMode =
  | "replace-fix"
  | "inline-comments"
  | "comment-replacement"
  | "readme-only";

export interface RepoDiffLine {
  type: "context" | "removed" | "added";
  lineNumberOld?: number;
  lineNumberNew?: number;
  content: string;
}

export interface ManagedRepo {
  id: string;
  fullName: string;
  category: RepoCategory;
  branch: string;
  enabled: boolean;
  commitPolicy: CommitPolicy;
  maintenanceMode?: MaintenanceMode;
  customPrompt?: string;
  minCommitsPerRun?: number;
  maxCommitsPerRun?: number;
  lastAutoSlot?: string;
  updatedAt?: string;
  scheduleCron: string;
  scheduleTimes?: string[];
  scheduleTzOffset?: number;
  lastCommitAt: string;
  lastCommitSha: string;
  openIssuesDetected: number;
  commitsThisWeek: number;
  rules: string[];
  latestPatch: {
    filePath: string;
    summary: string;
    reason: string;
    slmModel: string;
    status: "pending-review" | "pushed" | "pr-opened";
    lines: RepoDiffLine[];
  };
}

export interface AutomationRun {
  id: string;
  repoId: string;
  repoFullName: string;
  triggerSource: "scheduled-cron" | "browser-scheduler" | "manual-scan" | "manual-approve";
  scheduledSlot: string;
  maintenanceMode: MaintenanceMode;
  filePath: string;
  commitPolicy: "pr-review" | "direct-commit";
  status: "pushed" | "pr-opened" | "skipped" | "error";
  commitSha: string;
  prUrl: string;
  summary: string;
  errorMessage: string;
  createdAt: string;
}

export type JobSource =
  | "Official Site"
  | "Startup Career"
  | "Wellfound"
  | "LinkedIn"
  | "Unstop"
  | "Direct HR";
export type MailStatus = "queued" | "sent" | "drafted" | "replied";

export interface RoleResumeProfile {
  id: string;
  roleName: string;
  keywords: string[];
  resumeFileName: string;
  resumeSizeKb: number;
  resumeUpdatedAt: string;
  enabled: boolean;
}

export interface GmailConnectionStatus {
  connected: boolean;
  status?: "active" | "revoked" | "disconnected" | "error" | "none";
  mode: "oauth2" | "smtp" | "none";
  email: string;
  tokenExpiresAt?: string | null;
  lastCheckedAt?: string | null;
  lastError?: string;
  oauthConfigured: boolean;
}

export interface MailAutomationSettings {
  enabled: boolean;
  scheduleMode: "global" | "per-role";
  globalScheduleTimes: string[];
  scheduleTzOffset: number;
  dailyCap: number;
  lastAutoSlot: string;
  updatedAt: string;
}

export interface MailRun {
  id: string;
  opportunityId: string;
  roleId: string;
  roleName: string;
  company: string;
  recipientEmail: string;
  attachedResume: string;
  triggerSource: "manual-send" | "manual-batch" | "scheduled-cron" | "test-self";
  status: "sent" | "skipped" | "error";
  deliveryMode: string;
  messageId: string;
  gmailThreadId?: string;
  retryCount?: number;
  errorMessage: string;
  createdAt: string;
}

export interface InternshipOpportunity {
  id: string;
  role: string;
  company: string;
  location: string;
  stipend: string;
  source: JobSource;
  sourceUrl: string;
  matchedRoleId: string;
  attachedResumeName: string;
  matchScore: number;
  postedAgo: string;
  techStack: string[];
  recipientEmail: string;
  mailStatus: MailStatus;
  jdSummary: string;
  tailoredResume: {
    headline: string;
    targetSummary: string;
    highlightedSkills: string[];
    featuredProjects: {
      name: string;
      impact: string;
      stack: string[];
    }[];
    atsScore: number;
  };
  emailDraft: {
    subject: string;
    body: string;
  };
}

export type CopilotPlatform = "linkedin-easy-apply" | "unstop-direct";
export type CopilotStatus =
  | "queued"
  | "applying"
  | "paused-captcha"
  | "submitted"
  | "skipped";

export interface CopilotApplication {
  id: string;
  platform: CopilotPlatform;
  role: string;
  company: string;
  location: string;
  stipend: string;
  matchScore: number;
  status: CopilotStatus;
  pauseReason?: string;
  updatedAt: string;
  screeningQuestions: {
    question: string;
    generatedAnswer: string;
  }[];
}

export interface ServiceHealth {
  id: string;
  name: string;
  port: number;
  runtime: string;
  status: "healthy" | "degraded" | "offline";
  latencyMs: number;
  uptime: string;
  queueDepth: number;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  module: "github" | "mail" | "copilot" | "slm" | "auth";
  message: string;
  detail: string;
  status: "success" | "warning" | "info";
}

export interface VaultCredential {
  id: string;
  provider: string;
  label: string;
  connected: boolean;
  maskedValue: string;
  lastVerified: string;
  scopes: string[];
}

export interface UserSession {
  id?: string;
  email: string;
  name: string;
  role: string;
  authProvider?: "firebase" | "gateway" | "sandbox";
  accessToken?: string;
  refreshToken?: string;
  jwtTokenPreview: string;
  expiresIn: string;
}
