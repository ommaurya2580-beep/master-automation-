# Complete Visual Architecture Diagrams (As-Is)

All 8 diagrams below represent the **exact current implementation** verified in the codebase (`vercel.json`, `gateway/`, `services/*`, `apps/*`, `db/schema.sql`, `.github/workflows/*.yml`). Elements defined in local Docker only or not yet implemented in cloud runtime are explicitly labeled.

---

## Diagram 1: Complete System Architecture

```mermaid
flowchart TB
  subgraph Clients["Users & Client Layer"]
    User["User Browser"]
    ChromeExt["Chrome Extension (apps/extension MV3)"]
  end

  subgraph Schedulers["External Cron Triggers"]
    GHA5m["GitHub Actions (cadence-scheduler.yml - Every 5 Min)"]
    GHADaily["GitHub Actions (daily-automation.yml - Daily 03:30 UTC)"]
    CronOrg["cron-job.org Poller (External Config Unverified)"]
  end

  subgraph VercelProj["Single Vercel Project: cadence-automation (vercel.json)"]
    Web["Next.js Web App (apps/web - Routes /, /github, /internships, /copilot, /architecture)"]
    GW["API Gateway (:8000 - Firebase/HS256 Auth + Map Rate Limit + HTTP Proxy)"]

    subgraph Services["5 Internal Vercel Serverless Services"]
      Auth["auth-vault (:8001) - Users & AES-256-GCM Vault"]
      Git["github-maintainer (:8002) - Repos, IST Slots & GitHub Commits"]
      Mail["jobs-resume-mailer (:8003) - Gmail, PDF Vault, Discovery, Matcher, MX"]
      Cop["apply-copilot-runner (:8004) - Pairing Tokens & Form Queue"]
      SLM["ai-slm-router (:8005) - Groq Pool, Gemini, Ollama, AST"]
    end
  end

  subgraph DataInfra["Persistence Layer (Production)"]
    AivenPG[("Aiven PostgreSQL defaultdb (1 GB RAM / 20 Conns / 21 Tables + pdf_bytes BYTEA)")]
    NoRedis["No Active Redis / No BullMQ / No Active S3 (Local Docker / Code Adapters Only)"]
  end

  subgraph ExternalAPIs["External Third-Party Providers"]
    Firebase["Firebase Auth (Login + Google JWKS)"]
    GitHubAPI["GitHub OAuth & REST API"]
    GoogleGmail["Google OAuth2 & Gmail REST API / SMTP"]
    AISvcs["Groq API Keys + Gemini API + Optional Ollama"]
    JobSources["Greenhouse, Lever, Ashby, Remotive, Arbeitnow, RemoteOK, Career URLs, DNS MX"]
  end

  User -->|"HTTPS Page & Auth"| Web
  User -->|"Sign-in & ID Token"| Firebase
  Web -->|"/api/v1/* (15 parallel calls on load)"| GW
  ChromeExt -->|"/api/v1/copilot/extension/*"| GW
  GHA5m -->|"/api/v1/cron/tick"| GW
  GHADaily -->|"/api/v1/cron/daily"| GW
  CronOrg -->|"/api/v1/cron/tick"| GW

  GW --> Firebase
  GW --> Auth
  GW --> Git
  GW --> Mail
  GW --> Cop
  GW --> SLM

  Git --> Auth
  Git --> SLM
  Mail --> Auth
  Mail --> SLM

  Auth -->|"Pool #1 (max:1)"| AivenPG
  Git -->|"Pool #2 (max:1)"| AivenPG
  Mail -->|"Pool #3 (max:1 + BYTEA)"| AivenPG
  Cop -->|"Pool #4 (max:1)"| AivenPG

  Git --> GitHubAPI
  Mail --> GoogleGmail
  Mail --> JobSources
  SLM --> AISvcs
```

---

## Diagram 2: Actual Deployment Architecture

```mermaid
flowchart TB
  subgraph VercelCloud["Vercel Account (Project: cadence-automation, Node 26.x, SSO on Previews)"]
    V_Web["Service: web (Root: apps/web, Framework: nextjs)"]
    V_GW["Service: gateway (Root: gateway, Serverless Fastify)"]
    V_Auth["Service: auth-vault (Root: services/auth-vault, Serverless Fastify)"]
    V_Git["Service: github-maintainer (Root: services/github-maintainer, Serverless Fastify)"]
    V_Mail["Service: jobs-resume-mailer (Root: services/jobs-resume-mailer, Serverless Fastify)"]
    V_Cop["Service: apply-copilot-runner (Root: services/apply-copilot-runner, Serverless Fastify)"]
    V_SLM["Service: ai-slm-router (Root: services/ai-slm-router, Serverless Fastify)"]
  end

  subgraph AivenCloud["Aiven Cloud (External Managed PostgreSQL)"]
    AivenHost[("Host: pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760 - DB: defaultdb")]
  end

  subgraph LocalOnly["Local / Unverified External Environments (Not Active in Cloud Prod)"]
    LocalDocker["docker-compose.yml (postgres:16 + redis:7-alpine + 6 Service Containers)"]
    ExtCloud["AWS S3 Adapter (Inactive: STORAGE_DRIVER=pg)"]
    BrowserExt["Chrome Browser (Unpacked apps/extension - Store Status UNVERIFIED)"]
  end

  subgraph ThirdParty["Managed Cloud SaaS & CI"]
    GHActions["GitHub Actions (cadence-scheduler.yml & daily-automation.yml)"]
    FirebaseSaaS["Google Firebase Auth"]
    CloudAI["Groq Cloud & Google Gemini APIs"]
    MailSaaS["Google OAuth2 & Gmail REST API"]
    GitHubSaaS["GitHub.com OAuth & REST API"]
    PublicWeb["Public ATS & Job Feeds + DNS"]
  end

  V_Web -->|"Relative /api/*"| V_GW
  V_GW -->|"Vercel Service Bindings"| V_Auth
  V_GW -->|"Vercel Service Bindings"| V_Git
  V_GW -->|"Vercel Service Bindings"| V_Mail
  V_GW -->|"Vercel Service Bindings"| V_Cop
  V_GW -->|"Vercel Service Bindings"| V_SLM

  V_Auth -->|"Direct SSL TCP:28760"| AivenHost
  V_Git -->|"Direct SSL TCP:28760"| AivenHost
  V_Mail -->|"Direct SSL TCP:28760"| AivenHost
  V_Cop -->|"Direct SSL TCP:28760"| AivenHost

  GHActions -->|"HTTPS POST CRON_SECRET"| V_GW
  V_Web --> FirebaseSaaS
  V_GW --> FirebaseSaaS
  V_SLM --> CloudAI
  V_Mail --> MailSaaS
  V_Mail --> PublicWeb
  V_Git --> GitHubSaaS
```

---

## Diagram 3: API Request Flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (apps/web)
  participant F as Firebase Auth
  participant V as Vercel Edge Rewrite
  participant G as API Gateway (:8000)
  participant S as Target Microservice (:8001-8005)
  participant AV as auth-vault (:8001)
  participant DB as Aiven PostgreSQL
  participant EXT as External API (GitHub/Gmail/AI)

  B->>F: Sign in / Refresh ID Token
  F-->>B: Firebase RS256 ID Token
  B->>V: Request /api/v1/domain/action (Bearer Token)
  V->>G: Route to gateway serverless handler
  G->>G: Check IP in-memory rate limit (120 req/min)
  G->>G: Verify HS256 JWT or Firebase RS256 JWKS
  G->>S: Proxy HTTP + x-user-id + x-internal-secret
  S->>S: Verify x-internal-secret + ensureSchema() if cold start
  opt Needs user OAuth token (GitHub / Gmail)
    S->>AV: POST /vault/internal/decrypt (x-internal-secret)
    AV->>DB: SELECT encrypted_secret FROM vault_credentials
    DB-->>AV: AES-256-GCM JSON
    AV-->>S: Plaintext Token
  end
  S->>DB: Query / Mutate domain tables
  opt External API or AI call required
    S->>EXT: HTTPS call (GitHub, Gmail, ATS, Groq/Gemini)
    EXT-->>S: Response JSON / Delivery ID
  end
  S-->>G: JSON / PDF Response
  G-->>B: Final HTTP Response
```

---

## Diagram 4: Database Architecture (Pools, Database & Tables)

```mermaid
flowchart LR
  subgraph Services["4 Stateful Backend Services (Vercel max:1 Pool each)"]
    S_Auth["auth-vault (Pool #1 + ensureSchema)"]
    S_Git["github-maintainer (Pool #2 + ensureSchema)"]
    S_Mail["jobs-resume-mailer (Pool #3 + ensureSchema)"]
    S_Cop["apply-copilot-runner (Pool #4 + ensureSchema)"]
  end

  subgraph PG["Single Aiven PostgreSQL Instance: defaultdb (public schema, max_connections: 20, No PgBouncer)"]
    T_Shared["Shared Identity: users"]
    T_Vault["Vault: vault_credentials (encrypted_secret JSONB)"]
    T_Git["GitHub: managed_repos (sample_source TEXT, latest_patch JSONB), automation_runs"]
    T_Res["Resumes & Roles: resumes (pdf_bytes BYTEA), parsed_profiles (JSONB), role_profiles (pdf_bytes BYTEA), role_resume_mapping"]
    T_Jobs["Jobs & Contacts: companies, internship_opportunities (JSONB), contacts, contact_sources, suppression_list, discovery_runs"]
    T_Mail["Gmail & Audit: gmail_accounts, oauth_tokens, mail_automation_settings, mail_runs, audit_logs"]
    T_Cop["Copilot: copilot_applications (JSONB), copilot_pairing_tokens"]
  end

  S_Auth --> T_Shared
  S_Auth --> T_Vault
  S_Git --> T_Shared
  S_Git --> T_Git
  S_Mail --> T_Shared
  S_Mail --> T_Res
  S_Mail --> T_Jobs
  S_Mail --> T_Mail
  S_Cop --> T_Shared
  S_Cop --> T_Cop
```

---

## Diagram 5: Cron & Automation Architecture

```mermaid
flowchart TB
  subgraph ExternalTriggers["External Cron Callers"]
    C1["GitHub Actions: cadence-scheduler.yml (*/5 * * * *)"]
    C2["GitHub Actions: daily-automation.yml (30 3 * * *)"]
    C3["cron-job.org Job 9044261 (Unverified Live Cadence)"]
  end

  GW_Tick["gateway: GET/POST /api/v1/cron/tick (Verifies CRON_SECRET)"]
  GW_Daily["gateway: POST /api/v1/cron/daily (Verifies CRON_SECRET)"]

  GitTick["github-maintainer: POST /repos/cron-tick"]
  SQLAll["listAllEnabledRepos() -> SELECT * FROM managed_repos WHERE enabled = TRUE"]
  SlotCheck["getDueSlotForRepo() + atomic SQL claimAutoSlot()"]
  GitExec["executeRepoPipeline() -> auth-vault + GitHub files + ai-slm-router + Commit/PR + automation_runs"]

  VaultUsers["auth-vault: GET /vault/internal/users"]
  UserLoop["Sequential User Loop (for each uid in userIds)"]
  GitScan["github-maintainer: POST /repos/scan (scheduledOnly: true)"]
  JobDisc["jobs-resume-mailer: POST /discover"]
  MailBatch["jobs-resume-mailer: POST /send-batch (dailyCap: 15)"]

  C1 --> GW_Tick
  C3 --> GW_Tick
  GW_Tick --> GitTick --> SQLAll --> SlotCheck
  SlotCheck -->|"dueCount > 0"| GitExec
  SlotCheck -->|"dueCount == 0"| IdleEnd["Returns {ok: true, dueCount: 0}"]

  C2 --> GW_Daily
  GW_Daily --> VaultUsers --> UserLoop
  UserLoop --> GitScan
  UserLoop --> JobDisc
  UserLoop --> MailBatch
```

---

## Diagram 6: Authentication & OAuth Architecture

```mermaid
flowchart TB
  User["User Browser"]
  Firebase["Firebase Auth (Google / Email)"]
  WebApp["Next.js AppProvider (apps/web)"]
  GW["API Gateway preHandler"]
  AuthSvc["auth-vault (:8001)"]
  VaultDB[("users + vault_credentials (AES-256-GCM)")]

  subgraph OAuthFlows["Provider OAuth2 Flows"]
    GHOAuth["GitHub OAuth (github-maintainer /oauth/url -> callback)"]
    GMOAuth["Gmail OAuth2 (jobs-resume-mailer /oauth/url -> callback)"]
  end

  User -->|"Option 1: Firebase Sign-In"| Firebase -->|"ID Token"| WebApp
  User -->|"Option 2: Native Email/Pass"| WebApp -->|"/api/v1/auth/login or register"| GW --> AuthSvc --> VaultDB

  WebApp -->|"Bearer Token on /api/v1/*"| GW
  GW -->|"1. Try HS256 JWT (JWT_SECRET)"| GW
  GW -->|"2. Fallback: Verify Firebase RS256 JWKS"| Firebase
  GW -->|"Verified -> Injects x-user-id + x-internal-secret"| AuthSvc

  WebApp -->|"1. Request Signed State URL"| GHOAuth
  GHOAuth -->|"2. Exchange Code + Save cred-gh"| AuthSvc
  GHOAuth -->|"3. postMessage to opener"| WebApp

  WebApp -->|"1. Request Signed State URL (offline + consent)"| GMOAuth
  GMOAuth -->|"2. Exchange Code + Save cred-gmail + gmail_accounts/oauth_tokens"| AuthSvc
  GMOAuth -->|"3. Encrypted Blob in Vault"| VaultDB
  GMOAuth -->|"4. Origin-locked postMessage"| WebApp
```

---

## Diagram 7: Background Processing Architecture (Current vs Missing Queue Layer)

```mermaid
flowchart LR
  subgraph CurrentSync["Current Execution Path (Synchronous HTTP - No Worker Queue)"]
    HttpReq["HTTP Request / Cron Trigger"] --> Handler["Fastify Serverless Function"]
    Handler --> HeavyWork["External Crawl / PDF Parse / AI Call / GitHub Commit / Gmail Send"]
    HeavyWork --> DirectPG["Direct PostgreSQL Write (mail_runs / automation_runs / discovery_runs)"]
  end

  subgraph AbsentInfra["Defined in Plan / Compose Only (NOT Active in Production)"]
    ComposeRedis["docker-compose.yml redis:7-alpine (No code imports)"]
    NoBull["BullMQ Workers / DLQ / Rate-Limited Queue (Not Installed)"]
    NoWorker["Persistent 24x7 Worker Container (Not Deployed)"]
  end

  style AbsentInfra stroke-dasharray: 5 5
```

---

## Diagram 8: Complete Data Flow Architecture (User Input to Output)

```mermaid
flowchart LR
  Input["User Inputs: PDF Resume, Role Config, Repo Selection, Custom Rules, OAuth"] --> WebUI["Next.js Dashboard (apps/web)"]
  WebUI -->|"JSON + Base64 PDF"| GW["API Gateway (:8000)"]

  GW -->|"Auth & Secrets"| Vault["auth-vault -> AES-256-GCM -> vault_credentials"]
  GW -->|"PDF Upload & Validate"| PdfMod["jobs-resume-mailer/pdf-parser.ts"]
  PdfMod -->|"Text / Base64"| SLM["ai-slm-router (/parse-resume -> Groq/Gemini/Regex)"]
  SLM -->|"Structured JSON"| Verify["User Verification UI -> parsed_profiles + resumes (BYTEA)"]

  Verify -->|"Role-Resume Map"| RoleMap["role_resume_mapping + role_profiles"]
  GW -->|"/discover"| Crawler["ats-discovery + search-discovery (SSRF Guard)"]
  Crawler -->|"Raw Jobs"| DedupMatch["dedup.ts (SHA256+Trigram) + matching-engine.ts (35/25/15/10/5/10) + contact-verifier.ts (DNS MX)"]
  DedupMatch -->|"Scored Leads"| OppDB["internship_opportunities + companies + contacts"]

  OppDB -->|"Manual / Batch / Daily Cron"| Sender["mailer.ts (Check Suppression -> Decrypt Vault -> Refresh OAuth2 -> Build MIME + PDF)"]
  Sender -->|"Gmail REST API"| Inbox["Recruiter Inbox + mail_runs Telemetry"]

  GW -->|"/repos/scan or /cron/tick"| GitSvc["github-maintainer -> GitHub Tree/Files"]
  GitSvc -->|"Analyze Code"| SLM2["ai-slm-router (/analyze-code)"]
  SLM2 -->|"Verified Diff"| GitPush["GitHub Commit / Pull Request + automation_runs + managed_repos"]
```
