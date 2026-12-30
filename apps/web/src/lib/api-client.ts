import {
  AutomationRun,
  ContactEntry,
  CopilotApplication,
  DiscoveryRunSummary,
  EmailCampaignStatusResponse,
  GmailConnectionStatus,
  InternshipOpportunity,
  MailAutomationSettings,
  MailRun,
  ManagedRepo,
  OpportunityType,
  ParsedResumeProfile,
  ResumeVaultItem,
  RoleResumeProfile,
  ServiceHealth,
  SuppressionEntry,
  VaultCredential,
  WorkMode,
} from "./types";

const DEFAULT_PROD_GATEWAY_URL = "https://cadence-gateway.onrender.com";

function getGatewayUrl(): string {
  if (process.env.NEXT_PUBLIC_GATEWAY_URL) {
    return process.env.NEXT_PUBLIC_GATEWAY_URL.replace(/\/+$/, "");
  }
  if (
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1"
  ) {
    return DEFAULT_PROD_GATEWAY_URL;
  }
  return "http://localhost:8000";
}

export interface GatewayRequestOptions extends RequestInit {
  token?: string;
}

export async function gatewayRequest<T>(
  path: string,
  options: GatewayRequestOptions = {}
): Promise<{ ok: boolean; status?: number; data?: T; error?: string }> {
  const { token, headers, ...rest } = options;
  try {
    const res = await fetch(`${getGatewayUrl()}${path}`, {
      ...rest,
      headers: {
        ...(rest.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers || {}),
      },
    });
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    if (!res.ok) {
      const errMsg =
        (parsed as { error?: string } | undefined)?.error ||
        `Gateway responded ${res.status}`;
      return { ok: false, status: res.status, error: errMsg };
    }
    return { ok: true, status: res.status, data: parsed as T };
  } catch {
    return {
      ok: false,
      error: "Gateway unreachable (running in UI sandbox mode)",
    };
  }
}

export interface AuthResponse {
  user: { id: string; email: string; name: string; role: string };
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export const GATEWAY_ENDPOINTS = {
  authLogin: "/api/v1/auth/login",
  authRegister: "/api/v1/auth/register",
  authVerify: "/api/v1/auth/verify",
  vaultCredentials: "/api/v1/vault/credentials",
  githubScan: "/api/v1/github/scan",
  githubCommit: "/api/v1/github/commit",
  jobsDiscover: "/api/v1/jobs/discover",
  mailSend: "/api/v1/mail/send",
  copilotRun: "/api/v1/copilot/run",
  slmModels: "/api/v1/slm/models",
  healthMatrix: "/api/v1/gateway/health",
} as const;

export function loginWithGateway(email: string, password: string) {
  return gatewayRequest<AuthResponse>(GATEWAY_ENDPOINTS.authLogin, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function registerWithGateway(
  email: string,
  password: string,
  name: string
) {
  return gatewayRequest<AuthResponse>(GATEWAY_ENDPOINTS.authRegister, {
    method: "POST",
    body: JSON.stringify({ email, password, name }),
  });
}

export function refreshGatewayToken(refreshToken: string) {
  return gatewayRequest<{ accessToken: string; expiresIn: string }>(
    "/api/v1/auth/refresh",
    {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }
  );
}

export function verifyAuthSessionApi(token: string) {
  return gatewayRequest<{
    valid: boolean;
    user?: { id: string; email: string; name: string; role: string };
  }>(GATEWAY_ENDPOINTS.authVerify, { token });
}

export function fetchGatewayHealth() {
  return gatewayRequest<{
    gateway: ServiceHealth;
    services: ServiceHealth[];
  }>(GATEWAY_ENDPOINTS.healthMatrix);
}

export function fetchVaultCredentials(token: string) {
  return gatewayRequest<{ credentials: VaultCredential[] }>(
    GATEWAY_ENDPOINTS.vaultCredentials,
    { token }
  );
}

export function saveVaultCredential(
  token: string,
  payload: {
    id: string;
    provider: string;
    label: string;
    secret: string;
    scopes: string[];
  }
) {
  return gatewayRequest<{ credential: VaultCredential }>(
    GATEWAY_ENDPOINTS.vaultCredentials,
    {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export function disconnectVaultCredential(token: string, id: string) {
  return gatewayRequest<{ disconnected: boolean; id: string }>(
    `${GATEWAY_ENDPOINTS.vaultCredentials}/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      token,
    }
  );
}

export function fetchGitHubRepos(token: string) {
  return gatewayRequest<{ repos: ManagedRepo[] }>("/api/v1/github/repos", {
    token,
  });
}

export function addGitHubRepo(
  token: string,
  payload: {
    fullName: string;
    category: "leetcode" | "javascript" | "react" | "fullstack";
    branch?: string;
    commitPolicy?: "pr-review" | "direct-commit";
    maintenanceMode?:
      | "replace-fix"
      | "inline-comments"
      | "comment-replacement"
      | "readme-only";
    customPrompt?: string;
    minCommitsPerRun?: number;
    maxCommitsPerRun?: number;
    scheduleTimes?: string[];
    scheduleTzOffset?: number;
  }
) {
  return gatewayRequest<{ repo: ManagedRepo }>("/api/v1/github/repos", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function updateGitHubRepo(
  token: string,
  id: string,
  patch: {
    enabled?: boolean;
    commitPolicy?: "pr-review" | "direct-commit";
    maintenanceMode?:
      | "replace-fix"
      | "inline-comments"
      | "comment-replacement"
      | "readme-only";
    customPrompt?: string;
    minCommitsPerRun?: number;
    maxCommitsPerRun?: number;
    scheduleCron?: string;
    scheduleTimes?: string[];
    scheduleTzOffset?: number;
  }
) {
  return gatewayRequest<{ repo: ManagedRepo }>(
    `/api/v1/github/repos/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function bulkUpdateGitHubRepos(
  token: string,
  patch: {
    enabled?: boolean;
    commitPolicy?: "pr-review" | "direct-commit";
    maintenanceMode?:
      | "replace-fix"
      | "inline-comments"
      | "comment-replacement"
      | "readme-only";
    customPrompt?: string;
    minCommitsPerRun?: number;
    maxCommitsPerRun?: number;
    scheduleTimes?: string[];
    scheduleTzOffset?: number;
  }
) {
  return gatewayRequest<{ repos: ManagedRepo[] }>(
    "/api/v1/github/repos/bulk-update",
    {
      method: "POST",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function enableAllGitHubRepos(token: string) {
  return gatewayRequest<{ repos: ManagedRepo[] }>(
    "/api/v1/github/repos/enable-all",
    {
      method: "POST",
      token,
    }
  );
}

export function deleteGitHubRepo(token: string, id: string) {
  return gatewayRequest<{ ok: boolean; id: string }>(
    `/api/v1/github/repos/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      token,
    }
  );
}

export function scanGitHubRepos(
  token: string,
  repoId?: string,
  model?: string,
  autoCommit?: boolean,
  scheduledOnly?: boolean,
  slotKey?: string
) {
  return gatewayRequest<{
    scannedCount: number;
    commitsTriggered?: number;
    usedGitHubApi: boolean;
    repos: ManagedRepo[];
  }>("/api/v1/github/repos/scan", {
    method: "POST",
    token,
    body: JSON.stringify({ repoId, model, autoCommit, scheduledOnly, slotKey }),
  });
}

export function approveGitHubRepoPatch(token: string, id: string) {
  return gatewayRequest<{
    mode: "github-live" | "dry-run";
    githubNote?: string;
    repo: ManagedRepo | null;
  }>(`/api/v1/github/repos/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    token,
  });
}

export function fetchGitHubRuns(token: string) {
  return gatewayRequest<{ runs: AutomationRun[] }>(
    "/api/v1/github/repos/runs",
    {
      token,
    }
  );
}

export function fetchResumesApi(token: string) {
  return gatewayRequest<{ resumes: ResumeVaultItem[] }>("/api/v1/jobs/resumes", {
    token,
  });
}

export function uploadResumeApi(
  token: string,
  payload: { resumeId?: string; fileName: string; pdfBase64: string }
) {
  return gatewayRequest<{
    resume: ResumeVaultItem;
    parsedProfile: ParsedResumeProfile;
    meta?: {
      pdfType?: "text" | "scanned";
      engineUsed?: string;
      embeddedLinksCount?: number;
    };
  }>("/api/v1/jobs/resumes/upload", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function verifyResumeProfileApi(
  token: string,
  resumeId: string,
  patch: Partial<ParsedResumeProfile> & { verifiedByUser?: boolean }
) {
  return gatewayRequest<{ parsedProfile: ParsedResumeProfile }>(
    `/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}/verify-profile`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function deleteResumeApi(token: string, resumeId: string) {
  return gatewayRequest<{ ok: boolean }>(
    `/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}`,
    {
      method: "DELETE",
      token,
    }
  );
}

export async function downloadResumeBlobApi(
  token: string,
  resumeId: string
): Promise<{ ok: boolean; blob?: Blob; error?: string }> {
  try {
    const res = await fetch(
      `${getGatewayUrl()}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}/download`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (!res.ok) {
      return { ok: false, error: `Download failed (${res.status})` };
    }
    return { ok: true, blob: await res.blob() };
  } catch {
    return { ok: false, error: "Network error downloading resume PDF" };
  }
}

export function fetchRoleProfiles(token: string) {
  return gatewayRequest<{ roles: RoleResumeProfile[] }>("/api/v1/jobs/roles", {
    token,
  });
}

export function createRoleProfileApi(
  token: string,
  payload: {
    roleName: string;
    keywords: string[];
    requiredSkills?: string[];
    resumeId?: string;
    resumeFileName: string;
    pdfBase64?: string;
    opportunityType?: OpportunityType;
    preferredExperience?: string;
    locationPref?: string;
    workMode?: WorkMode;
    dailyQuota?: number;
    scheduleTimes?: string[];
  }
) {
  return gatewayRequest<{ role: RoleResumeProfile }>("/api/v1/jobs/roles", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function uploadRoleResumeApi(
  token: string,
  roleId: string,
  payload: { resumeFileName: string; pdfBase64?: string }
) {
  return gatewayRequest<{ role: RoleResumeProfile }>(
    `/api/v1/jobs/roles/${encodeURIComponent(roleId)}/resume`,
    {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export function mapRoleResumeApi(
  token: string,
  roleId: string,
  resumeId: string
) {
  return gatewayRequest<{ role: RoleResumeProfile }>(
    `/api/v1/jobs/roles/${encodeURIComponent(roleId)}/resume-map`,
    {
      method: "PUT",
      token,
      body: JSON.stringify({ resumeId }),
    }
  );
}

export function updateRoleProfileApi(
  token: string,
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
) {
  return gatewayRequest<{ role: RoleResumeProfile }>(
    `/api/v1/jobs/roles/${encodeURIComponent(roleId)}`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function deleteRoleProfileApi(token: string, roleId: string) {
  return gatewayRequest<{ ok: boolean }>(
    `/api/v1/jobs/roles/${encodeURIComponent(roleId)}`,
    {
      method: "DELETE",
      token,
    }
  );
}

export function toggleRoleProfileApi(
  token: string,
  roleId: string,
  enabled: boolean
) {
  return gatewayRequest<{ role: RoleResumeProfile }>(
    `/api/v1/jobs/roles/${encodeURIComponent(roleId)}`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify({ enabled }),
    }
  );
}

export function fetchOpportunitiesApi(token: string) {
  return gatewayRequest<{ opportunities: InternshipOpportunity[] }>(
    "/api/v1/jobs/opportunities",
    { token }
  );
}

export function discoverOpportunitiesApi(token: string, careerUrl?: string) {
  return gatewayRequest<{
    discoveredCount: number;
    telemetry?: DiscoveryRunSummary;
    opportunities: InternshipOpportunity[];
  }>("/api/v1/jobs/discover", {
    method: "POST",
    token,
    body: JSON.stringify({ careerUrl }),
  });
}

export function fetchDiscoveryRunsApi(token: string) {
  return gatewayRequest<{ runs: DiscoveryRunSummary[] }>(
    "/api/v1/jobs/discovery-runs",
    { token }
  );
}

export function fetchContactsApi(token: string) {
  return gatewayRequest<{ contacts: ContactEntry[] }>("/api/v1/jobs/contacts", {
    token,
  });
}

export function verifyContactApi(token: string, contactId: string) {
  return gatewayRequest<{ contact: ContactEntry }>(
    `/api/v1/jobs/contacts/${encodeURIComponent(contactId)}/verify`,
    { method: "POST", token }
  );
}

export function fetchSuppressionsApi(token: string) {
  return gatewayRequest<{ suppressions: SuppressionEntry[] }>(
    "/api/v1/jobs/suppression",
    { token }
  );
}

export function addSuppressionApi(
  token: string,
  payload: { email: string; reason?: string }
) {
  return gatewayRequest<{ suppression: SuppressionEntry }>(
    "/api/v1/jobs/suppression",
    {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export function removeSuppressionApi(token: string, email: string) {
  return gatewayRequest<{ ok: boolean }>(
    `/api/v1/jobs/suppression/${encodeURIComponent(email)}`,
    { method: "DELETE", token }
  );
}

export function updateOpportunityApi(
  token: string,
  jobId: string,
  patch: { matchedRoleId?: string; subject?: string; body?: string }
) {
  return gatewayRequest<{ opportunity: InternshipOpportunity }>(
    `/api/v1/jobs/opportunities/${encodeURIComponent(jobId)}`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function sendSingleMailApi(token: string, jobId: string) {
  return gatewayRequest<{
    delivery: {
      deliveryMode: string;
      attachedFile: string;
      attachmentBytes: number;
    };
    opportunity: InternshipOpportunity;
  }>(`/api/v1/mail/send/${encodeURIComponent(jobId)}`, {
    method: "POST",
    token,
  });
}

export function sendBatchMailApi(token: string, dailyCap: number) {
  return gatewayRequest<{
    dispatchedCount: number;
    paused?: boolean;
    reason?: string;
    errors?: string[];
    noEmailCount?: number;
    opportunities: InternshipOpportunity[];
  }>("/api/v1/mail/send-batch", {
    method: "POST",
    token,
    body: JSON.stringify({ dailyCap }),
  });
}

export function fetchGmailStatusApi(token: string) {
  return gatewayRequest<GmailConnectionStatus>("/api/v1/mail/gmail/status", {
    token,
  });
}

export function refreshGmailTokenApi(token: string) {
  return gatewayRequest<GmailConnectionStatus & { ok?: boolean; refreshed?: boolean }>(
    "/api/v1/mail/gmail/refresh",
    {
      method: "POST",
      token,
    }
  );
}

export function disconnectGmailApi(token: string) {
  return gatewayRequest<GmailConnectionStatus & { ok?: boolean }>(
    "/api/v1/mail/gmail/disconnect",
    {
      method: "POST",
      token,
    }
  );
}

export function connectGmailSmtpApi(
  token: string,
  payload: { email: string; appPassword: string }
) {
  return gatewayRequest<{
    ok: boolean;
    connected: boolean;
    mode: "smtp";
    email: string;
  }>("/api/v1/mail/gmail/connect-smtp", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function sendGmailTestApi(token: string, toEmail?: string) {
  return gatewayRequest<{
    ok: boolean;
    deliveryMode?: string;
    to?: string;
    messageId?: string;
  }>("/api/v1/mail/gmail/test-send", {
    method: "POST",
    token,
    body: JSON.stringify({ toEmail }),
  });
}

export function fetchMailSettingsApi(token: string) {
  return gatewayRequest<{ settings: MailAutomationSettings }>(
    "/api/v1/mail/mail/settings",
    { token }
  );
}

export function updateMailSettingsApi(
  token: string,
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
) {
  return gatewayRequest<{ settings: MailAutomationSettings }>(
    "/api/v1/mail/mail/settings",
    {
      method: "PATCH",
      token,
      body: JSON.stringify(patch),
    }
  );
}

export function fetchMailRunsApi(token: string) {
  return gatewayRequest<{ runs: MailRun[] }>("/api/v1/mail/mail/runs", {
    token,
  });
}

export function fetchCampaignStatusApi(token: string) {
  return gatewayRequest<EmailCampaignStatusResponse>("/api/v1/mail/campaign/status", {
    token,
  });
}

export function runDailyCampaignApi(token: string, dailyTarget = 10) {
  return gatewayRequest<{
    started?: boolean;
    alreadyRunning?: boolean;
    isRunning?: boolean;
    completed?: boolean;
    paused?: boolean;
    reason?: string;
    sentToday?: number;
    targetCount?: number;
    dispatchedNow?: number;
    campaign?: EmailCampaignStatusResponse["campaign"];
    opportunities?: InternshipOpportunity[];
  }>("/api/v1/mail/campaign/run-daily", {
    method: "POST",
    token,
    body: JSON.stringify({ dailyTarget, triggerSource: "manual-batch", async: true }),
  });
}

export function enrichOpportunityContactApi(token: string, jobId: string) {
  return gatewayRequest<{
    found: boolean;
    email?: string;
    verificationStatus?: string;
    sourceUrl?: string;
    message?: string;
    opportunity: InternshipOpportunity;
  }>(`/api/v1/jobs/opportunities/${encodeURIComponent(jobId)}/enrich-contact`, {
    method: "POST",
    token,
  });
}

export function fetchCopilotApplicationsApi(token: string) {
  return gatewayRequest<{ applications: CopilotApplication[] }>(
    "/api/v1/copilot/applications",
    { token }
  );
}

export function runCopilotBatchApi(token: string, limit = 2) {
  return gatewayRequest<{
    submittedCount: number;
    applications: CopilotApplication[];
  }>("/api/v1/copilot/run-batch", {
    method: "POST",
    token,
    body: JSON.stringify({ limit }),
  });
}

export function resumeCopilotAppApi(token: string, appId: string) {
  return gatewayRequest<{ application: CopilotApplication }>(
    `/api/v1/copilot/applications/${encodeURIComponent(appId)}/resume`,
    {
      method: "POST",
      token,
    }
  );
}

export function skipCopilotAppApi(token: string, appId: string) {
  return gatewayRequest<{ application: CopilotApplication }>(
    `/api/v1/copilot/applications/${encodeURIComponent(appId)}/skip`,
    {
      method: "POST",
      token,
    }
  );
}

export function updateCopilotAppApi(
  token: string,
  appId: string,
  screeningQuestions: { question: string; generatedAnswer: string }[]
) {
  return gatewayRequest<{ application: CopilotApplication }>(
    `/api/v1/copilot/applications/${encodeURIComponent(appId)}`,
    {
      method: "PATCH",
      token,
      body: JSON.stringify({ screeningQuestions }),
    }
  );
}

export function presignResumeUploadApi(
  token: string,
  payload: { resumeId?: string; fileName: string; sizeBytes: number }
) {
  return gatewayRequest<{
    driver: "r2" | "s3" | "inline-base64";
    uploadUrl?: string;
    storageKey?: string;
    resumeId: string;
    version: number;
    fileName: string;
  }>("/api/v1/jobs/resumes/presign", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function completeResumeUploadApi(
  token: string,
  payload: { resumeId: string; fileName: string; storageKey: string; version: number }
) {
  return gatewayRequest<{
    resume: ResumeVaultItem;
    parsedProfile: ParsedResumeProfile;
    meta?: {
      storageDriver?: string;
      pdfType?: "text" | "scanned";
      engineUsed?: string;
    };
  }>("/api/v1/jobs/resumes/complete-upload", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function approveOpportunityApi(token: string, id: string) {
  return gatewayRequest<{ opportunity: InternshipOpportunity; approvalStatus: string }>(
    `/api/v1/jobs/opportunities/${encodeURIComponent(id)}/approve`,
    { method: "POST", token }
  );
}

export function rejectOpportunityApi(token: string, id: string) {
  return gatewayRequest<{ opportunity: InternshipOpportunity; approvalStatus: string }>(
    `/api/v1/jobs/opportunities/${encodeURIComponent(id)}/reject`,
    { method: "POST", token }
  );
}

export function approveBatchOpportunitiesApi(token: string, ids?: string[]) {
  return gatewayRequest<{ approvedCount: number }>(
    "/api/v1/jobs/opportunities/approve-batch",
    {
      method: "POST",
      token,
      body: JSON.stringify({ ids }),
    }
  );
}

export function fetchGitHubOAuthUrlApi(token: string, redirectUri: string) {
  const frontendOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  return gatewayRequest<{ url: string }>(
    `/api/v1/github/oauth/url?redirectUri=${encodeURIComponent(redirectUri)}${
      frontendOrigin ? `&frontendOrigin=${encodeURIComponent(frontendOrigin)}` : ""
    }`,
    { token }
  );
}

export function fetchRemoteGitHubReposApi(token: string) {
  return gatewayRequest<{
    remoteRepos: {
      id: number;
      fullName: string;
      defaultBranch: string;
      language: string | null;
      private: boolean;
    }[];
  }>("/api/v1/github/remote-repos", { token });
}

export function fetchGmailOAuthUrlApi(token: string, redirectUri: string) {
  const frontendOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  return gatewayRequest<{ url: string }>(
    `/api/v1/mail/oauth/url?redirectUri=${encodeURIComponent(redirectUri)}${
      frontendOrigin ? `&frontendOrigin=${encodeURIComponent(frontendOrigin)}` : ""
    }`,
    { token }
  );
}

export function createCopilotPairTokenApi(token: string) {
  return gatewayRequest<{ pairingToken: string }>("/api/v1/copilot/pair-token", {
    method: "POST",
    token,
  });
}

export function getPublicGatewayBase(): string {
  return getGatewayUrl();
}
