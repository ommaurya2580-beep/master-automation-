import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DISCOVERY_CONFIG } from "../dist/config.js";
import { assertSafePublicUrl } from "../dist/security.js";
import { DiscoveryScheduler, getIstClock } from "../dist/scheduler.js";
import { DiscoveryStore } from "../dist/store.js";
import { buildDiscoveryApp } from "../dist/app.js";

test("Discovery Engine Phase A+B: SSRF guard, query expander, ATS/feed/JSON-LD connectors, deduplication, and contact blocking", async () => {
  await assert.rejects(() => assertSafePublicUrl("http://127.0.0.1:8001/health"), /Disallowed/);
  await assert.rejects(() => assertSafePublicUrl("http://169.254.169.254/latest/meta-data"), /Disallowed/);
  await assert.rejects(() => assertSafePublicUrl("http://localhost:3000"), /Disallowed/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-disc-test-"));
  const store = new DiscoveryStore({
    databaseUrl: "",
    dataFilePath: path.join(tmpDir, "discovery-store.json"),
  });
  await store.init();

  const mockFetcher = async (url) => {
    if (url.includes("remotive.com")) {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: JSON.stringify({
          jobs: [
            {
              id: "rem-1",
              title: "Backend Developer Intern",
              company_name: "CloudPulse",
              candidate_required_location: "Remote India",
              url: "https://remotive.com/jobs/rem-1",
              description: "Node.js TypeScript PostgreSQL internship",
            },
          ],
        }),
      };
    }
    if (url.includes("arbeitnow.com")) {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: JSON.stringify({ data: [] }),
      };
    }
    if (url.includes("boards-api.greenhouse.io/v1/boards/acme")) {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: JSON.stringify({
          jobs: [
            {
              id: 101,
              title: "Backend Developer Intern",
              location: { name: "Noida, India" },
              absolute_url: "https://boards.greenhouse.io/acme/jobs/101",
              content: "<p>Build Node.js APIs</p>",
            },
          ],
        }),
      };
    }
    if (url.includes("api.lever.co/v0/postings/beta")) {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: JSON.stringify([
          {
            id: "lev-1",
            text: "AI ML Intern",
            categories: { location: "Bengaluru" },
            hostedUrl: "https://jobs.lever.co/beta/lev-1",
            descriptionPlain: "Python PyTorch internship",
          },
        ]),
      };
    }
    if (url === "https://acme.ai/") {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: "<html><body>We are an early-stage seed startup building generative ai and llm APIs with Node.js, Python, PostgreSQL and PyTorch.</body></html>",
      };
    }
    if (url === "https://startup-zero.io/") {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: "<html><body>SaaS platform startup using TypeScript, React, and Fastify. Reach us at talent@startup-zero.io</body></html>",
      };
    }
    if (url.includes("https://acme.ai/careers")) {
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        text: `
          <html><body>
            <a href="https://boards.greenhouse.io/acme">Apply</a>
            Contact: careers@acme.ai or sales@acme.ai
            <script type="application/ld+json">
              {
                "@type": "JobPosting",
                "title": "Backend Developer Intern",
                "hiringOrganization": { "name": "Acme AI" },
                "jobLocation": { "address": { "addressLocality": "Noida" } },
                "url": "https://acme.ai/careers/backend-intern"
              }
            </script>
          </body></html>
        `,
      };
    }
    return { ok: false, status: 404, finalUrl: url, text: "" };
  };

  const mockMxLookup = async (domain) => {
    if (domain === "acme.ai" || domain === "startup-zero.io") {
      return [{ exchange: "aspmx.l.google.com", priority: 10 }];
    }
    return [];
  };

  const app = await buildDiscoveryApp(store, {
    fetcher: mockFetcher,
    mxLookup: mockMxLookup,
  });

  try {
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().isolated, true);

    const unauth = await app.inject({ method: "GET", url: "/api/discovery/runs" });
    assert.equal(unauth.statusCode, 403);

    const headers = { "x-discovery-secret": DISCOVERY_CONFIG.discoverySecret };

    const qPrev = await app.inject({
      method: "POST",
      url: "/api/discovery/queries/preview",
      headers,
      payload: {
        roles: ["Backend Developer Intern", "AI ML Intern"],
        skills: ["Node.js", "PostgreSQL", "Python"],
        locations: ["Noida", "Remote India"],
      },
    });
    assert.equal(qPrev.statusCode, 200);
    assert.ok(qPrev.json().plan.totalQueries >= 8);

    const runRes = await app.inject({
      method: "POST",
      url: "/api/discovery/runs",
      headers,
      payload: {
        roles: ["Backend Developer Intern", "AI ML Intern"],
        locations: ["Noida", "Remote India"],
        atsTargets: [
          { provider: "greenhouse", slug: "acme", domain: "acme.ai", name: "Acme AI" },
          { provider: "lever", slug: "beta", domain: "beta.dev", name: "Beta Dev" },
        ],
        careerDomains: ["acme.ai"],
        includePublicFeeds: true,
      },
    });
    assert.equal(runRes.statusCode, 201);
    const body = runRes.json();
    assert.equal(body.run.status, "COMPLETED");
    // Greenhouse + acme.ai/careers both find Backend Developer Intern at acme.ai Noida -> 1 merged duplicate!
    assert.equal(body.run.duplicatesMerged, 1);
    assert.equal(body.run.opportunitiesDiscovered, 3);

    const serperCov = body.coverage.find((c) => c.sourceName === "Serper Google Search");
    assert.equal(serperCov.status, "Not Configured");
    const restrictedCov = body.coverage.find((c) => c.category === "RESTRICTED_PORTAL");
    assert.equal(restrictedCov.status, "Access Restricted");

    const companiesRes = await app.inject({ method: "GET", url: "/api/discovery/companies", headers });
    const acme = companiesRes.json().companies.find((c) => c.domain === "acme.ai");
    assert.ok(acme);
    assert.match(acme.companyCode, /^CMP-\d{6}$/);

    const oppsRes = await app.inject({ method: "GET", url: "/api/discovery/opportunities", headers });
    const acmeOpp = oppsRes.json().opportunities.find((o) => o.companyId === acme.id);
    assert.equal(acmeOpp.sources.length, 2);

    const contactsRes = await app.inject({
      method: "GET",
      url: `/api/discovery/contacts?companyId=${acme.id}`,
      headers,
    });
    const contacts = contactsRes.json().contacts;
    const careersContact = contacts.find((c) => c.email === "careers@acme.ai");
    const salesContact = contacts.find((c) => c.email === "sales@acme.ai");
    assert.equal(careersContact.verificationStatus, "verified_public");
    assert.equal(careersContact.isRoleBlocked, false);
    assert.equal(salesContact.verificationStatus, "sales_only");
    assert.equal(salesContact.isRoleBlocked, true);

    // --- Phase C: Company Intelligence, Exploratory Startup, 40/25/20/10/5 Matcher, 7-Stage Verifier ---
    const researchAcme = await app.inject({
      method: "POST",
      url: `/api/discovery/companies/${acme.id}/research`,
      headers,
      payload: { createExploratoryIfEmpty: true },
    });
    assert.equal(researchAcme.statusCode, 200);
    assert.equal(researchAcme.json().company.industry, "AI / ML");
    assert.equal(researchAcme.json().company.companyType, "Product Startup");
    assert.ok(researchAcme.json().company.technologyStack.includes("Python"));
    assert.equal(researchAcme.json().exploratoryOpportunity, null);

    // Startup with zero openings -> Exploratory Startup Enquiry created + verified talent contact
    const zeroStartup = await store.upsertCompany({
      domain: "startup-zero.io",
      name: "Startup Zero",
    });
    const researchZero = await app.inject({
      method: "POST",
      url: `/api/discovery/companies/${zeroStartup.company.id}/research`,
      headers,
      payload: { createExploratoryIfEmpty: true },
    });
    assert.equal(researchZero.statusCode, 200);
    assert.equal(researchZero.json().exploratoryOpportunity.isExploratoryStartup, true);
    const talentContact = researchZero.json().contacts.find((c) => c.email === "talent@startup-zero.io");
    assert.equal(talentContact.verificationStatus, "verified_public");
    assert.equal(talentContact.mxHost, "aspmx.l.google.com");

    // Seed non-tech and senior jobs to verify classifier hard gates
    await store.ingestOpportunity({
      sourceName: "Seed",
      sourceCategory: "COMPANY_CAREERS",
      sourceUrl: "https://acme.ai/sales",
      companyName: "Acme AI",
      companyDomain: "acme.ai",
      title: "Field Sales Executive",
      location: "Noida",
      applyUrl: "https://acme.ai/sales",
    });
    await store.ingestOpportunity({
      sourceName: "Seed",
      sourceCategory: "COMPANY_CAREERS",
      sourceUrl: "https://acme.ai/senior",
      companyName: "Acme AI",
      companyDomain: "acme.ai",
      title: "Senior Backend Engineer (5+ years experience)",
      location: "Noida",
      applyUrl: "https://acme.ai/senior",
    });

    // Save candidate role snapshots
    await app.inject({
      method: "POST",
      url: "/api/discovery/snapshots",
      headers,
      payload: {
        userId: "u1",
        roleId: "role-be",
        roleName: "Backend Developer Intern",
        resumeId: "res-be",
        resumeLabel: "Backend_Resume.pdf",
        skills: ["Node.js", "TypeScript", "PostgreSQL"],
        projects: ["Fastify API Gateway"],
        experienceYears: 0,
        graduationYear: 2026,
        locations: ["Noida", "Remote India"],
      },
    });
    await app.inject({
      method: "POST",
      url: "/api/discovery/snapshots",
      headers,
      payload: {
        userId: "u1",
        roleId: "role-ai",
        roleName: "AI ML Intern",
        resumeId: "res-ai",
        resumeLabel: "AIML_Resume.pdf",
        skills: ["Python", "PyTorch"],
        projects: ["PyTorch Vision Classifier"],
        experienceYears: 0,
        graduationYear: 2026,
        locations: ["Bengaluru", "Remote India"],
      },
    });

    const matchRun = await app.inject({
      method: "POST",
      url: "/api/discovery/match",
      headers,
      payload: { userId: "u1", minScore: 45 },
    });
    assert.equal(matchRun.statusCode, 200);
    assert.ok(matchRun.json().eligibleCount >= 2);

    const matchesRes = await app.inject({
      method: "GET",
      url: "/api/discovery/matches?userId=u1",
      headers,
    });
    const list = matchesRes.json().matches;
    const salesMatch = list.find((m) => m.title === "Field Sales Executive");
    const seniorMatch = list.find((m) => m.title.includes("Senior Backend"));
    const aiMatch = list.find((m) => m.title === "AI ML Intern");
    assert.equal(salesMatch.eligibilityStatus, "EXCLUDED_NON_TECH");
    assert.equal(seniorMatch.eligibilityStatus, "EXCLUDED_SENIOR");
    assert.equal(aiMatch.eligibilityStatus, "ELIGIBLE");
    assert.equal(aiMatch.resumeId, "res-ai");

    // Direct 7-stage contact check for support@ vs invalid@example.com
    const badVerify = await app.inject({
      method: "POST",
      url: "/api/discovery/contacts/verify",
      headers,
      payload: {
        companyId: acme.id,
        email: "nobody@example.com",
        sourceUrl: "https://acme.ai/contact",
      },
    });
    assert.equal(badVerify.json().contact.verificationStatus, "not_found");

    // --- Phase D & E: IST Scheduler, Idempotent Outreach Handoff ---
    const schGet = await app.inject({ method: "GET", url: "/api/discovery/schedule", headers });
    assert.equal(schGet.statusCode, 200);

    const schPut = await app.inject({
      method: "PUT",
      url: "/api/discovery/schedule",
      headers,
      payload: { enabled: true, timesIst: ["09:00", "15:00"] },
    });
    assert.deepEqual(schPut.json().schedule.timesIst, ["09:00", "15:00"]);

    let firedCalls = 0;
    const nowClock = getIstClock(new Date());
    const sched = new DiscoveryScheduler({
      enabled: true,
      timesIst: [nowClock.hhmm],
      onDueRun: async () => {
        firedCalls++;
      },
    });
    const t1 = await sched.tick(new Date());
    const t2 = await sched.tick(new Date());
    assert.equal(t1.triggered, true);
    assert.equal(t2.triggered, false);
    assert.equal(firedCalls, 1);

    const handoff1 = await app.inject({
      method: "POST",
      url: "/api/discovery/handoff",
      headers,
      payload: { userId: "u1", dryRun: true, limit: 15 },
    });
    assert.equal(handoff1.statusCode, 200);
    assert.ok(handoff1.json().handedOffCount >= 1);
    assert.ok(
      handoff1.json().handoffs.every((h) => h.payloadJson.contact.email !== "sales@acme.ai")
    );

    const handoff2 = await app.inject({
      method: "POST",
      url: "/api/discovery/handoff",
      headers,
      payload: { userId: "u1", dryRun: true, limit: 15 },
    });
    assert.equal(handoff2.statusCode, 200);
    assert.equal(handoff2.json().handedOffCount, 0);
    assert.ok(handoff2.json().skippedDuplicate >= 1);
  } finally {
    await app.close();
    await store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
