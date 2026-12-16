import { WORKER_CONFIG } from "./config.js";
import { buildWorkerRunnerApp } from "./app.js";

const { app, stopAll } = buildWorkerRunnerApp();

app.listen({ port: WORKER_CONFIG.port, host: WORKER_CONFIG.host }).then(() => {
  console.log(
    `[cadence-worker-runner] listening on http://${WORKER_CONFIG.host}:${WORKER_CONFIG.port}`
  );
});

async function handleSignal() {
  await stopAll();
  process.exit(0);
}

process.on("SIGINT", () => void handleSignal());
process.on("SIGTERM", () => void handleSignal());
