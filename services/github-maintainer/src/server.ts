import { GITHUB_CONFIG } from "./config.ts";
import { buildGitHubMaintainerApp } from "./app.ts";

const app = buildGitHubMaintainerApp();

app.listen({ port: GITHUB_CONFIG.port, host: GITHUB_CONFIG.host }).then(() => {
  console.log(
    `[github-maintainer] listening on http://${GITHUB_CONFIG.host}:${GITHUB_CONFIG.port}`
  );
});
