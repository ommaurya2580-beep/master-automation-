import { SLM_CONFIG } from "./config.ts";
import { buildSlmRouterApp } from "./app.ts";

const app = buildSlmRouterApp();

app.listen({ port: SLM_CONFIG.port, host: SLM_CONFIG.host }).then(() => {
  console.log(
    `[ai-slm-router] listening on http://${SLM_CONFIG.host}:${SLM_CONFIG.port}`
  );
});
