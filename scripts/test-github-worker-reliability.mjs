import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { buildWorkerRunnerApp } from "../services/worker-runner/dist/app.js";
import { createQueueManager, isRedisQuotaOrBlockError } from "../services/worker-runner/dist/queues.js";
import { WORKER_CONFIG } from "../services/worker-runner/dist/config.js";
import { buildGitHubMaintainerApp } from "../services/github-maintainer/dist/app.js";
import { GITHUB_CONFIG } from "../services/github-maintainer/dist/config.js";

test("Reliability: Worker zero-polling queue, quota detection, and GitHub safe slot retry", async (t) => {
  assert.equal(
    isRedisQuotaOrBlockError(
      new Error("ReplyError: ERR max requests limit exceeded. Limit: 500000, Usage: 500000")
    ),
    true
  );
  assert.equal(isRedisQuotaOrBlockError(new Error("ECONNRESET")), false);

  const qm = createQueueManager("redis://127.0.0.1:6399");
  // Default mode must NOT open idle BZPOPMIN workers
  assert.equal(qm.executionMode, "in-process-durable");
  await qm.close();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-rel-"));
  const repoFile = path.join(tempDir, "repos.json");

  // Mock Auth Vault + SLM Router using built-in node:http
  const mockVault = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ plaintext: "ghp_test_token_12345" }));
  });
  await new Promise((r) => mockVault.listen(0, "127.0.0.1", r));

  let slmCalls = 0;
  const mockSlm = http.createServer((_req, res) => {
    slmCalls += 1;
    if (slmCalls === 1) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Temporary SLM busy" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        summary: "Strict boolean equality check",
        reason: "Avoid loose coercion",
        patchedContent: "export function checkHealth(val: boolean): boolean {\n  return val === true;\n}",
        slmModel: "mock-slm",
        lines: [{ type: "added", lineNumberNew: 1, content: "export function checkHealth(val: boolean): boolean {" }],
      })
    );
  });
  await new Promise((r) => mockSlm.listen(0, "127.0.0.1", r));

  // Intercept global fetch for GitHub API calls while delegating local loopback calls
  const origFetch = globalThis.fetch;
  let putCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://api.github.com/repos/test-owner/test-repo/git/trees/")) {
      return new Response(
        JSON.stringify({ tree: [{ path: "src/index.ts", type: "blob" }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("https://api.github.com/repos/test-owner/test-repo/contents/src/index.ts") && (!init?.method || init.method === "GET")) {
      return new Response(
        JSON.stringify({
          content: Buffer.from("export function checkHealth(val: any) { return val == true; }").toString("base64"),
          sha: putCalls === 0 ? "old_sha_1" : "fresh_sha_2",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("https://api.github.com/repos/test-owner/test-repo/contents/src/index.ts") && init?.method === "PUT") {
      putCalls += 1;
      // Simulate 409 Conflict on first PUT to verify fresh-SHA auto-retry!
      if (putCalls === 1) {
        return new Response("sha does not match", { status: 409 });
      }
      return new Response(
        JSON.stringify({ commit: { sha: "abc123456789" } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return origFetch(input, init);
  };

  const prevGhUrl = WORKER_CONFIG.githubServiceUrl;
  const prevVault = GITHUB_CONFIG.authVaultUrl;
  const prevSlm = GITHUB_CONFIG.slmRouterUrl;

  GITHUB_CONFIG.authVaultUrl = `http://127.0.0.1:${mockVault.address().port}`;
  GITHUB_CONFIG.slmRouterUrl = `http://127.0.0.1:${mockSlm.address().port}`;

  const ghApp = buildGitHubMaintainerApp(repoFile);
  await ghApp.listen({ port: 0, host: "127.0.0.1" });
  const ghPort = ghApp.server.address().port;
  WORKER_CONFIG.githubServiceUrl = `http://127.0.0.1:${ghPort}`;

  const workerBundle = buildWorkerRunnerApp({
    enableScheduler: false,
    enableWorkers: true,
  });
  await workerBundle.app.listen({ port: 0, host: "127.0.0.1" });

  t.after(async () => {
    globalThis.fetch = origFetch;
    WORKER_CONFIG.githubServiceUrl = prevGhUrl;
    GITHUB_CONFIG.authVaultUrl = prevVault;
    GITHUB_CONFIG.slmRouterUrl = prevSlm;
    await workerBundle.stopAll();
    await ghApp.close();
    await new Promise((r) => mockSlm.close(r));
    await new Promise((r) => mockVault.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // Add repo with direct-commit
  const addRes = await ghApp.inject({
    method: "POST",
    url: "/repos",
    headers: {
      "x-internal-secret": GITHUB_CONFIG.internalSecret,
      "x-user-id": "usr_rel_test",
    },
    payload: {
      fullName: "test-owner/test-repo",
      category: "javascript",
      commitPolicy: "direct-commit",
      scheduleTimes: ["09:00"],
    },
  });
  assert.equal(addRes.statusCode, 201);
  const repoId = addRes.json().repo.id;

  // Attempt 1: SLM fails 503 -> should NOT burn slotKey!
  const scan1 = await ghApp.inject({
    method: "POST",
    url: "/repos/scan",
    headers: {
      "x-internal-secret": GITHUB_CONFIG.internalSecret,
      "x-user-id": "usr_rel_test",
    },
    payload: { repoId, autoCommit: true, scheduledOnly: true, slotKey: "2026-12-27 09:00" },
  });
  assert.equal(scan1.statusCode, 200);
  assert.equal(scan1.json().commitsTriggered, 0);

  // Enqueue via Worker Runner in-process durable queue -> Attempt 2 retries same slotKey and handles 409 fresh-SHA retry!
  const enqRes = await workerBundle.app.inject({
    method: "POST",
    url: "/enqueue",
    headers: { "x-internal-secret": WORKER_CONFIG.internalSecret },
    payload: {
      queue: "github-maintenance",
      name: "scheduled-repo-scan",
      data: { userId: "usr_rel_test", repoId, slotKey: "2026-12-27 09:00", autoCommit: true },
    },
  });
  assert.equal(enqRes.statusCode, 202);
  assert.equal(enqRes.json().mode, "in-process");

  // Wait up to 2s for in-process async worker completion
  for (let i = 0; i < 40 && putCalls < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(putCalls, 2);

  const listAfter = await ghApp.inject({
    method: "GET",
    url: "/repos",
    headers: {
      "x-internal-secret": GITHUB_CONFIG.internalSecret,
      "x-user-id": "usr_rel_test",
    },
  });
  const updatedRepo = listAfter.json().repos.find((r) => r.id === repoId);
  assert.equal(updatedRepo.lastAutoSlot, "2026-12-27 09:00");
  assert.equal(updatedRepo.lastCommitSha, "abc1234");
});
