import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { JOBS_CONFIG } from "./config.js";
import type { RoleWithBuffer } from "./pg-store.js";
import type { OpportunityRecord } from "./store.js";

export async function generateEmailWithSlm(params: {
  roleName: string;
  company: string;
  jdSummary: string;
  resumeFileName: string;
}): Promise<{ subject: string; body: string }> {
  try {
    const slmBase = JOBS_CONFIG.slmRouterUrl.endsWith("/")
      ? JOBS_CONFIG.slmRouterUrl
      : `${JOBS_CONFIG.slmRouterUrl}/`;
    const res = await fetch(new URL("generate-email", slmBase).toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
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
  return {
    subject: `Application: ${params.roleName}`,
    body: `Hi ${params.company} Team,\n\nI found your opening for ${params.roleName} (${params.jdSummary.slice(0, 100)}) and attached my dedicated resume (${params.resumeFileName}).\n\nBest regards`,
  };
}

type MailTransportConfig =
  | {
      kind: "smtp";
      host: string;
      port: number;
      secure: boolean;
      user: string;
      pass: string;
    }
  | {
      kind: "oauth2";
      user: string;
      refreshToken: string;
      accessToken?: string;
    };

async function fetchMailAuth(userId: string): Promise<MailTransportConfig | null> {
  try {
    const vaultBase = JOBS_CONFIG.authVaultUrl.endsWith("/")
      ? JOBS_CONFIG.authVaultUrl
      : `${JOBS_CONFIG.authVaultUrl}/`;
    const res = await fetch(new URL("vault/internal/decrypt", vaultBase).toString(), {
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
        host?: string;
        port?: number;
        user?: string;
        pass?: string;
      };
      if (parsed.type === "oauth2" && parsed.email && parsed.refreshToken) {
        return {
          kind: "oauth2",
          user: parsed.email,
          refreshToken: parsed.refreshToken,
          accessToken: parsed.accessToken,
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

export async function dispatchOpportunityMail(params: {
  userId: string;
  opportunity: OpportunityRecord;
  roleProfile: RoleWithBuffer | undefined;
  outboxDir: string;
}): Promise<{
  deliveryMode: "smtp-live" | "gmail-oauth2" | "outbox-mime";
  attachedFile: string;
  attachmentBytes: number;
  messageId: string;
}> {
  const { userId, opportunity, roleProfile, outboxDir } = params;
  let pdfBuffer = roleProfile?.pdfBuffer;
  if (!pdfBuffer && roleProfile?.resumePath && fs.existsSync(roleProfile.resumePath)) {
    pdfBuffer = fs.readFileSync(roleProfile.resumePath);
  }
  const pdfBytes = pdfBuffer ? pdfBuffer.length : 0;

  const attachments = pdfBuffer
    ? [
        {
          filename: opportunity.attachedResumeName,
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ]
    : [];

  const authCfg = await fetchMailAuth(userId);
  if (authCfg?.kind === "oauth2") {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        type: "OAuth2",
        user: authCfg.user,
        clientId: process.env.GOOGLE_CLIENT_ID || "",
        clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
        refreshToken: authCfg.refreshToken,
        accessToken: authCfg.accessToken,
      },
    });
    const info = await transporter.sendMail({
      from: authCfg.user,
      to: opportunity.recipientEmail,
      subject: opportunity.emailDraft.subject,
      text: opportunity.emailDraft.body,
      attachments,
    });
    return {
      deliveryMode: "gmail-oauth2",
      attachedFile: opportunity.attachedResumeName,
      attachmentBytes: pdfBytes,
      messageId: info.messageId,
    };
  }

  if (authCfg?.kind === "smtp") {
    const transporter = nodemailer.createTransport({
      host: authCfg.host,
      port: authCfg.port,
      secure: authCfg.secure,
      auth: { user: authCfg.user, pass: authCfg.pass },
    });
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
