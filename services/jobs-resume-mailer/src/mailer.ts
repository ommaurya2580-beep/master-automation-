import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { JOBS_CONFIG } from "./config.js";
import type { IJobsMailRepo, RoleWithBuffer } from "./pg-store.js";
import type { OpportunityRecord } from "./store.js";

export async function generateEmailWithSlm(params: {
  roleName: string;
  targetRoleName?: string;
  company: string;
  recruiterName?: string;
  opportunityType?: "internship" | "fulltime";
  location?: string;
  techStack?: string[];
  jdSummary: string;
  resumeFileName: string;
  candidateName?: string;
  verifiedSkills?: string[];
  verifiedProjects?: { name: string; summary: string; tech?: string[] }[];
  education?: string[];
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  companySummary?: string;
  industry?: string;
}): Promise<{ subject: string; body: string }> {
  try {
    const slmBase = JOBS_CONFIG.slmRouterUrl.endsWith("/")
      ? JOBS_CONFIG.slmRouterUrl
      : `${JOBS_CONFIG.slmRouterUrl}/`;
    const res = await fetch(new URL("generate-email", slmBase).toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": JOBS_CONFIG.internalSecret,
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = (await res.json()) as { subject?: string; body?: string };
      if (data.subject && data.body) {
        return { subject: data.subject, body: data.body };
      }
    }
  } catch {
    // Fallback if SLM router unreachable
  }
  const safeName = params.candidateName || "Om Maurya";
  const greeting = params.recruiterName?.trim()
    ? `Hi ${params.recruiterName.trim()},`
    : `Hi ${params.company} Hiring Team,`;
  const skillsLine =
    params.verifiedSkills && params.verifiedSkills.length > 0
      ? `\n\nCore Skills: ${params.verifiedSkills.slice(0, 6).join(", ")}`
      : "";
  const projLines =
    params.verifiedProjects && params.verifiedProjects.length > 0
      ? `\n\nKey Projects:\n${params.verifiedProjects
          .slice(0, 2)
          .map((p) => `- ${p.name}${p.summary ? `: ${p.summary.slice(0, 120)}` : ""}`)
          .join("\n")}`
      : "";
  return {
    subject: `Application for ${params.roleName} — ${safeName}`,
    body: `${greeting}\n\nI am writing to apply for the ${params.roleName} position at ${params.company}.${skillsLine}${projLines}\n\nI have attached my dedicated resume (${params.resumeFileName}) for your review.\n\nBest regards,\n${safeName}`,
  };
}

export type OAuth2MailConfig = {
  kind: "oauth2";
  user: string;
  refreshToken: string;
  accessToken: string;
  expiresAt?: string;
  scopes?: string[];
};

export type SmtpMailConfig = {
  kind: "smtp";
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
};

export type MailTransportConfig = OAuth2MailConfig | SmtpMailConfig;

function buildVaultUrl(subPath: string): string {
  const vaultBase = JOBS_CONFIG.authVaultUrl.endsWith("/")
    ? JOBS_CONFIG.authVaultUrl
    : `${JOBS_CONFIG.authVaultUrl}/`;
  return new URL(subPath.replace(/^\/+/, ""), vaultBase).toString();
}

export async function fetchMailAuth(
  userId: string
): Promise<MailTransportConfig | null> {
  try {
    const res = await fetch(buildVaultUrl("vault/internal/decrypt"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": JOBS_CONFIG.internalSecret,
      },
      body: JSON.stringify({ userId, credId: "cred-gmail" }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { plaintext?: string };
    const raw = data.plaintext?.trim() || "";
    if (!raw || raw === "not_configured" || raw.includes("TestKey")) return null;

    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as {
        type?: string;
        email?: string;
        refreshToken?: string;
        accessToken?: string;
        expiresAt?: string;
        scopes?: string[];
        host?: string;
        port?: number;
        user?: string;
        pass?: string;
      };
      if (parsed.type === "oauth2" && parsed.email && (parsed.refreshToken || parsed.accessToken)) {
        return {
          kind: "oauth2",
          user: parsed.email,
          refreshToken: parsed.refreshToken || "",
          accessToken: parsed.accessToken || "",
          expiresAt: parsed.expiresAt,
          scopes: parsed.scopes,
        };
      }
      if (parsed.user && parsed.pass) {
        return {
          kind: "smtp",
          host: parsed.host || "smtp.gmail.com",
          port: Number(parsed.port || 465),
          secure: Number(parsed.port || 465) === 465,
          user: parsed.user,
          pass: parsed.pass,
        };
      }
    }

    if (raw.includes(":")) {
      const [user, ...rest] = raw.split(":");
      const pass = rest.join(":");
      if (user && pass) {
        return {
          kind: "smtp",
          host: "smtp.gmail.com",
          port: 465,
          secure: true,
          user: user.trim(),
          pass: pass.trim(),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function buildSmtpTransporter(authCfg: SmtpMailConfig) {
  return nodemailer.createTransport({
    host: authCfg.host,
    port: authCfg.port,
    secure: authCfg.secure,
    auth: { user: authCfg.user, pass: authCfg.pass },
  });
}

async function buildRawMimeMessage(params: {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  idempotencyKey?: string;
}): Promise<{ rawBase64Url: string; messageId: string }> {
  const streamTransporter = nodemailer.createTransport({
    streamTransport: true,
    newline: "unix",
    buffer: true,
  });
  const info = await streamTransporter.sendMail({
    from: params.from,
    to: params.to,
    subject: params.subject,
    text: params.text,
    attachments: params.attachments,
    headers: params.idempotencyKey
      ? { "X-Cadence-Idempotency-Key": params.idempotencyKey }
      : undefined,
  });
  const mimeBuffer = info.message as Buffer;
  return {
    rawBase64Url: mimeBuffer.toString("base64url"),
    messageId: info.messageId,
  };
}

export async function ensureFreshOAuthAccessToken(params: {
  userId: string;
  authCfg: OAuth2MailConfig;
  repo?: IJobsMailRepo;
  forceRefresh?: boolean;
}): Promise<{
  ok: boolean;
  accessToken?: string;
  expiresAt?: string;
  refreshed?: boolean;
  revoked?: boolean;
  error?: string;
}> {
  const { userId, authCfg, repo, forceRefresh = false } = params;
  const expiresMs = authCfg.expiresAt ? new Date(authCfg.expiresAt).getTime() : 0;
  const needsRefresh =
    forceRefresh ||
    !authCfg.accessToken ||
    !expiresMs ||
    Date.now() >= expiresMs - 90_000;

  if (!needsRefresh) {
    return {
      ok: true,
      accessToken: authCfg.accessToken,
      expiresAt: authCfg.expiresAt,
      refreshed: false,
    };
  }

  if (!authCfg.refreshToken) {
    return {
      ok: false,
      revoked: true,
      error: "Missing Gmail OAuth refresh token; please reconnect Gmail OAuth2.",
    };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) {
    if (authCfg.accessToken && !forceRefresh) {
      return { ok: true, accessToken: authCfg.accessToken, refreshed: false };
    }
    return {
      ok: false,
      error: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing on server for OAuth refresh.",
    };
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: authCfg.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      const isRevoked =
        tokenData.error === "invalid_grant" ||
        tokenRes.status === 400 ||
        tokenRes.status === 401;
      const errMsg =
        tokenData.error_description ||
        tokenData.error ||
        `Google OAuth refresh failed (${tokenRes.status})`;
      if (isRevoked && repo) {
        await repo.markGmailAccountStatus(userId, "revoked", errMsg);
        await repo.updateMailSettings(userId, { enabled: false });
        await repo.insertAuditLog({
          id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          userId,
          action: "gmail.oauth.revoked",
          entityType: "gmail_account",
          entityId: authCfg.user,
          details: { error: errMsg },
        });
      }
      return { ok: false, revoked: isRevoked, error: errMsg };
    }

    const nextExpiresAt = new Date(
      Date.now() + Math.max(60, Number(tokenData.expires_in || 3500)) * 1000
    ).toISOString();
    const nextRefresh = tokenData.refresh_token || authCfg.refreshToken;
    const scopes = authCfg.scopes || ["gmail.send", "userinfo.email"];

    const vaultUpsertRes = await fetch(buildVaultUrl("vault/internal/upsert-oauth"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": JOBS_CONFIG.internalSecret,
      },
      body: JSON.stringify({
        userId,
        id: "cred-gmail",
        provider: "Gmail API (OAuth2)",
        label: authCfg.user,
        secret: JSON.stringify({
          type: "oauth2",
          email: authCfg.user,
          accessToken: tokenData.access_token,
          refreshToken: nextRefresh,
          expiresAt: nextExpiresAt,
          scopes,
        }),
        scopes,
      }),
    });
    if (!vaultUpsertRes.ok) {
      return {
        ok: false,
        error: "Refreshed token could not be persisted in Vault.",
      };
    }

    if (repo) {
      const acct = await repo.upsertGmailAccount({
        id: `gmail-${userId}-${authCfg.user}`,
        userId,
        email: authCfg.user,
        providerMode: "oauth2",
        status: "active",
        lastError: "",
      });
      await repo.upsertOAuthTokenMeta({
        id: `tok-${userId}`,
        gmailAccountId: acct.id,
        userId,
        vaultCredId: "cred-gmail",
        expiresAt: nextExpiresAt,
        scopes,
      });
      await repo.insertAuditLog({
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userId,
        action: "gmail.oauth.refreshed",
        entityType: "gmail_account",
        entityId: authCfg.user,
        details: { expiresAt: nextExpiresAt },
      });
    }

    return {
      ok: true,
      accessToken: tokenData.access_token,
      expiresAt: nextExpiresAt,
      refreshed: true,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to contact Google OAuth endpoint",
    };
  }
}

async function sendViaGmailRestApi(params: {
  userId: string;
  authCfg: OAuth2MailConfig;
  repo?: IJobsMailRepo;
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  idempotencyKey?: string;
}): Promise<{ messageId: string; threadId: string }> {
  const { userId, authCfg, repo, to, subject, text, attachments, idempotencyKey } =
    params;

  let tokenCheck = await ensureFreshOAuthAccessToken({
    userId,
    authCfg,
    repo,
    forceRefresh: false,
  });
  if (!tokenCheck.ok || !tokenCheck.accessToken) {
    throw new Error(tokenCheck.error || "Gmail OAuth access token unavailable");
  }

  const { rawBase64Url, messageId: fallbackMsgId } = await buildRawMimeMessage({
    from: authCfg.user,
    to,
    subject,
    text,
    attachments,
    idempotencyKey,
  });

  const postMessage = async (accessToken: string) =>
    fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ raw: rawBase64Url }),
    });

  let gmailRes = await postMessage(tokenCheck.accessToken);
  if (gmailRes.status === 401) {
    tokenCheck = await ensureFreshOAuthAccessToken({
      userId,
      authCfg,
      repo,
      forceRefresh: true,
    });
    if (!tokenCheck.ok || !tokenCheck.accessToken) {
      throw new Error(tokenCheck.error || "Gmail OAuth token expired or revoked");
    }
    gmailRes = await postMessage(tokenCheck.accessToken);
  }

  if (!gmailRes.ok) {
    const errText = await gmailRes.text().catch(() => "");
    if ((gmailRes.status === 401 || gmailRes.status === 403) && repo) {
      await repo.markGmailAccountStatus(
        userId,
        "revoked",
        `Gmail API ${gmailRes.status}: reconnect Gmail OAuth2`
      );
      await repo.updateMailSettings(userId, { enabled: false });
    }
    throw new Error(
      `Gmail API error (${gmailRes.status}): ${errText.slice(0, 180) || "Send failed"}`
    );
  }

  const sentJson = (await gmailRes.json().catch(() => ({}))) as {
    id?: string;
    threadId?: string;
  };
  return {
    messageId: sentJson.id || fallbackMsgId,
    threadId: sentJson.threadId || "",
  };
}

export async function inspectMailAuth(
  userId: string,
  repo?: IJobsMailRepo
): Promise<{
  connected: boolean;
  status: "active" | "revoked" | "disconnected" | "error" | "none";
  mode: "oauth2" | "smtp" | "none";
  email: string;
  tokenExpiresAt: string | null;
  lastCheckedAt: string | null;
  lastError: string;
}> {
  const [cfg, acct, tokenMeta] = await Promise.all([
    fetchMailAuth(userId),
    repo ? repo.getGmailAccount(userId) : Promise.resolve(null),
    repo ? repo.getOAuthTokenMeta(userId) : Promise.resolve(null),
  ]);

  if (!cfg) {
    return {
      connected: false,
      status: acct?.status === "revoked" || acct?.status === "error" ? acct.status : "none",
      mode: "none",
      email: acct?.email || "",
      tokenExpiresAt: tokenMeta?.expiresAt || null,
      lastCheckedAt: acct?.lastCheckedAt || null,
      lastError: acct?.lastError || "",
    };
  }

  return {
    connected: acct?.status !== "revoked" && acct?.status !== "disconnected",
    status: acct?.status || "active",
    mode: cfg.kind,
    email: cfg.user,
    tokenExpiresAt: cfg.kind === "oauth2" ? cfg.expiresAt || tokenMeta?.expiresAt || null : null,
    lastCheckedAt: acct?.lastCheckedAt || null,
    lastError: acct?.lastError || "",
  };
}

export async function verifyGmailSmtpCredentials(params: {
  email: string;
  appPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const transporter = buildSmtpTransporter({
      kind: "smtp",
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user: params.email,
      pass: params.appPassword,
    });
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gmail SMTP verification failed";
    return {
      ok: false,
      error: msg.includes("Username and Password not accepted")
        ? "Gmail rejected the email or 16-digit App Password. Make sure 2-Step Verification is ON and use a Google App Password."
        : msg,
    };
  }
}

export async function sendTestMailForUser(params: {
  userId: string;
  toEmail?: string;
  repo?: IJobsMailRepo;
}): Promise<{
  ok: boolean;
  deliveryMode?: "smtp-live" | "gmail-oauth2";
  to?: string;
  messageId?: string;
  threadId?: string;
  error?: string;
}> {
  const authCfg = await fetchMailAuth(params.userId);
  if (!authCfg) {
    return {
      ok: false,
      error: "Gmail is not connected yet. Connect via Google OAuth2 (recommended) or optional SMTP first.",
    };
  }
  const target = (params.toEmail || authCfg.user).trim();
  const subject = "[Cadence] Gmail Connection Verified";
  const text = `Hi,\n\nYour Gmail sender (${authCfg.user}) is verified via ${authCfg.kind === "oauth2" ? "Google Gmail REST API (OAuth 2.0)" : "Optional SMTP Adapter"}.\n\nApproved & scheduled multi-role applications will dispatch cleanly from this account.`;

  try {
    if (authCfg.kind === "oauth2") {
      const sent = await sendViaGmailRestApi({
        userId: params.userId,
        authCfg,
        repo: params.repo,
        to: target,
        subject,
        text,
      });
      return {
        ok: true,
        deliveryMode: "gmail-oauth2",
        to: target,
        messageId: sent.messageId,
        threadId: sent.threadId,
      };
    }

    const transporter = buildSmtpTransporter(authCfg);
    const info = await transporter.sendMail({
      from: authCfg.user,
      to: target,
      subject,
      text,
    });
    return {
      ok: true,
      deliveryMode: "smtp-live",
      to: target,
      messageId: info.messageId,
    };
  } catch (err) {
    return {
      ok: false,
      to: target,
      error: err instanceof Error ? err.message : "Failed to send verification email",
    };
  }
}

export async function dispatchOpportunityMail(params: {
  userId: string;
  opportunity: OpportunityRecord;
  roleProfile: RoleWithBuffer | undefined;
  outboxDir: string;
  repo?: IJobsMailRepo;
  idempotencyKey?: string;
}): Promise<{
  deliveryMode: "smtp-live" | "gmail-oauth2" | "outbox-mime";
  attachedFile: string;
  attachmentBytes: number;
  messageId: string;
  threadId?: string;
}> {
  const { userId, opportunity, roleProfile, outboxDir, repo, idempotencyKey } =
    params;
  let pdfBuffer = roleProfile?.pdfBuffer;
  let attachedFilename = opportunity.attachedResumeName;
  if (repo && roleProfile) {
    const mappedAsset = await repo.getResumeBufferForRole(userId, roleProfile.id);
    if (mappedAsset?.buffer) {
      pdfBuffer = mappedAsset.buffer;
      attachedFilename = mappedAsset.fileName || opportunity.attachedResumeName;
    }
  }
  if (!pdfBuffer && roleProfile?.resumePath && fs.existsSync(roleProfile.resumePath)) {
    pdfBuffer = fs.readFileSync(roleProfile.resumePath);
  }
  const pdfBytes = pdfBuffer ? pdfBuffer.length : 0;
  if (
    !pdfBuffer ||
    pdfBytes < 100 ||
    !pdfBuffer.subarray(0, 5).toString("latin1").startsWith("%PDF-")
  ) {
    throw new Error(
      `Cannot dispatch application to ${opportunity.company}: attached PDF resume (${attachedFilename || "missing"}) is unavailable or corrupted (${pdfBytes} bytes).`
    );
  }

  const attachments = [
    {
      filename: attachedFilename,
      content: pdfBuffer,
      contentType: "application/pdf",
    },
  ];

  const authCfg = await fetchMailAuth(userId);
  if (authCfg?.kind === "oauth2") {
    const sent = await sendViaGmailRestApi({
      userId,
      authCfg,
      repo,
      to: opportunity.recipientEmail,
      subject: opportunity.emailDraft.subject,
      text: opportunity.emailDraft.body,
      attachments,
      idempotencyKey,
    });
    return {
      deliveryMode: "gmail-oauth2",
      attachedFile: opportunity.attachedResumeName,
      attachmentBytes: pdfBytes,
      messageId: sent.messageId,
      threadId: sent.threadId,
    };
  }

  if (authCfg?.kind === "smtp") {
    const transporter = buildSmtpTransporter(authCfg);
    const info = await transporter.sendMail({
      from: authCfg.user,
      to: opportunity.recipientEmail,
      subject: opportunity.emailDraft.subject,
      text: opportunity.emailDraft.body,
      attachments,
    });
    return {
      deliveryMode: "smtp-live",
      attachedFile: opportunity.attachedResumeName,
      attachmentBytes: pdfBytes,
      messageId: info.messageId,
    };
  }

  if (!JOBS_CONFIG.allowOutboxSimulation) {
    throw new Error(
      "Gmail OAuth2/SMTP is not connected in Vault — cannot dispatch real email (outbox simulation disabled in production)."
    );
  }

  const streamTransporter = nodemailer.createTransport({
    streamTransport: true,
    newline: "unix",
    buffer: true,
  });
  const info = await streamTransporter.sendMail({
    from: "noreply@cadence.dev",
    to: opportunity.recipientEmail,
    subject: opportunity.emailDraft.subject,
    text: opportunity.emailDraft.body,
    attachments,
  });

  const mimeBuffer = info.message as Buffer;
  const outFile = path.join(outboxDir, `${opportunity.id}.json`);
  fs.writeFileSync(
    outFile,
    JSON.stringify(
      {
        dispatchedAt: new Date().toISOString(),
        to: opportunity.recipientEmail,
        subject: opportunity.emailDraft.subject,
        attachedResumeName: opportunity.attachedResumeName,
        attachmentBytes: pdfBytes,
        messageId: info.messageId,
        mimePreview: mimeBuffer.toString("utf8").slice(0, 1200),
      },
      null,
      2
    ),
    "utf8"
  );

  return {
    deliveryMode: "outbox-mime",
    attachedFile: opportunity.attachedResumeName,
    attachmentBytes: pdfBytes,
    messageId: info.messageId,
  };
}
