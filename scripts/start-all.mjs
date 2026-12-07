import { spawn } from "node:child_process";
import path from "node:path";

const rootDir = process.cwd();

const SERVICES = [
  { name: "auth-vault", cwd: "services/auth-vault", cmd: ["dist/server.js"] },
  { name: "ai-slm", cwd: "services/ai-slm-router", cmd: ["dist/server.js"] },
  { name: "github", cwd: "services/github-maintainer", cmd: ["dist/server.js"] },
  { name: "jobs-mail", cwd: "services/jobs-resume-mailer", cmd: ["dist/server.js"] },
  { name: "copilot", cwd: "services/apply-copilot-runner", cmd: ["dist/server.js"] },
  { name: "gateway", cwd: "gateway", cmd: ["dist/server.js"] },
  { name: "web", cwd: "apps/web", cmd: ["scripts/next-run.mjs", "start"] },
];

const children = [];

function startService(svc) {
  const child = spawn(process.execPath, svc.cmd, {
    cwd: path.join(rootDir, svc.cwd),
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.log(`[${svc.name}] ${line}`);
    }
  });

  child.stderr.on("data", (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.error(`[${svc.name}:err] ${line}`);
    }
  });

  child.on("exit", (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${svc.name}] exited with code ${code}`);
    }
  });

  children.push(child);
}

for (const svc of SERVICES) {
  startService(svc);
}

console.log(
  "[cadence] Started all 7 processes under 1 supervisor: http://localhost:3000 (Gateway :8000)"
);

function shutdown() {
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already exited child
    }
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
