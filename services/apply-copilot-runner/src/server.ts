import { COPILOT_CONFIG } from "./config.ts";
import { buildCopilotApp } from "./app.ts";

const app = buildCopilotApp();

app.listen({ port: COPILOT_CONFIG.port, host: COPILOT_CONFIG.host }).then(() => {
  console.log(
    `[apply-copilot-runner] listening on http://${COPILOT_CONFIG.host}:${COPILOT_CONFIG.port}`
  );
});
