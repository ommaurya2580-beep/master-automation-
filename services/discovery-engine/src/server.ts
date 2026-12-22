import { DISCOVERY_CONFIG } from "./config.js";
import { DiscoveryStore } from "./store.js";
import { DiscoveryScheduler } from "./scheduler.js";
import { runDiscoveryConnectors } from "./connectors.js";
import { buildDiscoveryApp } from "./app.js";

async function main() {
  const store = new DiscoveryStore();
  await store.init();

  const scheduler = new DiscoveryScheduler({
    onDueRun: async (slotKey) => {
      const snapshots = await store.listSnapshots();
      const roles = Array.from(new Set(snapshots.map((s) => s.roleName)));
      const run = await store.createRun({
        userId: "system",
        triggerSource: `scheduler:${slotKey}`,
        queriesGenerated: roles.length,
      });
      const crs = await runDiscoveryConnectors({
        roles: roles.length > 0 ? roles : ["Backend Developer Intern", "AI ML Intern"],
        includePublicFeeds: true,
      });
      let cCount = 0;
      let oCount = 0;
      let dCount = 0;
      for (const cr of crs) {
        await store.recordSourceStatus({
          runId: run.id,
          sourceName: cr.sourceName,
          category: cr.category,
          status: cr.status,
          recordsFound: cr.recordsFound,
          errorMessage: cr.errorMessage,
          durationMs: cr.durationMs,
        });
        for (const rawJob of cr.jobs) {
          const r = await store.ingestOpportunity(rawJob);
          if (r.companyInserted) cCount++;
          if (r.inserted) oCount++;
          else dCount++;
        }
      }
      await store.finishRun(run.id, {
        companiesDiscovered: cCount,
        opportunitiesDiscovered: oCount,
        duplicatesMerged: dCount,
        status: "COMPLETED",
      });
    },
  });

  const app = await buildDiscoveryApp(store, { scheduler });
  await app.listen({ port: DISCOVERY_CONFIG.port, host: DISCOVERY_CONFIG.host });
  scheduler.start();
  console.log(
    `[cadence-discovery-engine] listening on http://${DISCOVERY_CONFIG.host}:${DISCOVERY_CONFIG.port} (storage=${store.storageMode}, scheduler=${scheduler.getStatus().enabled})`
  );
}

main().catch((err) => {
  console.error("[cadence-discovery-engine] startup failed:", err);
  process.exit(1);
});
