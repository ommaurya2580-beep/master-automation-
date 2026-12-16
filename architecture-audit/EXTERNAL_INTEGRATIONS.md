# External Integrations & Third-Party APIs

Zero credentials, secrets, or tokens are printed in this document. Only environment variable names, endpoint domains, auth methods, and data flows are recorded.

---

## 1. External Provider Inventory

| Provider | Used By | Purpose | Authentication Mechanism | Sync vs Async Behavior | Code Evidence |
|---|---|---|---|---|---|
| **Firebase Authentication** | `apps/web`, `gateway` | User sign-up, login, Google Sign-In, ID token verification | Web: Firebase Public Config (`NEXT_PUBLIC_FIREBASE_*`); Gateway: Google public x509 JWKS cert (`FIREBASE_PROJECT_ID`) | Synchronous on UI login & every Gateway protected request (JWKS cached in-memory) | `apps/web/src/lib/firebase.ts`, `gateway/src/app.ts` (`verifyFirebaseIdToken`) |
| **Aiven Cloud PostgreSQL** | `auth-vault`, `github-maintainer`, `jobs-resume-mailer`, `apply-copilot-runner` | Primary persistent relational store (`defaultdb`) | `DATABASE_URL` + TLS (`DATABASE_CA_CERT` or `rejectUnauthorized: false`) | Synchronous SQL queries inside HTTP request handlers (`pg.Pool`) | `services/*/src/pg-store.ts`, `.env` (`pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com`) |
| **GitHub OAuth & REST API** | `github-maintainer` | Authorize user GitHub account, list repos, fetch tree/files, commit patches or open PRs | OAuth2 Web App (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`); per-user token encrypted as `cred-gh` in `auth-vault` | Synchronous HTTP `fetch()` inside `/remote-repos`, `/repos/scan`, `/repos/cron-tick` | `services/github-maintainer/src/app.ts:235-349`, `github-client.ts` |
| **Google OAuth2 & Gmail API** | `jobs-resume-mailer` | Authorize sender Gmail (`gmail.send`, `userinfo.email`), refresh tokens, send RFC2822 MIME + PDF email | Google OAuth2 (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`); encrypted `cred-gmail` in `auth-vault`; optional App Password SMTP | Synchronous HTTP `fetch()` to `gmail.googleapis.com` / `oauth2.googleapis.com` or `nodemailer` SMTP inside `/send/*` & `/send-batch` | `services/jobs-resume-mailer/src/app.ts:170-360`, `mailer.ts` |
| **Groq Cloud API** | `ai-slm-router` | Primary fast LLM inference for code patching & resume parsing | Bearer API keys rotated from `GROQ_API_KEY` + `GROQ_API_KEYS` | Synchronous HTTP `fetch()` inside `/analyze-code` & `/parse-resume` | `services/ai-slm-router/src/config.ts`, `analyzer.ts`, `resume-parser.ts` |
| **Google Gemini API** | `ai-slm-router` | Secondary cloud AI fallback when Groq unavailable/rate-limited | API Key (`GEMINI_API_KEY` / `GEMINI_API_KEYS`) | Synchronous HTTP `fetch()` | `services/ai-slm-router/src/config.ts`, `analyzer.ts`, `resume-parser.ts` |
| **Local Ollama** | `ai-slm-router` | Optional self-hosted/local model inference (`qwen2.5-coder:7b`) | None (`OLLAMA_URL`, skipped on Vercel unless explicitly set) | Synchronous HTTP `fetch()` (500ms health probe timeout) | `services/ai-slm-router/src/app.ts:11-26` |
| **Greenhouse / Lever / Ashby / Workable** | `jobs-resume-mailer` | Public ATS job board discovery via curated `PUBLIC_ATS_SEEDS` + detected company boards | Unauthenticated public JSON APIs | Synchronous parallel fetches inside `POST /discover` | `services/jobs-resume-mailer/src/ats-discovery.ts` |
| **Remotive / Arbeitnow / RemoteOK** | `jobs-resume-mailer` | Permitted public startup/remote job feeds | Unauthenticated public JSON/RSS APIs (`safePublicFetch`) | Synchronous parallel fetches inside `POST /discover` | `services/jobs-resume-mailer/src/search-discovery.ts` |
| **Company Career Pages & Serper** | `jobs-resume-mailer` | Crawling public `/careers` pages for openings & public HR emails; optional Google search discovery (`SERPER_API_KEY`) | Public HTTP (`safePublicFetch` SSRF guard); `X-API-KEY` if `SERPER_API_KEY` set | Synchronous bounded HTTP fetches inside `POST /discover` | `services/jobs-resume-mailer/src/crawler.ts`, `search-discovery.ts`, `security-net.ts` |
| **DNS MX Resolver** | `jobs-resume-mailer` | Verify domain DNS validity & MX records for extracted contact emails | OS/Node DNS (`node:dns/promises`) | Synchronous DNS query per contact inside `/discover` & `/contacts/:id/verify` | `services/jobs-resume-mailer/src/contact-verifier.ts` |
| **AWS S3 (Inactive Adapter)** | `jobs-resume-mailer` | Optional external binary storage for resume PDFs | SigV4 HMAC (`STORAGE_DRIVER=s3`, `S3_BUCKET`, `AWS_*`) | Inactive in current config (falls back to PG `BYTEA`) | `services/jobs-resume-mailer/src/storage.ts:15-95` |

---

## 2. Security Controls Observed Across External Integrations

1. **Token Encryption at Rest:** Both `cred-gh` (GitHub OAuth/PAT) and `cred-gmail` (Google OAuth2 tokens or SMTP credentials) are encrypted by `auth-vault` using AES-256-GCM (`VAULT_MASTER_KEY` SHA-256 digest -> random IV + ciphertext + auth tag in `vault_credentials.encrypted_secret`).
2. **OAuth State Signing & Redirect Validation:** `github-maintainer` and `jobs-resume-mailer` sign OAuth `state` parameters with HMAC (`INTERNAL_MESH_SECRET`); `jobs-resume-mailer` additionally validates `redirectUri` hostnames (`isAllowedOAuthRedirectUri`) and locks `postMessage` target origin to `window.location.origin`.
3. **SSRF Protection:** `services/jobs-resume-mailer/src/security-net.ts` blocks non-HTTP(S) schemes, URL credentials, `.local`/`.internal`/`localhost`, RFC1918/loopback/link-local/cloud metadata (`169.254.169.254`) IPs both pre-fetch and post-DNS resolution, and re-validates HTTP redirects.
4. **PDF Active Content Validation:** `services/jobs-resume-mailer/src/pdf-parser.ts` strips binary stream payloads and rejects PDFs containing `/JavaScript`, `/JS`, `/Launch`, `/RichMedia`, `/EmbeddedFile`, `/SubmitForm`, or `/ImportData`.
5. **No Live Async Webhook / Queue Integration:** Every external API call currently happens inside the caller's HTTP request/cron lifecycle without decoupling via message queues.
