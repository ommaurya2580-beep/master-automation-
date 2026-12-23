import { LINKEDIN_CONFIG } from "./config.js";
import { StandaloneLinkedInStore } from "./store.js";
import { buildLinkedInApp, tickScheduledDiscovery } from "./app.js";

async function main() {
  const store = new StandaloneLinkedInStore();
  await store.init();
  const app = await buildLinkedInApp(store);
  await app.listen({ port: LINKEDIN_CONFIG.port, host: LINKEDIN_CONFIG.host });
  console.log(
    `[linkedin-auto-api] listening on http://${LINKEDIN_CONFIG.host}:${LINKEDIN_CONFIG.port} (storage=${store.storageMode})`
  );

  // Run scheduled IST Unstop discovery + extension queue wake every 60s
  const timer = setInterval(() => {
    void tickScheduledDiscovery(store).catch((err) => {
      console.error("[linkedin-auto-api] scheduler tick failed:", err);
    });
  }, 60_000);
  timer.unref?.();
}

main().catch((err) => {
  console.error("[linkedin-auto-api] startup failed:", err);
  process.exit(1);
});
