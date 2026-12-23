export type PlatformTarget = "LINKEDIN" | "UNSTOP" | "BOTH";
export type JobPlatform = "LINKEDIN" | "UNSTOP";
export type ApplyMode = "ASSISTED" | "AUTO" | "PAUSED";
export type JobType = "INTERNSHIP" | "FULL_TIME" | "BOTH";
export type DatePostedFilter = "PAST_24H" | "PAST_WEEK" | "PAST_MONTH";
export type ApplyType = "EASY_APPLY" | "EXTERNAL";
export type JobStatus =
  | "DISCOVERED"
  | "MATCHED"
  | "FORM_FILLED_READY"
  | "APPLIED"
  | "SKIPPED"
  | "NEEDS_USER_INPUT"
  | "PAUSED_CAPTCHA";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  pairingTokenHash: string | null;
  extensionLastSeenAt: string | null;
  extensionStatus: "DISCONNECTED" | "CONNECTED" | "PAUSED_CAPTCHA";
  createdAt: string;
}

export interface ProfileRecord {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  currentCity: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  college: string;
  degree: string;
  branch: string;
  graduationYear: number | null;
  cgpa: string;
  skills: string[];
  experienceYears: number;
  noticePeriodDays: number;
  workAuthorization: string;
  updatedAt: string;
}

export interface ResumeRecord {
  id: string;
  userId: string;
  roleLabel: string;
  fileName: string;
  keywords: string[];
  summary: string;
  storageUrl: string;
  isDefault: boolean;
  createdAt: string;
}

export interface AnswerMemoryRecord {
  id: string;
  userId: string;
  questionPattern: string;
  answerValue: string;
  fieldType: "text" | "number" | "select" | "radio" | "checkbox";
  createdAt: string;
}

export interface ScheduleRecord {
  id: string;
  userId: string;
  name: string;
  platform: PlatformTarget;
  roleKeywords: string[];
  locations: string[];
  jobType: JobType;
  easyApplyOnly: boolean;
  datePosted: DatePostedFilter;
  scheduleTimesIst: string[];
  dailyApplyLimit: number;
  minMatchScore: number;
  mode: ApplyMode;
  enabled: boolean;
  lastRunSlot: string | null;
  createdAt: string;
}

export interface DiscoveredJobRecord {
  id: string;
  userId: string;
  platform: JobPlatform;
  linkedinJobId: string;
  scheduleId: string | null;
  title: string;
  company: string;
  location: string;
  workMode: string;
  applyType: ApplyType;
  jobUrl: string;
  description: string;
  matchScore: number;
  matchedResumeId: string | null;
  matchedResumeName: string | null;
  status: JobStatus;
  missingQuestions: string[];
  closesAt?: string;
  discoveredAt: string;
}

export interface ApplicationRecord {
  id: string;
  userId: string;
  platform: JobPlatform;
  jobId: string;
  linkedinJobId: string;
  company: string;
  title: string;
  resumeId: string | null;
  resumeName: string | null;
  status: "APPLIED" | "SKIPPED" | "NEEDS_USER_INPUT" | "PAUSED_CAPTCHA";
  filledAnswers: Record<string, string>;
  notes: string;
  appliedAt: string;
}
