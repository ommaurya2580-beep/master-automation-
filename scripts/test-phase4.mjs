import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildSlmRouterApp } from "../services/ai-slm-router/dist/app.js";
import { buildJobsMailerApp } from "../services/jobs-resume-mailer/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { JOBS_CONFIG } from "../services/jobs-resume-mailer/dist/config.js";
import { GATEWAY_CONFIG } from "../gateway/dist/config.js";

test("Phase 4: Multi-Role PDF Vault + Crawler + Nodemailer Attachment via Gateway", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p4-"));
  const authFile = path.join(tempDir, "vault.json");
  const jobsDataDir = path.join(tempDir, "jobs-data");

  const authApp = buildAuthVaultApp(authFile);
  const slmApp = buildSlmRouterApp();
  await authApp.listen({ port: 0, host: "127.0.0.1" });
  await slmApp.listen({ port: 0, host: "127.0.0.1" });

  const authPort = authApp.server.address().port;
  const slmPort = slmApp.server.address().port;

  JOBS_CONFIG.authVaultUrl = `http://127.0.0.1:${authPort}`;
  JOBS_CONFIG.slmRouterUrl = `http://127.0.0.1:${slmPort}`;

  const jobsApp = buildJobsMailerApp(jobsDataDir);
  await jobsApp.listen({ port: 0, host: "127.0.0.1" });
  const jobsPort = jobsApp.server.address().port;

  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authPort}`;
  GATEWAY_CONFIG.services.jobsMail = `http://127.0.0.1:${jobsPort}`;
  GATEWAY_CONFIG.services.slm = `http://127.0.0.1:${slmPort}`;

  const gwApp = buildGatewayApp();
  await gwApp.listen({ port: 0, host: "127.0.0.1" });
  const gwBase = `http://127.0.0.1:${gwApp.server.address().port}`;

  t.after(async () => {
    await gwApp.close();
    await jobsApp.close();
    await slmApp.close();
    await authApp.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Authenticate
  const loginRes = await fetch(`${gwBase}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "om.maurya@cadence.dev",
      password: "cadence123",
    }),
  });
  assert.equal(loginRes.status, 200);
  const { accessToken } = await loginRes.json();

  // 2. Upload a new Target Role + Real PDF bytes
  const samplePdfBytes = Buffer.from("%PDF-1.4\n%DevOps Resume Test\n%%EOF");
  const createRoleRes = await fetch(`${gwBase}/api/v1/jobs/roles`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      roleName: "DevOps & Cloud Intern",
      keywords: ["Docker", "Kubernetes", "CI/CD", "Linux"],
      resumeFileName: "Om_Maurya_DevOps_Resume.pdf",
      pdfBase64: `data:application/pdf;base64,${samplePdfBytes.toString("base64")}`,
    }),
  });
  assert.equal(createRoleRes.status, 201);
  const { role: createdRole } = await createRoleRes.json();
  assert.equal(createdRole.resumeFileName, "Om_Maurya_DevOps_Resume.pdf");

  // Confirm PDF file was persisted on disk
  const resumeFiles = fs.readdirSync(path.join(jobsDataDir, "resumes"));
  assert.ok(resumeFiles.some((f) => f.includes(createdRole.id)));

  // 3. Crawl & Discover Internships via Gateway
  const discoverRes = await fetch(`${gwBase}/api/v1/jobs/discover`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(discoverRes.status, 200);
  const discoverData = await discoverRes.json();
  assert.ok(discoverData.discoveredCount >= 1);
  const firstOpp = discoverData.opportunities[0];
  assert.ok(firstOpp.attachedResumeName.endsWith(".pdf"));
  assert.ok(firstOpp.emailDraft.subject.length > 5);

  // 4. Send single tailored email + verify attached PDF bytes in MIME outbox
  const sendRes = await fetch(`${gwBase}/api/v1/mail/send/${firstOpp.id}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(sendRes.status, 200);
  const sendData = await sendRes.json();
  assert.equal(sendData.opportunity.mailStatus, "sent");
  assert.ok(sendData.delivery.attachmentBytes > 0);
  assert.equal(sendData.delivery.attachedFile, firstOpp.attachedResumeName);

  const outboxFile = path.join(jobsDataDir, "outbox", `${firstOpp.id}.json`);
  assert.ok(fs.existsSync(outboxFile));
  const outboxJson = JSON.parse(fs.readFileSync(outboxFile, "utf8"));
  assert.ok(outboxJson.mimePreview.includes("application/pdf"));

  // 5. Batch send remaining queued mails
  const batchRes = await fetch(`${gwBase}/api/v1/mail/send-batch`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ dailyCap: 15 }),
  });
  assert.equal(batchRes.status, 200);
  const batchData = await batchRes.json();
  assert.ok(batchData.dispatchedCount >= 1);

  // 6. Health check sees jobs-resume-mailer healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  const mailSvc = healthData.services.find((s) => s.id === "svc-mail");
  assert.equal(mailSvc.status, "healthy");
});
