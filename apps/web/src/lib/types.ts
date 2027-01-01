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

export type OpportunityType = "internship" | "fulltime" | "both";
export type WorkMode = "remote" | "hybrid" | "onsite" | "any";

export interface ParsedResumeProject {
  name: string;
  summary: string;
  tech: string[];
}

export interface ParsedResumeProfile {
  id: string;
  resumeId: string;
  candidateName: string;
  email: string;
  phone: string;
  education: string[];
  skills: string[];
  experience: string[];
  projects: ParsedResumeProject[];
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  rawSummary: string;
  confidenceScore: number;
  verifiedByUser: boolean;
  verifiedAt?: string | null;
  updatedAt?: string;
}

export interface ResumeVaultItem {
  id: string;
  fileName: string;
  sha256Hash: string;
  storageDriver: "pg" | "local" | "s3";
  sizeBytes: number;
  mimeType: string;
  version: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  parsedProfile: ParsedResumeProfile | null;
  mappedRoleIds: string[];
}

export interface RoleResumeProfile {
  id: string;
  roleName: string;
  keywords: string[];
  requiredSkills?: string[];
  resumeFileName: string;
  resumeSizeKb: number;
  resumeUpdatedAt: string;
  enabled: boolean;
  opportunityType?: OpportunityType;
  preferredExperience?: string;
  locationPref?: string;
  workMode?: WorkMode;
  mappedResumeId?: string;
  parsedProfile?: ParsedResumeProfile | null;
  dailyQuota?: number;
  scheduleTimes?: string[];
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

export type ContactVerificationStatus =
  | "verified_public"
  | "mx_verified"
  | "domain_valid"
  | "mailbox_unknown"
  | "risky_contact"
  | "invalid_or_bounced"
  | "no_public_contact"
  | "verified"
  | "risky"
  | "unverified";

export interface MatchBreakdown {
  skillsScore: number;
  roleScore: number;
  experienceScore: number;
  educationScore: number;
  locationScore: number;
  projectsScore: number;
  weightedTotal: number;
  tier: "Excellent Match" | "Good Match" | "Review Required" | "Reject";
  eligible: boolean;
  eligibilityReason: string;
  freshnessBucket?: "fresh_7d" | "recent_30d" | "unknown_date" | "expired_old";
  freshnessDays?: number | null;
}

export interface SourceBreakdownEntry {
  source: string;
  status?: "checked" | "failed" | "skipped_throttled";
  throttled?: boolean;
  listingsFound: number;
  freshListings: number;
  expiredSkipped?: number;
  relevantMatches: number;
  duplicatesSkipped: number;
  verifiedContacts: number;
  nextCursor?: number;
}

export interface EmailCampaignStatusResponse {
  campaign: {
    id: string;
    userId: string;
    campaignDate: string;
    targetCount: number;
    sentCount: number;
    failedCount: number;
    verifiedLeadsFound: number;
    companiesResearched: number;
    status: "idle" | "running" | "completed" | "partial_shortage" | "paused" | "error";
    summaryLog: string[];
    lastError: string;
    startedAt: string;
    updatedAt: string;
    completedAt: string | null;
  };
  sentToday: number;
  targetCount: number;
  remaining: number;
  readyToEmailCount: number;
  applyLinkCount: number;
  isRunning: boolean;
}

export interface DiscoveryRunSummary {
  id: string;
  triggerSource: string;
  companiesDiscovered: number;
  careerPagesChecked: number;
  listingsFound: number;
  freshListings?: number;
  expiredSkipped?: number;
  activeInternships: number;
  relevantMatches: number;
  duplicatesRemoved: number;
  websitesChecked?: number;
  verifiedContacts: number;
  sourceBreakdown?: SourceBreakdownEntry[];
  status: string;
  errors: string[];
  createdAt: string;
}

export interface SuppressionEntry {
  id: string;
  email: string;
  domain: string;
  reason: string;
  source: string;
  createdAt: string;
}

export interface ContactEntry {
  id: string;
  companyId: string;
  opportunityId: string;
  roleId: string;
  recruiterName: string;
  designation: string;
  email: string;
  verificationStatus: ContactVerificationStatus;
  verificationDetails: Record<string, unknown>;
  verifiedAt: string | null;
  sources: {
    id: string;
    sourceUrl: string;
    discoveryMethod: string;
    evidenceSnippet: string;
    discoveredAt: string;
  }[];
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
  opportunityType?: "internship" | "fulltime";
  contactName?: string;
  verificationStatus?: ContactVerificationStatus;
  atsProvider?: string;
  applyUrl?: string;
  contactSourceUrl?: string;
  contactCheckedAt?: string;
  contactEvidenceSnippet?: string;
  freshnessDays?: number | null;
  sourceConfidence?: number;
  eligibilityNotes?: string;
  workMode?: WorkMode;
  matchBreakdown?: MatchBreakdown;
  sourceReferences?: { source: string; url: string; discoveredAt: string }[];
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
