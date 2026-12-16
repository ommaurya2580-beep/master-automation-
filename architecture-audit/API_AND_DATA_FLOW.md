# API & End-to-End Request Flows

All frontend requests target `getGatewayUrl()` in `apps/web/src/lib/api-client.ts:21-33`:
- In production without `NEXT_PUBLIC_GATEWAY_URL`, `getGatewayUrl()` returns `""` (relative origin `https://cadence-automation.vercel.app/api/v1/*`), which `vercel.json` rewrites to `gateway`.
- Internally, `gateway` validates auth (`gateway/src/app.ts:317-368`), rate-limits (`hits = new Map()`, 120 req/min/IP), attaches `x-user-id` + `x-internal-secret`, and proxies via HTTP `fetch()` to the target service binding.

---

## 1. User Registration
- **Trigger:** User submits Sign Up form (`mode === "register"`).
- **Source:** `apps/web/src/components/providers/app-provider.tsx:856-912`
- **Path A (Firebase Enabled — Active in `.env`):**
  - Browser calls Firebase SDK `createUserWithEmailAndPassword()` + `updateProfile()` (`apps/web/src/lib/firebase.ts:53-66`).
  - Browser receives Firebase ID Token directly from Google Identity Toolkit (no Gateway call during registration).
  - Subsequent `hydrateFromGateway()` calls `/api/v1/auth/verify` -> `gateway` verifies Firebase RS256 JWKS -> `auth-vault /auth/verify` calls `repo.ensureExternalUser()` -> `INSERT INTO users ... ON CONFLICT DO NOTHING`.
- **Path B (Gateway Native Auth fallback when Firebase disabled):**
  - Browser -> `POST /api/v1/auth/register` -> `gateway` (public prefix bypasses JWT check) -> `auth-vault POST /auth/register` -> `hashPassword()` (`scrypt`) -> `INSERT INTO users` -> issues HS256 `accessToken` (24h) + `refreshToken` (7d).

## 2. User Login
- **Trigger:** Email/Password Sign In or "Continue with Google" button.
- **Path A (Firebase Active):** `signInWithEmailAndPassword()` or `signInWithPopup(GoogleAuthProvider)` in `apps/web/src/lib/firebase.ts:45-75` -> receives Firebase ID Token -> triggers `subscribeFirebaseAuth` listener -> triggers `hydrateFromGateway()`.
- **Path B (Gateway Native):** `POST /api/v1/auth/login` -> `gateway` -> `auth-vault POST /auth/login` -> `SELECT * FROM users WHERE email = $1` -> `verifyPassword()` -> returns HS256 JWT + refreshToken.

## 3. JWT Authentication
- **Trigger:** Any protected `/api/v1/*` request (not in `PUBLIC_PREFIXES` at `gateway/src/app.ts:139-149`).
- **Flow:**
  1. `gateway` preHandler hook reads `Authorization: Bearer <token>`.
  2. First tries symmetric HS256 verification (`verifyHs256Jwt` using `JWT_SECRET`).
  3. On failure, if `FIREBASE_PROJECT_ID` is set, verifies RS256 Firebase ID token against cached Google x509 JWKS certificates (`verifyFirebaseIdToken`).
  4. Populates `req.authUser = { sub, email, name, role }` and injects `x-user-id`, `x-user-email`, `x-user-name`, `x-user-role`, `x-internal-secret` into downstream `fetch()` headers (`gateway/src/app.ts:215-221`).

## 4. Token Refresh
- **Firebase Mode:** Managed automatically client-side by Firebase SDK `onIdTokenChanged` (~every 55m, `app-provider.tsx:727-758`).
- **Gateway JWT Mode:** Explicit `POST /api/v1/auth/refresh` (public prefix) -> `auth-vault POST /auth/refresh` -> verifies `refreshToken` with `JWT_REFRESH_SECRET` -> `SELECT * FROM users WHERE id = $1` -> mints new 24h access token.

## 5. Dashboard Hydration
- **Trigger:** Login completion or page load/refresh with active Firebase session (`app-provider.tsx:746-749`).
- **Flow:** `hydrateFromGateway(token, userId)` restores cached UI from `localStorage` (if present), then executes **14 concurrent `Promise.allSettled` API calls + 1 background health probe** (`app-provider.tsx:612-721`):
  1. `GET /api/v1/auth/verify` -> `gateway` -> `auth-vault` (`users` upsert)
  2. `GET /api/v1/vault/credentials` -> `gateway` -> `auth-vault` (`vault_credentials`)
  3. `GET /api/v1/github/repos` -> `gateway` -> `github-maintainer` (`managed_repos`)
  4. `GET /api/v1/github/repos/runs` -> `gateway` -> `github-maintainer` (`automation_runs`)
  5. `GET /api/v1/jobs/resumes` -> `gateway` -> `jobs-resume-mailer` (`resumes`, `parsed_profiles`, `role_resume_mapping`)
  6. `GET /api/v1/jobs/roles` -> `gateway` -> `jobs-resume-mailer` (`role_profiles`)
  7. `GET /api/v1/jobs/opportunities` -> `gateway` -> `jobs-resume-mailer` (`internship_opportunities`)
  8. `GET /api/v1/jobs/discovery-runs` -> `gateway` -> `jobs-resume-mailer` (`discovery_runs`)
  9. `GET /api/v1/jobs/contacts` -> `gateway` -> `jobs-resume-mailer` (`contacts`, `contact_sources`, `companies`)
  10. `GET /api/v1/jobs/suppression` -> `gateway` -> `jobs-resume-mailer` (`suppression_list`)
  11. `GET /api/v1/mail/gmail/status` -> `gateway` -> `jobs-resume-mailer` (`gmail_accounts`, `oauth_tokens` + `auth-vault` `/decrypt`)
  12. `GET /api/v1/mail/settings` -> `gateway` -> `jobs-resume-mailer` (`mail_automation_settings`)
  13. `GET /api/v1/mail/runs` -> `gateway` -> `jobs-resume-mailer` (`mail_runs`)
  14. `GET /api/v1/copilot/applications` -> `gateway` -> `apply-copilot-runner` (`copilot_applications`)
  15. `GET /api/v1/gateway/health` -> `gateway` -> parallel `fetch(/health)` to **all 5 downstream services** (total ~20 backend invocations per hydration).

## 6. GitHub OAuth
- **Trigger:** User clicks "Connect GitHub" (`github/page.tsx` / `architecture/page.tsx`).
- **Flow:**
  1. `GET /api/v1/github/oauth/url?redirectUri=...` -> `gateway` -> `github-maintainer /oauth/url` -> signs HMAC OAuth `state` containing `userId`, returns `https://github.com/login/oauth/authorize?...`.
  2. Browser opens popup -> user authorizes on GitHub -> GitHub redirects to `GET /api/v1/github/oauth/callback?code=...&state=...` (public route in `gateway`).
  3. `github-maintainer /oauth/callback` verifies HMAC `state`, exchanges `code` at `https://github.com/login/oauth/access_token`, fetches `https://api.github.com/user`, calls `auth-vault POST /vault/internal/upsert-oauth` (encrypts PAT under `cred-gh` with AES-256-GCM into `vault_credentials`), returns HTML executing `window.opener.postMessage({ type: 'cadence-oauth', provider: 'github' }, '*')`.

## 7. Repository Management
- **Trigger:** "Import My Repos", "+ Add Repo", Toggle Switch, Delete, or "Apply Settings to All".
- **Flow:**
  - `GET /api/v1/github/remote-repos` -> `github-maintainer` calls `auth-vault /vault/internal/decrypt` (`cred-gh`) -> calls `api.github.com/user/repos`.
  - `POST /api/v1/github/repos`, `PATCH /repos/:id`, `DELETE /repos/:id`, `POST /repos/bulk-update` -> `github-maintainer` reads/writes `managed_repos` in PostgreSQL and returns updated repo list.

## 8. GitHub Automated Maintenance
- **Trigger:** Manual "Run Scan Now" (`POST /api/v1/github/repos/scan`) OR Cron Tick (`POST/GET /api/v1/cron/tick`).
- **Flow:**
  1. `github-maintainer` fetches enabled repo(s) from `managed_repos`.
  2. For scheduled runs, checks IST slots (`getDueSlotForRepo`) and executes atomic slot lock (`claimAutoSlot`: `UPDATE managed_repos SET last_auto_slot = $3 WHERE ... AND COALESCE(last_auto_slot,'') <> $3`).
  3. Decrypts `cred-gh` from `auth-vault`.
  4. Fetches repo file tree & candidate file contents via `api.github.com` (`fetchRepoCandidateFiles`).
  5. Calls `ai-slm-router POST /analyze-code` (`ai-slm-router` calls Groq key pool -> Gemini -> Ollama -> AST rule fallback).
  6. Commits file change or opens PR via GitHub Contents / Pulls API (`commitOrOpenPrOnGitHub`).
  7. Updates `managed_repos` (`latest_patch`, `last_commit_sha`, `commits_this_week`) and inserts row into `automation_runs`.

## 9. Job Discovery
- **Trigger:** User clicks "Crawl Platforms & Build List" (`POST /api/v1/jobs/discover`) or `/api/v1/cron/daily`.
- **Flow:**
  1. `jobs-resume-mailer POST /discover` loads user's `role_profiles`, `internship_opportunities` (`existingHashes`), and `suppression_list`.
  2. `runAutonomousDiscoveryPipeline()` runs:
     - Public ATS boards (`Greenhouse`, `Lever`, `Ashby`) from `PUBLIC_ATS_SEEDS` + optional request `atsTargets`.
     - Permitted feeds (`Remotive`, `Arbeitnow`, `RemoteOK`).
     - Optional Serper search API + official career URL crawl (`safePublicFetch` enforces SSRF IP & domain validation).
  3. `dedup.ts` normalizes company name/domain, canonicalizes URLs, computes SHA256 `job_hash`, removes duplicates (exact hash & trigram similarity `>= 0.72`).
  4. `matching-engine.ts` runs eligibility hard gate + weighted 6-factor score (`Skills 35%`, `Role 25%`, `Experience 15%`, `Education 10%`, `Location 5%`, `Projects 10%`) against user's roles.
  5. `contact-verifier.ts` extracts public recruiter emails from job descriptions/career pages (never guesses patterns) and runs DNS MX check.
  6. Persists normalized `companies`, `contacts`, `contact_sources`, `internship_opportunities`, and `discovery_runs` in PostgreSQL; requests draft email copy from `ai-slm-router /generate-email`.

## 10 & 11. Resume Upload & Processing
- **Trigger:** User selects PDF (max 5 MB) in Internships & Mail -> client encodes base64 -> `POST /api/v1/jobs/resumes/upload` (or `/roles/:id/resume`).
- **Flow (`jobs-resume-mailer`):**
  1. `validatePdfBuffer()` checks `%PDF-` header, size `<= 5 MB`, and `STRICT_DANGEROUS_PDF_REGEXES` (`/JavaScript`, `/JS`, `/Launch`, `/RichMedia`, `/EmbeddedFile`, `/SubmitForm`, `/ImportData`) outside binary streams; allows benign viewer `/OpenAction`.
  2. `extractStructuredProfileHybrid()` extracts text (`pdf-parse` + Flate stream fallback) and PDF URI annotations, classifies `pdfType` (`text` vs `scanned`), sends cleaned text or PDF base64 to `ai-slm-router POST /parse-resume` (Groq/Gemini/regex merge).
  3. `saveNormalizedResume()` stores `pdf_bytes BYTEA` via `storage.ts` into PostgreSQL `resumes` (`pdf_bytes`), creates `parsed_profiles` (`verified_by_user = FALSE`, `confidence_score`), logs `audit_logs` (`resume.uploaded`).
  4. User edits/confirms extracted fields -> `PATCH /api/v1/jobs/resumes/:id/verify-profile` sets `verified_by_user = TRUE`, `verified_at = NOW()`.

## 12. Gmail OAuth
- **Trigger:** User clicks "Connect Gmail (Google OAuth2)".
- **Flow (`jobs-resume-mailer`):**
  1. `GET /api/v1/mail/oauth/url?redirectUri=...` validates `redirectUri` host (`isAllowedOAuthRedirectUri`), signs HMAC `state`, returns Google OAuth URL requesting `gmail.send` + `userinfo.email` + `access_type=offline&prompt=consent`.
  2. Google redirects to `/api/v1/mail/oauth/callback` (public gateway prefix) -> exchanges `code` at `oauth2.googleapis.com/token` -> fetches Google email from `googleapis.com/oauth2/v2/userinfo`.
  3. Calls `auth-vault POST /vault/internal/upsert-oauth` (encrypts `{ type: "oauth2", email, accessToken, refreshToken, expiresAt, scopes }` as `cred-gmail` in `vault_credentials`).
  4. Upserts `gmail_accounts`, `oauth_tokens`, and `audit_logs` in `jobs-resume-mailer` DB; returns HTML sending verified origin `postMessage`.

## 13. Automated Email Sending
- **Trigger:** Manual "Send" (`POST /api/v1/mail/send/:id`), "Send Daily Batch" (`POST /api/v1/mail/send-batch`), or `POST /api/v1/cron/daily`.
- **Flow (`handleSendSingle` in `jobs-resume-mailer`):**
  1. Verifies opportunity has public `recipientEmail`.
  2. Checks `suppression_list` for recipient email or domain match.
  3. Resolves strictly mapped `roleProfile` + loads PDF bytes from `resumes`/`role_profiles` (`storage.ts`).
  4. `fetchMailAuth()` decrypts `cred-gmail` from `auth-vault`.
  5. If OAuth2 token expired (within 90s buffer), `ensureFreshOAuthAccessToken()` calls `oauth2.googleapis.com/token` (`refresh_token` grant), re-encrypts updated token into `auth-vault`, and updates `oauth_tokens`/`gmail_accounts`. If `invalid_grant`, marks `gmail_accounts.status = 'revoked'`.
  6. `buildRawMimeMessage()` constructs RFC 2822 MIME + base64 PDF attachment + `X-Cadence-Idempotency-Key` header via `nodemailer` stream transport.
  7. Calls `https://gmail.googleapis.com/gmail/v1/users/me/messages/send` (or falls back to SMTP transporter if user connected App Password).
  8. Updates `internship_opportunities.mail_status = 'sent'` and records `mail_runs` (`message_id`, `gmail_thread_id`, `status`).

## 14. Apply Copilot Chrome Extension
- **Trigger:** User generates pairing token on `/copilot` (`POST /api/v1/copilot/pair-token`) and saves Deployment URL + token in extension `popup.html`.
- **Flow (`apps/extension` <-> `apply-copilot-runner`):**
  1. `popup.js` polls `GET /api/v1/copilot/extension/queue` with `X-Pairing-Token`.
  2. `gateway` treats `/api/v1/copilot/extension/` as public prefix and forwards `x-pairing-token` header (`gateway/src/app.ts:222-225`).
  3. `apply-copilot-runner` resolves `user_id` from `copilot_pairing_tokens` and returns `status = 'queued'` applications.
  4. On LinkedIn/Unstop pages, `content.js` checks DOM for verification/CAPTCHA phrases/iframes; if found, posts `POST /api/v1/copilot/extension/report` with `{ appId: "app-201", status: "paused-captcha", ... }` (note hardcoded ID `"app-201"` in `apps/extension/content.js:39`).

## 15. AI Requests
- **Trigger:** Code scan (`/repos/scan`, `/repos/cron-tick`), Resume upload (`/resumes/upload`), or Job discovery (`/discover`).
- **Flow (`ai-slm-router`):**
  1. **Code Analysis (`/analyze-code`):** Tries local Ollama (if `OLLAMA_URL` set / not skipped on Vercel) -> Groq Key Pool (`GROQ_API_KEYS` rotation across `SLM_CONFIG.groqModel`) -> Gemini Key Pool (`SLM_CONFIG.geminiModel`) -> Deterministic local AST rule engine fallback.
  2. **Resume Parsing (`/parse-resume`):** Uses Groq/Gemini/local regex fallback depending on configured keys and `pdfType`.
  3. **Email Drafting (`/generate-email`):** Currently returns a deterministic template pitch (`services/ai-slm-router/src/app.ts:127-142`) embedding company, role, JD snippet, and resume filename (Phase P4 LLM personalization is paused).

## 16. Scheduled Cron Execution
- **Trigger A:** `.github/workflows/cadence-scheduler.yml` (every 5m) or external caller hits `GET/POST /api/v1/cron/tick` -> `gateway` checks `CRON_SECRET` -> calls `github-maintainer POST /repos/cron-tick` -> scans `listAllEnabledRepos()`, checks IST slots, runs `executeRepoPipeline()` for due repos.
- **Trigger B:** `.github/workflows/daily-automation.yml` (daily 03:30 UTC) hits `POST /api/v1/cron/daily` -> `gateway` checks `CRON_SECRET` -> fetches all userIds from `auth-vault /vault/internal/users` -> sequentially loops per user calling `github-maintainer /repos/scan`, `jobs-resume-mailer /discover`, and `jobs-resume-mailer /send-batch`.
