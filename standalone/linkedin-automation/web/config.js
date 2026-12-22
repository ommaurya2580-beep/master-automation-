// Production API URL is injected here before deploying to Cloudflare Pages.
window.__LINKEDIN_API_URL__ =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? "http://localhost:8100"
    : "";
