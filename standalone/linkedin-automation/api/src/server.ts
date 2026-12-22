import { LINKEDIN_CONFIG } from "./config.js";
import { StandaloneLinkedInStore } from "./store.js";
import { buildLinkedInApp } from "./app.js";

async function main() {
  const store = new StandaloneLinkedInStore();
  await store.init();
  const app = await buildLinkedInApp(store);
  await app.listen({ port: LINKEDIN_CONFIG.port, host: LINKEDIN_CONFIG.host });
  console.log(
    `[linkedin-auto-api] listening on http://${LINKEDIN_CONFIG.host}:${LINKEDIN_CONFIG.port} (storage=${store.storageMode})`
  );
}

main().catch((err) => {
  console.error("[linkedin-auto-api] startup failed:", err);
  process.exit(1);
});
