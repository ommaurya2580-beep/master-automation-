import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildSlmRouterApp } from "../services/ai-slm-router/dist/app.js";
import { buildGitHubMaintainerApp } from "../services/github-maintainer/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { GITHUB_CONFIG } from "../services/github-maintainer/dist/config.js";
import { GATEWAY_CONFIG } from "../gateway/dist/config.js";

test("Phase 3: AI SLM Router + GitHub Maintainer via API Gateway", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p3-"));
  const authFile = path.join(tempDir, "vault.json");
  const repoFile = path.join(tempDir, "repos.json");

  const authApp = buildAuthVaultApp(authFile);
  const slmApp = buildSlmRouterApp();
  await authApp.listen({ port: 0, host: "127.0.0.1" });
  await slmApp.listen({ port: 0, host: "127.0.0.1" });

  const authPort = authApp.server.address().port;
  const slmPort = slmApp.server.address().port;

  GITHUB_CONFIG.authVaultUrl = `http://127.0.0.1:${authPort}`;
  GITHUB_CONFIG.slmRouterUrl = `http://127.0.0.1:${slmPort}`;

  const ghApp = buildGitHubMaintainerApp(repoFile);
  await ghApp.listen({ port: 0, host: "127.0.0.1" });
  const ghPort = ghApp.server.address().port;

  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authPort}`;
  GATEWAY_CONFIG.services.github = `http://127.0.0.1:${ghPort}`;
  GATEWAY_CONFIG.services.slm = `http://127.0.0.1:${slmPort}`;

  const gwApp = buildGatewayApp();
  await gwApp.listen({ port: 0, host: "127.0.0.1" });
  const gwBase = `http://127.0.0.1:${gwApp.server.address().port}`;

  t.after(async () => {
    await gwApp.close();
    await ghApp.close();
    await slmApp.close();
    await authApp.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Login to get valid JWT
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

  // 2. Test SLM Router directly through Gateway
  const analyzeRes = await fetch(`${gwBase}/api/v1/slm/analyze-code`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      category: "leetcode",
      filePath: "arrays/two-sum.ts",
      content: `export function twoSum(nums: number[], target: number): [number, number] {
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (nums[i] + nums[j] === target) return [i, j];
    }
  }
  throw new Error("No valid two-sum pair found");
}`,
    }),
  });
  assert.equal(analyzeRes.status, 200);
  const analyzeData = await analyzeRes.json();
  assert.equal(analyzeData.issueFound, true);
  assert.ok(analyzeData.patchedContent.includes("new Map"));
  assert.ok(analyzeData.lines.some((l) => l.type === "added"));

  // 3. List repos via Gateway -> github-maintainer
  const listRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.ok(listData.repos.length >= 4);

  // 4. Add a new repository and run scan
  const addRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      fullName: "ommaurya2580-beep/sample-js-kit",
      category: "javascript",
      branch: "main",
      commitPolicy: "direct-commit",
    }),
  });
  assert.equal(addRes.status, 201);
  const { repo: newRepo } = await addRes.json();

  const scanRes = await fetch(`${gwBase}/api/v1/github/repos/scan`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ repoId: newRepo.id }),
  });
  assert.equal(scanRes.status, 200);
  const scanData = await scanRes.json();
  assert.equal(scanData.scannedCount, 1);

  // 5. Approve & commit patch on the new repository
  const approveRes = await fetch(
    `${gwBase}/api/v1/github/repos/${newRepo.id}/approve`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    }
  );
  assert.equal(approveRes.status, 200);
  const approveData = await approveRes.json();
  assert.equal(approveData.repo.latestPatch.status, "pushed");

  // 6. Gateway Health Mesh shows auth-vault, github-maintainer, and ai-slm-router healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  for (const svcId of ["svc-auth", "svc-git", "svc-slm"]) {
    const svc = healthData.services.find((s) => s.id === svcId);
    assert.equal(svc.status, "healthy", `Expected ${svcId} to be healthy`);
  }
});

test("Vercel Serverless Handler: github-maintainer root & repos", async (t) => {
  const http = await import("node:http");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-vercel-"));
  process.env.VERCEL = "1";
  process.env.GITHUB_DATA_FILE = path.join(tempDir, "repos.json");

  const { default: handler } = await import(
    "../services/github-maintainer/dist/server.js"
  );

  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  t.after(async () => {
    delete process.env.VERCEL;
    delete process.env.GITHUB_DATA_FILE;
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const rootRes = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(rootRes.status, 200);
  const rootJson = await rootRes.json();
  assert.equal(rootJson.service, "github-maintainer");
  assert.equal(rootJson.status, "healthy");

  const reposRes = await fetch(`http://127.0.0.1:${port}/repos`);
  assert.equal(reposRes.status, 200);
  const reposJson = await reposRes.json();
  assert.ok(Array.isArray(reposJson.repos) && reposJson.repos.length >= 4);
});
