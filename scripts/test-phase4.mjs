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

  // 6. Phase M1: Gmail Status, Validation, Persistent Mail Settings & Mail Runs History
  const gStatusRes = await fetch(`${gwBase}/api/v1/mail/gmail/status`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(gStatusRes.status, 200);
  const gStatus = await gStatusRes.json();
  assert.equal(gStatus.connected, false);
  assert.equal(gStatus.mode, "none");

  const badSmtpRes = await fetch(`${gwBase}/api/v1/mail/gmail/connect-smtp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ email: "not-an-email", appPassword: "short" }),
  });
  assert.equal(badSmtpRes.status, 400);

  const testSendUnconnected = await fetch(`${gwBase}/api/v1/mail/gmail/test-send`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(testSendUnconnected.status, 400);

  const patchSettingsRes = await fetch(`${gwBase}/api/v1/mail/mail/settings`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      enabled: true,
      scheduleMode: "per-role",
      globalScheduleTimes: ["10:00", "16:30"],
      dailyCap: 25,
    }),
  });
  assert.equal(patchSettingsRes.status, 200);

  const getSettingsRes = await fetch(`${gwBase}/api/v1/mail/mail/settings`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(getSettingsRes.status, 200);
  const { settings } = await getSettingsRes.json();
  assert.equal(settings.enabled, true);
  assert.equal(settings.scheduleMode, "per-role");
  assert.equal(settings.dailyCap, 25);
  assert.deepEqual(settings.globalScheduleTimes, ["10:00", "16:30"]);

  const runsRes = await fetch(`${gwBase}/api/v1/mail/mail/runs`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(runsRes.status, 200);
  const { runs } = await runsRes.json();
  assert.ok(runs.some((r) => r.triggerSource === "manual-send" && r.status === "sent"));
  assert.ok(runs.some((r) => r.triggerSource === "manual-batch" && r.status === "sent"));
  assert.ok(runs.some((r) => r.triggerSource === "test-self" && r.status === "error"));

  // 7. Phase P1: Full OAuth2 Authorization Code Flow, Gmail REST API, Token Refresh, Revocation & Disconnect
  const prevGoogleId = process.env.GOOGLE_CLIENT_ID;
  const prevGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
  const origFetch = globalThis.fetch;
  let simulateRevoked = false;
  let refreshCallCount = 0;
  let gmailSendRawSeen = "";

  globalThis.fetch = async (input, init) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith("https://oauth2.googleapis.com/token")) {
      const bodyStr = String(init?.body || "");
      if (bodyStr.includes("grant_type=refresh_token")) {
        refreshCallCount += 1;
        if (simulateRevoked) {
          return new Response(
            JSON.stringify({ error: "invalid_grant", error_description: "Token has been revoked." }),
            { status: 400, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ access_token: "ya29.refreshed_token", expires_in: 3600 }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          access_token: "ya29.initial_token",
          refresh_token: "1//offline_refresh_token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (urlStr.startsWith("https://www.googleapis.com/oauth2/v2/userinfo")) {
      return new Response(
        JSON.stringify({ email: "oauth-test@gmail.com" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (urlStr.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) {
      const parsed = JSON.parse(String(init?.body || "{}"));
      gmailSendRawSeen = Buffer.from(parsed.raw || "", "base64url").toString("utf8");
      return new Response(
        JSON.stringify({ id: "gmail-msg-901", threadId: "gmail-thread-77" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return origFetch(input, init);
  };

  try {
    const evilRedirectRes = await fetch(
      `${gwBase}/api/v1/mail/oauth/url?redirectUri=${encodeURIComponent("https://evil.example.com/api/v1/mail/oauth/callback")}`,
      { headers: { authorization: `Bearer ${accessToken}` } }
    );
    assert.equal(evilRedirectRes.status, 400);

    const cancelCbRes = await fetch(
      `${gwBase}/api/v1/mail/oauth/callback?error=${encodeURIComponent("access_denied';alert(1);//")}`
    );
    assert.equal(cancelCbRes.status, 200);
    const cancelHtml = await cancelCbRes.text();
    assert.ok(!cancelHtml.includes(",'*')"));
    assert.ok(cancelHtml.includes("window.location.origin"));

    const oauthUrlRes = await fetch(
      `${gwBase}/api/v1/mail/oauth/url?redirectUri=${encodeURIComponent(`${gwBase}/api/v1/mail/oauth/callback`)}`,
      { headers: { authorization: `Bearer ${accessToken}` } }
    );
    assert.equal(oauthUrlRes.status, 200);
    const { url: googleAuthUrl, state } = await oauthUrlRes.json();
    assert.ok(googleAuthUrl.includes("accounts.google.com/o/oauth2/v2/auth"));
    assert.ok(googleAuthUrl.includes("gmail.send"));

    const cbRes = await fetch(
      `${gwBase}/api/v1/mail/oauth/callback?code=sample_code&state=${encodeURIComponent(state)}`
    );
    assert.equal(cbRes.status, 200);
    const cbHtml = await cbRes.text();
    assert.ok(cbHtml.includes("oauth-test@gmail.com"));

    const connectedStatusRes = await fetch(`${gwBase}/api/v1/mail/gmail/status`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(connectedStatusRes.status, 200);
    const connectedStatus = await connectedStatusRes.json();
    assert.equal(connectedStatus.connected, true);
    assert.equal(connectedStatus.status, "active");
    assert.equal(connectedStatus.mode, "oauth2");
    assert.equal(connectedStatus.email, "oauth-test@gmail.com");
    assert.ok(connectedStatus.tokenExpiresAt);

    const testOAuthSend = await fetch(`${gwBase}/api/v1/mail/gmail/test-send`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(testOAuthSend.status, 200);
    const testOAuthJson = await testOAuthSend.json();
    assert.equal(testOAuthJson.deliveryMode, "gmail-oauth2");
    assert.equal(testOAuthJson.messageId, "gmail-msg-901");
    assert.equal(testOAuthJson.threadId, "gmail-thread-77");
    assert.ok(gmailSendRawSeen.includes("oauth-test@gmail.com"));

    const refreshRes = await fetch(`${gwBase}/api/v1/mail/gmail/refresh`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(refreshRes.status, 200);
    const refreshJson = await refreshRes.json();
    assert.equal(refreshJson.refreshed, true);
    assert.ok(refreshCallCount >= 1);

    // Revocation should mark account revoked and pause mail automation
    simulateRevoked = true;
    const revokedRefreshRes = await fetch(`${gwBase}/api/v1/mail/gmail/refresh`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(revokedRefreshRes.status, 401);

    const afterRevokeStatus = await (
      await fetch(`${gwBase}/api/v1/mail/gmail/status`, {
        headers: { authorization: `Bearer ${accessToken}` },
      })
    ).json();
    assert.equal(afterRevokeStatus.connected, false);
    assert.equal(afterRevokeStatus.status, "revoked");

    const pausedSettings = await (
      await fetch(`${gwBase}/api/v1/mail/mail/settings`, {
        headers: { authorization: `Bearer ${accessToken}` },
      })
    ).json();
    assert.equal(pausedSettings.settings.enabled, false);

    // Disconnect clears vault credential cleanly
    const discRes = await fetch(`${gwBase}/api/v1/mail/gmail/disconnect`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(discRes.status, 200);
    const discJson = await discRes.json();
    assert.equal(discJson.connected, false);
  } finally {
    globalThis.fetch = origFetch;
    process.env.GOOGLE_CLIENT_ID = prevGoogleId;
    process.env.GOOGLE_CLIENT_SECRET = prevGoogleSecret;
  }

  // 8. Health check sees jobs-resume-mailer healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  const mailSvc = healthData.services.find((s) => s.id === "svc-mail");
  assert.equal(mailSvc.status, "healthy");
});
