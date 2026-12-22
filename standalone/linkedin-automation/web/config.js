// Production API URL for Cloudflare Pages deployment.
window.__LINKEDIN_API_URL__ =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? "http://localhost:8100"
    : "https://linkedin-auto-api-9p2y.onrender.com";
