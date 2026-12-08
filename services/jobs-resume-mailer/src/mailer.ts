import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { JOBS_CONFIG } from "./config.js";
import type { OpportunityRecord, RoleResumeRecord } from "./store.js";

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
    subject: `Application: ${params.roleName} — Om Maurya`,
    body: `Hi ${params.company} Team,\n\nI found your opening for ${params.roleName} (${params.jdSummary.slice(0, 100)}) and attached my dedicated resume (${params.resumeFileName}).\n\nBest regards,\nOm Maurya`,
  };
}

async function fetchSmtpConfig(userId: string): Promise<{
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
} | null> {
  try {
    const vaultBase = JOBS_CONFIG.authVaultUrl.endsWith("/")
      ? JOBS_CONFIG.authVaultUrl
      : `${JOBS_CONFIG.authVaultUrl}/`;
    const res = await fetch(
      new URL("vault/internal/decrypt", vaultBase).toString(),
      {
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
        host?: string;
        port?: number;
        user?: string;
        pass?: string;
      };
      if (parsed.user && parsed.pass) {
        return {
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
  roleProfile: RoleResumeRecord | undefined;
  outboxDir: string;
}): Promise<{
  deliveryMode: "smtp-live" | "outbox-mime";
  attachedFile: string;
  attachmentBytes: number;
  messageId: string;
}> {
  const { userId, opportunity, roleProfile, outboxDir } = params;
  const pdfPath = roleProfile?.resumePath;
  const pdfExists = Boolean(pdfPath && fs.existsSync(pdfPath));
  const pdfBytes = pdfExists && pdfPath ? fs.statSync(pdfPath).size : 0;

  const attachments =
    pdfExists && pdfPath
      ? [
          {
            filename: opportunity.attachedResumeName,
            path: pdfPath,
            contentType: "application/pdf",
          },
        ]
      : [];

  const smtp = await fetchSmtpConfig(userId);
  if (smtp) {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    const info = await transporter.sendMail({
      from: smtp.user,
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

  // Build authentic RFC-2822 MIME message locally into outbox archive
  const streamTransporter = nodemailer.createTransport({
    streamTransport: true,
    newline: "unix",
    buffer: true,
  });
  const info = await streamTransporter.sendMail({
    from: "om.maurya@cadence.dev",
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
