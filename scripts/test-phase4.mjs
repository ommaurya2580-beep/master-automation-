import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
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

  // 3. Crawl & Discover Internships via Gateway (using permitted Remotive mock; zero fabricated fallback)
  const step3OrigFetch = globalThis.fetch;
  const step3OrigLookup = dns.promises.lookup;
  dns.promises.lookup = async (hostname, opts) => {
    if (hostname === "remotive.com") {
      return Array.isArray(opts) || (opts && opts.all)
        ? [{ address: "104.26.10.22", family: 4 }]
        : { address: "104.26.10.22", family: 4 };
    }
    return step3OrigLookup(hostname, opts);
  };
  globalThis.fetch = async (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.startsWith("https://remotive.com/api/remote-jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 7001,
              title: "DevOps & Cloud Intern",
              company_name: "SkyForge Systems",
              candidate_required_location: "Remote",
              url: "https://skyforge.example.dev/careers/devops-intern?utm_source=remotive",
              tags: ["Docker", "Kubernetes", "CI/CD", "Linux"],
              description: "<p>Hiring DevOps Intern with Docker, Kubernetes, Linux and CI/CD.</p>",
              job_type: "internship",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (
      u.startsWith("https://www.arbeitnow.com/") ||
      u.startsWith("https://remoteok.com/") ||
      u.startsWith("https://boards-api.greenhouse.io/") ||
      u.startsWith("https://api.lever.co/") ||
      u.startsWith("https://api.ashbyhq.com/")
    ) {
      return new Response("{}", { status: 404 });
    }
    return step3OrigFetch(input, init);
  };
  let discoverData;
  try {
    const discoverRes = await step3OrigFetch(`${gwBase}/api/v1/jobs/discover`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(discoverRes.status, 200);
    discoverData = await discoverRes.json();
  } finally {
    globalThis.fetch = step3OrigFetch;
    dns.promises.lookup = step3OrigLookup;
  }
  assert.ok(discoverData.discoveredCount >= 1);
  // Zero guessed emails: SkyForge had no email in JD so recipientEmail MUST remain empty!
  const skyforgeOpp = discoverData.opportunities.find((o) => o.company === "SkyForge Systems");
  assert.ok(skyforgeOpp);
  assert.equal(skyforgeOpp.recipientEmail, "");
  assert.equal(skyforgeOpp.verificationStatus, "no_public_contact");

  // Pick a seeded deliverable opportunity (job-101) for end-to-end MIME dispatch test
  const firstOpp =
    discoverData.opportunities.find((o) => o.id === "job-101") ||
    discoverData.opportunities.find((o) => Boolean(o.recipientEmail));
  assert.ok(firstOpp);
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

  // 8. Phase P2: Normalized Multiple Resumes + PDF Validation/Extraction + Role Mapping + User Isolation
  const badMagicRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "not-a-pdf.pdf",
      pdfBase64: Buffer.from("<html><script>alert(1)</script></html>").toString("base64"),
    }),
  });
  assert.equal(badMagicRes.status, 400);

  // Oversized PDF (> 10 MB) must be rejected (400), while normal PDFs with /EmbeddedFile or /OpenAction pass cleanly
  const oversizedPdfRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "oversized.pdf",
      pdfBase64: Buffer.concat([
        Buffer.from("%PDF-1.4\n"),
        Buffer.alloc(10 * 1024 * 1024 + 64, 0x20),
      ]).toString("base64"),
    }),
  });
  assert.equal(oversizedPdfRes.status, 400);

  const embeddedTokenPdfRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "canva-embedded.pdf",
      pdfBase64: Buffer.from(
        "%PDF-1.4\n1 0 obj << /Type /Catalog /EmbeddedFile 2 0 R /OpenAction << /S /Launch >> >> endobj\n%%EOF"
      ).toString("base64"),
    }),
  });
  assert.equal(embeddedTokenPdfRes.status, 201);
  const embeddedUploaded = await embeddedTokenPdfRes.json();
  await fetch(`${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(embeddedUploaded.resume.id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
  });

  // Harmless Canva/Overleaf viewer /OpenAction [3 0 R /Fit] + /URI hyperlink MUST pass
  const benignOpenActionPdf = Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R /OpenAction [3 0 R /Fit] >> endobj\n` +
      `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /Annots [4 0 R] >> endobj\n` +
      `4 0 obj << /Type /Annot /Subtype /Link /A << /S /URI /URI (https://github.com/om-uri-fit) >> >> endobj\n%%EOF`,
    "utf8"
  );
  const benignRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "Canva_Fit_Resume.pdf",
      pdfBase64: benignOpenActionPdf.toString("base64"),
    }),
  });
  assert.equal(benignRes.status, 201);
  const benignUploaded = await benignRes.json();
  assert.equal(benignUploaded.parsedProfile.githubUrl, "https://github.com/om-uri-fit");
  assert.equal(benignUploaded.meta.pdfType, "scanned");
  assert.equal(benignUploaded.meta.embeddedLinksCount, 1);
  await fetch(`${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(benignUploaded.resume.id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
  });

  const sampleText =
    "Om Maurya\\nom.dev@example.com | +91 9876543210\\n" +
    "Skills: React, Node.js, PostgreSQL, Docker, TypeScript\\n" +
    "Education: B.Tech Computer Science 2026\\n" +
    "https://github.com/ommaurya-dev https://linkedin.com/in/ommaurya";
  const pdfStream = `BT /F1 12 Tf 50 750 Td (${sampleText}) Tj ET`;
  const validPdf = Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
      `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n` +
      `4 0 obj << /Length ${pdfStream.length} >> stream\n${pdfStream}\nendstream endobj\n%%EOF`,
    "utf8"
  );

  const uploadRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "Backend_CV_Master.pdf",
      pdfBase64: validPdf.toString("base64"),
    }),
  });
  assert.equal(uploadRes.status, 201);
  const uploaded = await uploadRes.json();
  assert.equal(uploaded.resume.version, 1);
  assert.equal(uploaded.parsedProfile.verifiedByUser, false);
  assert.ok(uploaded.parsedProfile.confidenceScore > 0);
  assert.ok(uploaded.parsedProfile.skills.includes("React"));
  assert.ok(uploaded.parsedProfile.githubUrl.includes("github.com/ommaurya-dev"));

  const resumeId = uploaded.resume.id;

  // Version increment on re-upload
  const reuploadRes = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      resumeId,
      fileName: "Backend_CV_Master_v2.pdf",
      pdfBase64: validPdf.toString("base64"),
    }),
  });
  assert.equal(reuploadRes.status, 201);
  const reuploaded = await reuploadRes.json();
  assert.equal(reuploaded.resume.id, resumeId);
  assert.equal(reuploaded.resume.version, 2);

  // User verifies & corrects parsed profile
  const verifyProfRes = await fetch(
    `${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}/verify-profile`,
    {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        candidateName: "Om Maurya Verified",
        skills: ["Node.js", "PostgreSQL", "Fastify", "Docker"],
        verifiedByUser: true,
      }),
    }
  );
  assert.equal(verifyProfRes.status, 200);
  const verifiedProfJson = await verifyProfRes.json();
  assert.equal(verifiedProfJson.parsedProfile.verifiedByUser, true);
  assert.equal(verifiedProfJson.parsedProfile.candidateName, "Om Maurya Verified");

  // Binary PDF download through gateway preserves %PDF- header
  const dlRes = await fetch(
    `${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}/download`,
    { headers: { authorization: `Bearer ${accessToken}` } }
  );
  assert.equal(dlRes.status, 200);
  assert.ok((dlRes.headers.get("content-type") || "").includes("application/pdf"));
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  assert.ok(dlBuf.subarray(0, 5).toString("utf8") === "%PDF-");

  // Create mapped role with extended preferences & strict resume mapping
  const mappedRoleCreateRes = await fetch(`${gwBase}/api/v1/jobs/roles`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      roleName: "Backend Fastify Engineer",
      requiredSkills: ["Node.js", "PostgreSQL", "Fastify"],
      opportunityType: "fulltime",
      preferredExperience: "1-2 yrs",
      locationPref: "Bengaluru / Remote",
      workMode: "remote",
      dailyQuota: 7,
      scheduleTimes: ["10:00"],
      resumeId,
    }),
  });
  assert.equal(mappedRoleCreateRes.status, 201);
  const mappedRoleJson = await mappedRoleCreateRes.json();
  assert.equal(mappedRoleJson.role.mappedResumeId, resumeId);
  assert.equal(mappedRoleJson.role.opportunityType, "fulltime");
  assert.equal(mappedRoleJson.role.workMode, "remote");
  assert.equal(mappedRoleJson.role.dailyQuota, 7);

  // Edit role preferences & verify persistence
  const patchRoleRes = await fetch(
    `${gwBase}/api/v1/jobs/roles/${encodeURIComponent(mappedRoleJson.role.id)}`,
    {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        workMode: "hybrid",
        dailyQuota: 9,
        preferredExperience: "0-2 yrs",
      }),
    }
  );
  assert.equal(patchRoleRes.status, 200);
  const patchedRoleJson = await patchRoleRes.json();
  assert.equal(patchedRoleJson.role.workMode, "hybrid");
  assert.equal(patchedRoleJson.role.dailyQuota, 9);

  // Remapping to a verified public-contact opportunity works on deliverable items
  const oppsList = await (
    await fetch(`${gwBase}/api/v1/jobs/opportunities`, {
      headers: { authorization: `Bearer ${accessToken}` },
    })
  ).json();
  const targetOpp = oppsList.opportunities.find(
    (o) => o.mailStatus !== "sent" && Boolean(o.recipientEmail)
  );
  if (targetOpp) {
    const remapOppRes = await fetch(
      `${gwBase}/api/v1/jobs/opportunities/${encodeURIComponent(targetOpp.id)}`,
      {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ matchedRoleId: mappedRoleJson.role.id }),
      }
    );
    assert.equal(remapOppRes.status, 200);

    const mappedSendRes = await fetch(
      `${gwBase}/api/v1/mail/send/${encodeURIComponent(targetOpp.id)}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
      }
    );
    assert.equal(mappedSendRes.status, 200);
    const mappedSendJson = await mappedSendRes.json();
    assert.equal(mappedSendJson.delivery.attachedFile, "Backend_CV_Master_v2.pdf");
    assert.equal(mappedSendJson.delivery.attachmentBytes, validPdf.length);
  }

  // Mapped resume cannot be deleted (ON DELETE RESTRICT -> 409)
  const conflictDelRes = await fetch(
    `${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${accessToken}` },
    }
  );
  assert.equal(conflictDelRes.status, 409);

  // User data isolation: User B cannot access/download/verify/delete User A's resume
  const regB = await fetch(`${gwBase}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "userb-isolation@cadence.dev",
      password: "Password123!",
      name: "User B",
    }),
  });
  assert.equal(regB.status, 201);
  const { accessToken: tokenB } = await regB.json();

  const bList = await (
    await fetch(`${gwBase}/api/v1/jobs/resumes`, {
      headers: { authorization: `Bearer ${tokenB}` },
    })
  ).json();
  assert.equal(bList.resumes.length, 0);

  const bDownload = await fetch(
    `${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}/download`,
    { headers: { authorization: `Bearer ${tokenB}` } }
  );
  assert.equal(bDownload.status, 404);

  // Delete role then unmapped resume deletion succeeds
  const delRoleRes = await fetch(
    `${gwBase}/api/v1/jobs/roles/${encodeURIComponent(mappedRoleJson.role.id)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${accessToken}` },
    }
  );
  assert.equal(delRoleRes.status, 200);

  const okDelRes = await fetch(
    `${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resumeId)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${accessToken}` },
    }
  );
  assert.equal(okDelRes.status, 200);

  // 9. Phase P3: SSRF Guard + Internal Secret Guard + ATS Dedup + Suppression List + Eligibility Hard Gate
  const directBypassRes = await fetch(`http://127.0.0.1:${jobsPort}/roles`);
  assert.equal(directBypassRes.status, 401);

  const ssrfLocal = await fetch(`${gwBase}/api/v1/jobs/discover`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ careerUrl: "http://127.0.0.1:8001/vault" }),
  });
  assert.equal(ssrfLocal.status, 400);

  const ssrfMetadata = await fetch(`${gwBase}/api/v1/jobs/discover`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ careerUrl: "http://169.254.169.254/latest/meta-data/" }),
  });
  assert.equal(ssrfMetadata.status, 400);

  // Greenhouse ATS mock: 1 eligible DevOps Intern + 1 Duplicate + 1 Senior Architect (should reject via Hard Gate)
  const p3OrigFetch = globalThis.fetch;
  const p3OrigLookup = dns.promises.lookup;
  const p3OrigResolveMx = dns.promises.resolveMx;
  dns.promises.lookup = async (hostname, opts) => {
    if (hostname === "boards-api.greenhouse.io" || hostname === "demogh.io") {
      return Array.isArray(opts) || (opts && opts.all)
        ? [{ address: "104.18.2.5", family: 4 }]
        : { address: "104.18.2.5", family: 4 };
    }
    return p3OrigLookup(hostname, opts);
  };
  dns.promises.resolveMx = async (domain) => {
    if (domain === "demogh.io") {
      return [{ priority: 10, exchange: "aspmx.l.google.com" }];
    }
    return p3OrigResolveMx(domain);
  };
  globalThis.fetch = async (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("boards-api.greenhouse.io/v1/boards/demo-gh/jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: "gh-1",
              title: "DevOps Cloud Engineer Intern",
              absolute_url: "https://boards.greenhouse.io/demo-gh/jobs/1",
              location: { name: "Remote · India" },
              content:
                "<p>Docker Kubernetes CI/CD Linux. Contact recruiter <a href='mailto:talent@demogh.io'>Jane Doe</a></p>",
              updated_at: "2026-12-10T00:00:00Z",
            },
            {
              id: "gh-2-dup",
              title: "DevOps Cloud Engineer Intern",
              absolute_url: "https://boards.greenhouse.io/demo-gh/jobs/2?utm_source=test",
              location: { name: "Remote · India" },
              content: "<p>Docker Kubernetes CI/CD Linux role.</p>",
            },
            {
              id: "gh-3-senior",
              title: "Senior Principal Kubernetes Architect",
              absolute_url: "https://boards.greenhouse.io/demo-gh/jobs/3",
              location: { name: "San Francisco" },
              content: "<p>Requires 8+ years experience leading platform teams.</p>",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (
      u.startsWith("https://remotive.com/") ||
      u.startsWith("https://www.arbeitnow.com/") ||
      u.startsWith("https://remoteok.com/") ||
      u.startsWith("https://boards-api.greenhouse.io/") ||
      u.startsWith("https://api.lever.co/") ||
      u.startsWith("https://api.ashbyhq.com/")
    ) {
      return new Response("{}", { status: 404 });
    }
    return p3OrigFetch(input, init);
  };
  let p3DiscoverJson;
  try {
    const p3Res = await p3OrigFetch(`${gwBase}/api/v1/jobs/discover`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        atsTargets: [
          {
            provider: "greenhouse",
            slug: "demo-gh",
            companyName: "DemoGH Labs",
            companyDomain: "demogh.io",
            careersUrl: "https://demogh.io/careers",
          },
        ],
      }),
    });
    assert.equal(p3Res.status, 200);
    p3DiscoverJson = await p3Res.json();
  } finally {
    globalThis.fetch = p3OrigFetch;
    dns.promises.lookup = p3OrigLookup;
    dns.promises.resolveMx = p3OrigResolveMx;
  }

  assert.equal(p3DiscoverJson.discoveredCount, 1);
  assert.ok(p3DiscoverJson.telemetry.duplicatesRemoved >= 1);
  const ghOpp = p3DiscoverJson.added[0];
  assert.equal(ghOpp.atsProvider, "greenhouse");
  assert.equal(ghOpp.recipientEmail, "talent@demogh.io");
  assert.ok(ghOpp.matchBreakdown && ghOpp.matchBreakdown.weightedTotal >= 55);

  // Verify companies, contacts & discovery-runs API endpoints
  const [compList, cntList, drList] = await Promise.all([
    fetch(`${gwBase}/api/v1/jobs/companies`, { headers: { authorization: `Bearer ${accessToken}` } }).then((r) => r.json()),
    fetch(`${gwBase}/api/v1/jobs/contacts`, { headers: { authorization: `Bearer ${accessToken}` } }).then((r) => r.json()),
    fetch(`${gwBase}/api/v1/jobs/discovery-runs`, { headers: { authorization: `Bearer ${accessToken}` } }).then((r) => r.json()),
  ]);
  assert.ok(compList.companies.some((c) => c.normalizedDomain === "demogh.io"));
  assert.ok(cntList.contacts.some((c) => c.email === "talent@demogh.io" && c.sources.length >= 1));
  assert.ok(drList.runs.length >= 1);

  // Clean assertion using a dedicated uploaded resume so mapped PDF bytes are verified end-to-end on discovered ATS opp
  const resForAttach = await fetch(`${gwBase}/api/v1/jobs/resumes/upload`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fileName: "Strict_Mapped_Resume.pdf",
      pdfBase64: validPdf.toString("base64"),
    }),
  });
  assert.equal(resForAttach.status, 201);
  const resForAttachJson = await resForAttach.json();
  const roleForAttach = await (
    await fetch(`${gwBase}/api/v1/jobs/roles`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        roleName: "DevOps Strict Attached Role",
        requiredSkills: ["Docker", "Kubernetes"],
        opportunityType: "internship",
        resumeId: resForAttachJson.resume.id,
      }),
    })
  ).json();

  assert.equal(
    (
      await fetch(`${gwBase}/api/v1/jobs/opportunities/${encodeURIComponent(ghOpp.id)}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ matchedRoleId: roleForAttach.role.id }),
      })
    ).status,
    200
  );

  const strictSendRes = await fetch(
    `${gwBase}/api/v1/mail/send/${encodeURIComponent(ghOpp.id)}`,
    { method: "POST", headers: { authorization: `Bearer ${accessToken}` } }
  );
  assert.equal(strictSendRes.status, 200);
  const strictSendJson = await strictSendRes.json();
  assert.equal(strictSendJson.delivery.attachedFile, "Strict_Mapped_Resume.pdf");
  assert.equal(strictSendJson.delivery.attachmentBytes, validPdf.length);

  await fetch(`${gwBase}/api/v1/jobs/roles/${encodeURIComponent(roleForAttach.role.id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  await fetch(`${gwBase}/api/v1/jobs/resumes/${encodeURIComponent(resForAttachJson.resume.id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
  });

  // Suppression list blocks sending immediately
  const supAdd = await fetch(`${gwBase}/api/v1/jobs/suppression`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ email: "talent@demogh.io", reason: "user_opt_out" }),
  });
  assert.equal(supAdd.status, 201);

  const blockedSend = await fetch(`${gwBase}/api/v1/mail/send/${encodeURIComponent(ghOpp.id)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(blockedSend.status, 400);

  // No-public-contact listing cannot be sent via email (400)
  const noContactSend = await fetch(`${gwBase}/api/v1/mail/send/${encodeURIComponent(skyforgeOpp.id)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(noContactSend.status, 400);

  // Clean up suppression entry
  const supDel = await fetch(
    `${gwBase}/api/v1/jobs/suppression/${encodeURIComponent("talent@demogh.io")}`,
    { method: "DELETE", headers: { authorization: `Bearer ${accessToken}` } }
  );
  assert.equal(supDel.status, 200);

  // 10. Health check sees jobs-resume-mailer healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  const mailSvc = healthData.services.find((s) => s.id === "svc-mail");
  assert.equal(mailSvc.status, "healthy");
});
