import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { buildJobsMailerApp } from "../services/jobs-resume-mailer/dist/app.js";
import { JOBS_CONFIG } from "../services/jobs-resume-mailer/dist/config.js";
import {
  cleanAtomicSkills,
  evaluateFreshnessAndExpiry,
  evaluateJobAgainstRoles,
} from "../services/jobs-resume-mailer/dist/matching-engine.js";
import { runAutonomousDiscoveryPipeline } from "../services/jobs-resume-mailer/dist/crawler.js";
import { enrichCompanyWebsiteAndHrContacts } from "../services/jobs-resume-mailer/dist/search-discovery.js";
import {
  extractPublicContactsFromHtmlOrText,
  verifyContactEmail,
} from "../services/jobs-resume-mailer/dist/contact-verifier.js";

test("Daily 10 Campaign: Geo Filter, HR Enrichment, Cooldown & Verified Send Enforcement", async (t) => {
  // 0. Non-recruiting accommodation/compliance emails & support-shift noise are strictly blocked
  const adaExtracted = extractPublicContactsFromHtmlOrText({
    content: `<p>If you need an accommodation due to a disability, contact <a href="mailto:candidate-accommodations@scale.com">candidate-accommodations@scale.com</a> or <a href="mailto:careers@realai.io">Careers</a>.</p>`,
    sourceUrl: "https://realai.io/careers",
    companyDomain: "realai.io",
    method: "job_description",
  });
  assert.equal(adaExtracted.some((c) => c.email.includes("accommodations")), false);
  assert.equal(adaExtracted[0]?.email, "careers@realai.io");

  const riskyVerify = await verifyContactEmail({
    email: "candidate-accommodations@scale.com",
    isPublishedPublicly: true,
    isOfficialDomain: true,
  });
  assert.equal(riskyVerify.status, "risky_contact");

  // 0b. Concatenated PDF skill tokens are split into atomic keywords & MX-only without public source is NOT verified_public
  const cleanedTokens = cleanAtomicSkills([
    "Programming Languages: Python",
    "C++ Machine Learning: Scikit-learn",
    "PyTorch / TensorFlow",
  ]);
  assert.ok(cleanedTokens.includes("python"));
  assert.ok(cleanedTokens.includes("c++"));
  assert.ok(cleanedTokens.includes("scikit-learn"));
  assert.ok(cleanedTokens.includes("pytorch"));

  // 0c. Freshness (7d vs 30d vs >30d/expired), Experience (>= 2 yrs rejected), and ML Python+ML JD-strict check
  const freshNow = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
  const stale45d = new Date(Date.now() - 45 * 24 * 3600_000).toISOString();
  assert.equal(evaluateFreshnessAndExpiry({ publishedAt: freshNow, maxAgeDays: 30 }).bucket, "fresh_7d");
  assert.equal(evaluateFreshnessAndExpiry({ publishedAt: stale45d, maxAgeDays: 30 }).fresh, false);
  assert.equal(
    evaluateFreshnessAndExpiry({
      title: "Backend Intern (Closed)",
      jdSummary: "Applications are closed",
      publishedAt: freshNow,
      maxAgeDays: 30,
    }).fresh,
    false
  );

  const mlRole = {
    id: "role-ml",
    userId: "usr_camp_test",
    roleName: "Machine Learning Engineer",
    keywords: ["Programming Languages: Python", "C++ Machine Learning: Scikit-learn", "PyTorch"],
    resumeFileName: "Om_ML.pdf",
    resumeSizeKb: 90,
    resumeUpdatedAt: "v1",
    resumePath: "",
    enabled: true,
    opportunityType: "both",
    preferredExperience: "Fresher / 0-2 yrs",
    locationPref: "Any / Remote",
    workMode: "any",
  };
  const mlNoPythonCheck = evaluateJobAgainstRoles(
    {
      title: "AI Engineer",
      jdSummary: "Looking for Java ERP enterprise specialist with 3+ years of experience in Noida",
      techStack: ["Java", "SAP"],
      location: "Noida, India",
      opportunityType: "internship",
      workMode: "onsite",
      publishedAt: freshNow,
    },
    [mlRole]
  );
  assert.equal(mlNoPythonCheck.breakdown.eligible, false);

  const mlValidCheck = evaluateJobAgainstRoles(
    {
      title: "Machine Learning Intern",
      jdSummary: "Build Python PyTorch computer vision and deep learning NLP pipelines for India remote team.",
      techStack: ["Python", "PyTorch"],
      location: "Remote, India",
      opportunityType: "internship",
      workMode: "remote",
      publishedAt: freshNow,
    },
    [mlRole]
  );
  assert.equal(mlValidCheck.breakdown.eligible, true);
  assert.equal(mlValidCheck.breakdown.freshnessBucket, "fresh_7d");

  const supportShiftCheck = evaluateJobAgainstRoles(
    {
      title: "Support Engineer (AMER - Weekends)",
      jdSummary: "Customer support engineer handling AMER tickets",
      techStack: ["TypeScript", "PostgreSQL"],
      location: "Remote",
      opportunityType: "fulltime",
      workMode: "remote",
    },
    [
      {
        id: "r-fs",
        userId: "usr_camp_test",
        roleName: "fullstack developer",
        keywords: ["TypeScript", "Node.js", "PostgreSQL"],
        resumeFileName: "Om.pdf",
        resumeSizeKb: 90,
        resumeUpdatedAt: "v1",
        resumePath: "",
        enabled: true,
        opportunityType: "both",
        preferredExperience: "Fresher / 0-2 yrs",
        locationPref: "Any / Remote",
        workMode: "any",
      },
    ]
  );
  assert.equal(supportShiftCheck.breakdown.eligible, false);

  // 1. Geo hard gate rejects EU/Germany (m/w/d) & EEA-only listings for India/Remote roles
  const sampleRole = {
    id: "role-1",
    userId: "usr_camp_test",
    roleName: "Backend Developer Intern",
    keywords: ["Node.js", "TypeScript", "PostgreSQL", "Python"],
    resumeFileName: "Om_Backend.pdf",
    resumeSizeKb: 90,
    resumeUpdatedAt: "v1",
    resumePath: "",
    enabled: true,
    opportunityType: "both",
    preferredExperience: "Fresher / 0-2 yrs",
    locationPref: "Any / Remote",
    workMode: "any",
  };
  const euCheck = evaluateJobAgainstRoles(
    {
      title: "Full Stack / Software Engineer (m/w/d)",
      jdSummary: "Berlin Germany TypeScript Node.js PostgreSQL",
      techStack: ["TypeScript", "Node.js", "PostgreSQL"],
      location: "Berlin",
      opportunityType: "fulltime",
      workMode: "onsite",
    },
    [sampleRole]
  );
  assert.equal(euCheck.breakdown.eligible, false);
  assert.match(euCheck.breakdown.eligibilityReason, /EU\/EEA/i);

  const remoteCheck = evaluateJobAgainstRoles(
    {
      title: "Backend Developer Intern",
      jdSummary: "Remote India Node.js TypeScript PostgreSQL internship",
      techStack: ["Node.js", "TypeScript", "PostgreSQL"],
      location: "Remote, India",
      opportunityType: "internship",
      workMode: "remote",
    },
    [sampleRole]
  );
  assert.equal(remoteCheck.breakdown.eligible, true);
  assert.ok(remoteCheck.matchScore >= 55);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-camp-"));

  // Mock Vault (Gmail OAuth2 active) & SLM Email Writer
  const mockVault = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        plaintext: JSON.stringify({
          type: "oauth2",
          email: "om.sender@gmail.com",
          accessToken: "ya29.mock_access",
          refreshToken: "1//mock_refresh",
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          scopes: ["gmail.send"],
        }),
      })
    );
  });
  await new Promise((r) => mockVault.listen(0, "127.0.0.1", r));

  const mockSlm = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        subject: `Application for ${body.roleName} — Om Maurya`,
        body: `Hi Hiring Team,\n\nApplying to ${body.company} for ${body.roleName}. Attached ${body.resumeFileName}.\n\nBest regards,\nOm Maurya`,
      })
    );
  });
  await new Promise((r) => mockSlm.listen(0, "127.0.0.1", r));

  const origMx = dns.promises.resolveMx;
  const origLookup = dns.promises.lookup;
  const origFetch = globalThis.fetch;

  dns.promises.resolveMx = async () => [{ exchange: "aspmx.l.google.com", priority: 1 }];
  dns.promises.lookup = async (_hostname, opts) =>
    Array.isArray(opts) || (opts && opts.all)
      ? [{ address: "93.184.216.34", family: 4 }]
      : { address: "93.184.216.34", family: 4 };

  let gmailSentCount = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) {
      gmailSentCount += 1;
      return new Response(
        JSON.stringify({ id: `msg-${gmailSentCount}`, threadId: `thr-${gmailSentCount}` }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url === "https://novastack.example/careers") {
      return new Response(
        `<html><body><h1>Careers at NovaStack AI</h1><a href="mailto:talent@novastack.example">Talent Team</a></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    if (url.startsWith("https://novastack.example/")) {
      return new Response("<html><body>AI SaaS Startup</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    // Fail external network feeds in offline unit test cleanly
    if (!url.startsWith("http://127.0.0.1")) {
      return new Response("offline-mock", { status: 404 });
    }
    return origFetch(input, init);
  };

  const prevVault = JOBS_CONFIG.authVaultUrl;
  const prevSlm = JOBS_CONFIG.slmRouterUrl;
  JOBS_CONFIG.authVaultUrl = `http://127.0.0.1:${mockVault.address().port}`;
  JOBS_CONFIG.slmRouterUrl = `http://127.0.0.1:${mockSlm.address().port}`;

  const app = buildJobsMailerApp(tempDir);
  await app.listen({ port: 0, host: "127.0.0.1" });

  t.after(async () => {
    globalThis.fetch = origFetch;
    dns.promises.resolveMx = origMx;
    dns.promises.lookup = origLookup;
    JOBS_CONFIG.authVaultUrl = prevVault;
    JOBS_CONFIG.slmRouterUrl = prevSlm;
    await app.close();
    await new Promise((r) => mockSlm.close(r));
    await new Promise((r) => mockVault.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // Check company HR enrichment helper finds public email on official domain
  const enriched = await enrichCompanyWebsiteAndHrContacts({
    companyName: "NovaStack AI",
    companyDomain: "novastack.example",
    applyUrl: "https://novastack.example/careers",
  });
  assert.equal(enriched.officialDomain, "novastack.example");
  assert.equal(enriched.contacts[0]?.email, "talent@novastack.example");
  assert.ok(enriched.checkedAt);

  // Ensure MX-only (even when MX resolves) without public source page is NOT marked verified_public/mx_verified
  const mxOnlyNoPublic = await verifyContactEmail({
    email: "careers@realai.io",
    isPublishedPublicly: false,
    isOfficialDomain: true,
  });
  assert.equal(mxOnlyNoPublic.status, "domain_valid");

  // Check pipeline enforces: 1x website crawl per unique company, max-1-email-per-company across multiple roles, and throttled sources skipped
  let crawlCount = 0;
  const prevMockFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("greenhouse.io") && url.includes("novacompany")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 101,
              title: "Backend Developer Intern",
              location: { name: "Remote, India" },
              absolute_url: "https://boards.greenhouse.io/novacompany/jobs/101",
              updated_at: new Date().toISOString(),
              content: "<p>Hiring Backend Developer Intern using Node.js TypeScript PostgreSQL REST APIs in India.</p>",
            },
            {
              id: 102,
              title: "Full Stack Developer Intern",
              location: { name: "Bengaluru, India" },
              absolute_url: "https://boards.greenhouse.io/novacompany/jobs/102",
              updated_at: new Date().toISOString(),
              content: "<p>Hiring Full Stack Intern with React Node.js TypeScript PostgreSQL in India.</p>",
            },
            {
              id: 103,
              title: "Backend Developer Intern (Expired)",
              location: { name: "Remote, India" },
              absolute_url: "https://boards.greenhouse.io/novacompany/jobs/103",
              updated_at: new Date(Date.now() - 45 * 24 * 3600_000).toISOString(),
              content: "<p>Node.js internship expired 45 days ago.</p>",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("novacompany.example/careers")) {
      crawlCount += 1;
      return new Response(
        `<html><body><a href="mailto:careers@novacompany.example">careers@novacompany.example</a></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    return prevMockFetch(input, init);
  };
  try {
    const pipeRes = await runAutonomousDiscoveryPipeline({
      roles: [sampleRole],
      extraAtsTargets: [
        {
          provider: "greenhouse",
          slug: "novacompany",
          companyName: "NovaCompany",
          companyDomain: "novacompany.example",
          careersUrl: "https://novacompany.example/careers",
        },
      ],
      throttledSources: ["remotive"],
      roundIndex: 1,
    });
    assert.equal(crawlCount, 1, "Company website should be crawled only ONCE across multiple roles");
    assert.ok(pipeRes.telemetry.expiredSkipped >= 1, "Expired >30d job should be skipped");
    const emailableNova = pipeRes.candidates.filter((c) => c.recipientEmail);
    assert.equal(emailableNova.length, 1, "Max 1 outreach email should be queued per company");
    const remotiveEntry = pipeRes.telemetry.sourceBreakdown.find((s) => s.source === "remotive");
    assert.equal(remotiveEntry?.status, "skipped_throttled");
  } finally {
    globalThis.fetch = prevMockFetch;
  }

  // Run Daily 10 Campaign for seeded user (only 1 verified/emailable seeded job, 2nd has same company/no email -> should report honest partial_shortage and send ONLY verified non-duplicate)
  const campRes = await app.inject({
    method: "POST",
    url: "/campaign/run-daily",
    headers: {
      "x-internal-secret": JOBS_CONFIG.internalSecret,
      "x-user-id": "usr_camp_test",
    },
    payload: {
      dailyTarget: 10,
      slotKey: "2026-12-30 09:30",
      triggerSource: "scheduled-cron",
      maxRounds: 1,
    },
  });
  assert.equal(campRes.statusCode, 200);
  const campJson = campRes.json();
  assert.equal(campJson.targetCount, 10);
  assert.equal(campJson.sentToday, gmailSentCount);
  assert.equal(campJson.campaign.status, "partial_shortage");

  // Verify last_auto_slot updated so scheduler doesn't re-enqueue 180 times!
  const settingsRes = await app.inject({
    method: "GET",
    url: "/mail/settings",
    headers: {
      "x-internal-secret": JOBS_CONFIG.internalSecret,
      "x-user-id": "usr_camp_test",
    },
  });
  assert.equal(settingsRes.json().settings.lastAutoSlot, "2026-12-30 09:30");
});
