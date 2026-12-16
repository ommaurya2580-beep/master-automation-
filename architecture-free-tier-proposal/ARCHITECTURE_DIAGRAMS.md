# Complete Architecture Diagrams (As-Is vs Proposed Distributed Free-Tier)

> All diagrams strictly separate **Existing Verified Codebase (`As-Is`)** from **Proposed Target Components (`To-Be`)**.

---

## Diagram 1: Current As-Is Architecture

```mermaid
flowchart TB
  subgraph Clients["Existing Clients"]
    User["User Browser"]
    Ext["Chrome Extension (apps/extension)"]
  end

  subgraph Sched["Existing Cron Callers"]
    GHA1["GitHub Actions (cadence-scheduler.yml - 5 min)"]
    GHA2["GitHub Actions (daily-automation.yml - Daily 03:30 UTC)"]
    CronOrg["cron-job.org (External Poller - Status Unverified)"]
  end

  subgraph Vercel["Single Vercel Project: cadence-automation"]
    Web["Next.js Web (apps/web)"]
    GW["API Gateway (:8000)"]
    Auth["auth-vault (:8001)"]
    Git["github-maintainer (:8002)"]
    Mail["jobs-resume-mailer (:8003)"]
    Cop["apply-copilot-runner (:8004)"]
    SLM["ai-slm-router (:8005)"]
  end

  subgraph DB["Existing Database & SaaS"]
    Aiven[("Aiven PostgreSQL defaultdb (1 GB RAM / 20 Conns / 21 Tables + pdf_bytes BYTEA)")]
    Firebase["Firebase Auth"]
    APIs["GitHub API + Gmail API + Groq + Gemini + ATS Feeds"]
  end

  User --> Web --> GW
  User --> Firebase
  Ext --> GW
  GHA1 --> GW
  GHA2 --> GW
  CronOrg --> GW

  GW --> Auth
  GW --> Git
  GW --> Mail
  GW --> Cop
  GW --> SLM
  Git --> Auth
  Git --> SLM
  Mail --> Auth
  Mail --> SLM

  Auth -->|"Pool #1"| Aiven
  Git -->|"Pool #2"| Aiven
  Mail -->|"Pool #3 + BYTEA"| Aiven
  Cop -->|"Pool #4"| Aiven

  Git --> APIs
  Mail --> APIs
  SLM --> APIs
```

---

## Diagram 2: Current Architecture Problems

```mermaid
flowchart LR
  Cron5m["5-Min & External Crons"] -->|"Continuous Wakes"| ColdStart["Vercel 7-Service Cold Starts (4h Active CPU Limit)"]
  UIBoot["hydrateFromGateway() 15 Calls on Login"] -->|"~20 Lambda Hits"| ColdStart
  ColdStart --> SyncWork["Synchronous Loops & Heavy Crawls in HTTP Handlers"]

  Pools4["4 Independent pg.Pools (Direct Port 28760, No PgBouncer)"] -->|"Connection Multiplication"| AivenWarn["Aiven Free PG (20 Conns Max / 1 GB RAM)"]
  DDL["Runtime ensureSchema() DDL on Cold Start"] -->|"Catalog Locks"| AivenWarn
  SelectStar["SELECT * FROM managed_repos on Every Tick"] -->|"Large JSONB Transfer"| AivenWarn
  ByteaPDF["pdf_bytes BYTEA Inside PG"] -->|"RAM & 1 GB Disk Bloat"| AivenWarn
```

---

## Diagram 3: Proposed Complete Architecture (Target State)

```mermaid
flowchart TB
  Users["100+ Registered Users (Browser + Mobile)"] --> CF_Pages["Cloudflare Pages (Static Next.js Export + CDN)"]
  Ext["Chrome Extension (MV3)"] --> CF_DNS["Cloudflare DNS + SSL Proxy (api.yourdomain.com)"]
  Users --> Firebase["Firebase Auth (Signup, Login, Google Auth)"]

  CF_Pages -->|"HTTPS API Calls (Vercel Bypassed)"| CF_DNS

  subgraph EC2_01["AWS EC2-01 (API Gateway & Auth Node)"]
    Nginx["Nginx Reverse Proxy (:443 TLS -> :8000)"]
    Gateway["Fastify API Gateway (Firebase Verify + Circuit Breaker + Rate Limit)"]
    Vault["auth-vault (AES-256-GCM Token Vault)"]
  end

  subgraph RenderGrid["Four Render Free Web Services (Lightweight HTTP APIs + Monitoring)"]
    R1["Render 01: GitHub Maintainer API"]
    R2["Render 02: Jobs Resume Mailer API"]
    R3["Render 03: Apply Copilot API"]
    R4["Render 04: AI SLM Router API"]
  end

  subgraph EC2_02["AWS EC2-02 (Async Queue & Heavy Worker Node)"]
    Redis[("Redis 7 (appendonly persistence)")]
    Sched["Central Scheduler (Evaluates Due Slots)"]
    Producers["BullMQ Producers"]
    Workers["5 Consolidated Workers: GitHub, Discovery, Resume, AI, Email"]
  end

  subgraph EC2_03["AWS EC2-03 (Optional Overflow Node)"]
    OptNode["Disabled Initially (Enable only for OCR / Heavy Overflow)"]
  end

  subgraph Databases["Split Databases & Object Storage"]
    DB1[("Neon DB-01: Identity & Copilot (Pooled)")]
    DB2[("Neon DB-02: GitHub Maintainer (Pooled)")]
    DB3[("Aiven DB-03: Jobs, Contacts & Mail (<=12 Conns)")]
    R2Bucket[("Cloudflare R2 Private Bucket (10 GB Free PDFs)")]
  end

  CF_DNS --> Nginx --> Gateway
  Gateway --> Firebase
  Gateway --> Vault
  Gateway --> R1
  Gateway --> R2
  Gateway --> R3
  Gateway --> R4
  Gateway -->|"Rate Limit & Enqueue"| Redis

  R1 -->|"Enqueue Scans"| Producers
  R2 -->|"Presign URLs & Enqueue"| Producers
  R3 -->|"Enqueue Tasks"| Producers
  Sched --> Producers --> Redis --> Workers

  Vault --> DB1
  R3 --> DB1
  R1 --> DB2
  Workers --> DB2
  R2 --> DB3
  Workers --> DB3
  R2 --> R2Bucket
  Workers --> R2Bucket
  Workers --> Vault
  Workers -.->|"Overflow Only"| OptNode
```

---

## Diagram 4: AWS EC2 Distribution

```mermaid
flowchart TB
  subgraph AWS_EC2_01["AWS EC2-01 (t3.micro 2 vCPU / 1 GB RAM + 2 GB Swap)"]
    N_Proxy["Nginx (:443 Cloudflare Origin CA)"]
    G_Fastify["Fastify API Gateway (:8000)"]
    G_Auth["auth-vault (:8001)"]
    N_Proxy --> G_Fastify --> G_Auth
  end

  subgraph AWS_EC2_02["AWS EC2-02 (t3.micro 2 vCPU / 1 GB RAM + 2 GB Swap)"]
    R7[("Redis 7 AOF (:6379 Firewall-Locked)")]
    C_Sched["Central Scheduler"]
    W_Runner["Consolidated BullMQ Worker Runner (Bounded Concurrency)"]
    W_1["github-maintenance (conc: 2)"]
    W_2["job-discovery (conc: 2)"]
    W_3["resume-processing (conc: 1)"]
    W_4["ai-processing & copilot-tasks (conc: 3)"]
    W_5["email-outreach (conc: 2, rate limited)"]

    C_Sched --> R7
    R7 --> W_Runner
    W_Runner --> W_1
    W_Runner --> W_2
    W_Runner --> W_3
    W_Runner --> W_4
    W_Runner --> W_5
  end

  subgraph AWS_EC2_03["AWS EC2-03 (Optional - Not Provisioned Initially)"]
    FutureOCR["Heavy OCR / Additional Worker Overflow"]
  end

  AWS_EC2_01 <-->|"Private VPC / TLS-WireGuard Tunnel"| AWS_EC2_02
  AWS_EC2_02 -.->|"Optional Scale Out"| AWS_EC2_03
```

---

## Diagram 5: Four Render Services Distribution (+ Staging)

```mermaid
flowchart LR
  GW["EC2-01 Fastify Gateway"] -->|"HTTPS + x-internal-secret + x-user-id"| R1
  GW --> R2
  GW --> R3
  GW --> R4

  subgraph RenderFree["Four Separate Render Workspaces (512 MB RAM / ~0.1 vCPU / 750h Limit)"]
    R1["Render 01: GitHub API (Repo CRUD, Config, Enqueue Scans)"]
    R2["Render 02: Jobs API (Roles, Opportunities, Presigned R2 URLs, Enqueue)"]
    R3["Render 03: Apply Copilot API (Extension Pairing & Task Queue)"]
    R4["Render 04: AI Router API (Stateless Groq & Gemini HTTP Proxy)"]
    R5["Render 05: Staging & Integration Test Environment"]
  end

  R1 -->|"Pooled SSL"| DB2[("Neon DB-02")]
  R2 -->|"Capped max:3"| DB3[("Aiven DB-03")]
  R3 -->|"Pooled SSL"| DB1[("Neon DB-01")]
  R5 --> NeonStage[("Neon Staging Branch")]
  R1 -->|"Enqueue Only"| Redis[("EC2-02 Redis")]
  R2 -->|"Enqueue Only"| Redis
```

---

## Diagram 6: UptimeRobot Monitoring Architecture

```mermaid
flowchart TB
  subgraph UptimeRobot["UptimeRobot Free Plan (50 Monitors / Fixed 5-Min Interval)"]
    M1["Monitor 01 -> Render 01 /health"]
    M2["Monitor 02 -> Render 02 /health"]
    M3["Monitor 03 -> Render 03 /health"]
    M4["Monitor 04 -> Render 04 /health"]
    M5["Monitor 05 -> EC2-01 Gateway /health"]
  end

  M1 -->|"GET /health (Zero DB, Zero External APIs)"| H1["200 OK JSON"]
  M2 -->|"GET /health (Zero DB, Zero External APIs)"| H2["200 OK JSON"]
  M3 -->|"GET /health (Zero DB, Zero External APIs)"| H3["200 OK JSON"]
  M4 -->|"GET /health (Zero DB, No Ollama Probe)"| H4["200 OK JSON"]
  M5 -->|"GET /health"| H5["200 OK JSON"]

  UptimeRobot -->|"Downtime Detected -> Email Alert"| Owner["Admin Email Alert (Plus 750h Monthly Quota Caution)"]
```

---

## Diagram 7: Firebase Authentication Flow

```mermaid
sequenceDiagram
  autonumber
  participant Browser as Browser (Cloudflare Pages)
  participant FB as Firebase Auth (Spark Free)
  participant GW as EC2-01 Fastify Gateway
  participant FBAdmin as Firebase JWKS / Admin Verify
  participant Vault as auth-vault (EC2-01 + Neon DB-01)
  participant API as Render / Domain Backend API

  Browser->>FB: Email/Password or Google Sign-In
  FB-->>Browser: Firebase ID Token (RS256, 1h TTL + auto-refresh)
  Browser->>GW: Authorization Bearer <Firebase ID Token>
  GW->>FBAdmin: Verify RS256 signature, aud, iss, exp (and optional revocation)
  FBAdmin-->>GW: Canonical uid = payload.sub + email
  GW->>API: Forward request with x-user-id=<uid> + x-internal-secret
  API->>API: Validate x-internal-secret (reject if invalid/missing)
  opt Provider Credential Needed (GitHub / Gmail)
    API->>Vault: POST /vault/internal/decrypt (userId, credId, x-internal-secret)
    Vault-->>API: Decrypted OAuth / PAT secret
  end
  API-->>Browser: Tenant-isolated JSON Response
```

---

## Diagram 8: API Gateway & Microservice Communication

```mermaid
flowchart TB
  Client["Cloudflare CDN Edge"] --> Nginx["Nginx SSL (:443)"]
  Nginx --> ReqID["Gateway: Assign Request ID + Check Redis Rate Limit"]
  ReqID --> AuthCheck["Firebase ID Token Validation Middleware"]

  AuthCheck --> Breaker1["Timeout (15s) + Circuit Breaker -> GitHub API"]
  AuthCheck --> Breaker2["Timeout (15s) + Circuit Breaker -> Jobs API"]
  AuthCheck --> Breaker3["Timeout (10s) + Circuit Breaker -> Copilot API"]
  AuthCheck --> Breaker4["Timeout (30s) + Circuit Breaker -> AI Router"]
  AuthCheck --> LocalVault["Local Docker HTTP -> auth-vault (:8001)"]

  Breaker1 --> Render1["Render 01 (or Local EC2-01)"]
  Breaker2 --> Render2["Render 02 (or Local EC2-01)"]
  Breaker3 --> Render3["Render 03 (or Local EC2-01)"]
  Breaker4 --> Render4["Render 04 (or Local EC2-01)"]
```

---

## Diagram 9: Database Distribution

```mermaid
flowchart LR
  subgraph Services["API & Worker Clients"]
    Auth["auth-vault"]
    Cop["apply-copilot API"]
    GitAPI["github API"]
    GitW["github Worker"]
    JobsAPI["jobs-mail API"]
    MailW["discovery / resume / ai / email Workers (Shared Pool max:6)"]
  end

  subgraph DB1_Box["DB-01: Neon PostgreSQL Free (PgBouncer Pooled)"]
    T1["users, workspaces, workspace_members, vault_credentials, user_preferences, copilot_applications, copilot_pairing_tokens"]
  end

  subgraph DB2_Box["DB-02: Neon PostgreSQL Free (PgBouncer Pooled)"]
    T2["users (UID mirror), managed_repos (indexed enabled), automation_runs, patch_history"]
  end

  subgraph DB3_Box["DB-03: Aiven PostgreSQL (1 GB RAM / Max 20 Conns / Active <= 12)"]
    T3["users (mirror), role_profiles, resumes (metadata only - R2 key), parsed_profiles, role_resume_mapping, companies, internship_opportunities, contacts, contact_sources, suppression_list, discovery_runs, gmail_accounts, oauth_tokens, mail_automation_settings, mail_batches, email_drafts, mail_queue, mail_runs, audit_logs"]
  end

  Auth --> DB1_Box
  Cop --> DB1_Box
  GitAPI --> DB2_Box
  GitW --> DB2_Box
  JobsAPI --> DB3_Box
  MailW --> DB3_Box
```

---

## Diagram 10: Redis + BullMQ Architecture

```mermaid
flowchart TB
  subgraph Producers["Producers (EC2-02 Scheduler + Render/EC2 APIs)"]
    Sched["Central Scheduler (Cached Schedule Map -> Periodic DB Sync)"]
    APIs["API Enqueue Calls (POST /scan, /discover, /send, /presign-complete)"]
  end

  subgraph RedisEngine["Self-Hosted Redis 7 on EC2-02 (AOF Persistence, noeviction)"]
    Q1["Queue: github-maintenance"]
    Q2["Queue: job-discovery"]
    Q3["Queue: email-outreach"]
    Q4["Queue: resume-processing"]
    Q5["Queue: ai-processing"]
    Q6["Queue: copilot-tasks"]
    Locks["Distributed Locks + Per-User Daily Quotas + Gateway Rate Limits"]
    DLQ["Dead-Letter Audit Stream (Exhausted Retries)"]
  end

  Sched --> Q1
  Sched --> Q2
  Sched --> Q3
  APIs --> Q1
  APIs --> Q2
  APIs --> Q4
  APIs --> Q5
  APIs --> Q6

  Q1 & Q2 & Q3 & Q4 & Q5 & Q6 --> Workers["EC2-02 BullMQ Workers (Bounded Concurrency + Exponential Backoff)"]
  Workers -->|"On Terminal Failure"| DLQ
```

---

## Diagram 11: Background Worker Architecture

```mermaid
flowchart TB
  RedisQ["EC2-02 Redis BullMQ Queues"] --> ConsolidatedRunner["Consolidated Worker Process (SIGINT/SIGTERM Graceful Close)"]

  ConsolidatedRunner --> W1["GitHub Worker: claimAutoSlot -> auth-vault PAT -> Fetch Files -> Groq/Gemini -> Commit/PR -> Neon DB-02"]
  ConsolidatedRunner --> W2["Discovery Worker: SSRF Fetch -> ATS & Feeds -> Dedup -> Weighted Match -> MX Verify -> Aiven DB-03"]
  ConsolidatedRunner --> W3["Resume Worker: Fetch R2 PDF -> Security Check -> Extract Text/Links -> Groq/Gemini -> parsed_profiles (DB-03)"]
  ConsolidatedRunner --> W4["AI Worker: Template-Locked Prompt -> Groq Key Rotation / Gemini -> Fact Validator -> email_drafts (DB-03)"]
  ConsolidatedRunner --> W5["Email Worker: Mode Check -> Quota Lock -> 12 Pre-Send Checks -> R2 PDF + OAuth Refresh -> Gmail API -> mail_runs"]
```

---

## Diagram 12: PDF and Object Storage (Cloudflare R2 Flow)

```mermaid
sequenceDiagram
  autonumber
  participant User as Browser
  participant API as Jobs API (Render 02 / EC2-01)
  participant DB3 as Aiven DB-03
  participant R2 as Cloudflare R2 (Private Bucket)
  participant RW as EC2-02 Resume Worker
  participant EW as EC2-02 Email Worker

  User->>API: Request upload slot (fileName, sha256, sizeBytes <= 5 MB)
  API->>API: Verify Firebase UID + Generate short-lived R2 Presigned PUT URL
  API-->>User: Presigned PUT URL + resumeId
  User->>R2: Direct PUT PDF binary (0 MB RAM load on API!)
  User->>API: Notify upload complete
  API->>DB3: Save metadata in resumes (storage_driver='r2', storage_key)
  API->>RW: Enqueue resume-processing job
  RW->>R2: Download PDF bytes via signed internal GET
  RW->>RW: Malware dictionary check + Text/OCR extract + AI Parse
  RW->>DB3: Save parsed_profiles (verified_by_user=false)
  Note over EW,R2: Later during Email Dispatch:
  EW->>R2: Fetch strictly mapped Role PDF bytes
  EW->>EW: Attach to RFC 2822 MIME -> Gmail REST Send
```

---

## Diagram 13: Failure Recovery Architecture

```mermaid
flowchart TB
  Fault1["Render Free Sleeps / OOM Restarts"] --> Rec1["Gateway: 1x GET Retry + 30s Circuit Breaker + UptimeRobot Alert"]
  Fault2["EC2-02 Reboot / Worker Crash"] --> Rec2["Redis AOF Restores Queues + BullMQ Lock Expiry Reclaims Jobs"]
  Fault3["Gmail 401 Token Expired"] --> Rec3["Email Worker Forces OAuth2 Refresh -> Updates auth-vault (DB-01)"]
  Fault4["Gmail Ambiguous Timeout (ETIMEDOUT)"] --> Rec4["Mark delivery_unknown + Halt Auto-Retry (Zero Duplicate Emails!)"]
  Fault5["Groq Rate Limit (429)"] --> Rec5["Rotate Next GROQ_API_KEYS -> Fallback Gemini -> Fallback AST/Regex"]
  Fault6["DB-02 / DB-03 Outage"] --> Rec6["Other Domains Stay Online; BullMQ Exponential Backoff Retries; Daily R2 pg_dump"]
```

---

## Diagram 14: Complete Deployment Architecture

```mermaid
flowchart TB
  subgraph EdgeCDN["Cloudflare Global Edge"]
    Pages["Cloudflare Pages (apps/web Static Build)"]
    DNS["Cloudflare DNS + SSL Strict Proxy"]
    R2["Cloudflare R2 (Private Resumes & Backups)"]
  end

  subgraph AWSCloud["AWS Cloud (Compute)"]
    EC2_1["AWS EC2-01: Nginx + Fastify Gateway + Auth Vault"]
    EC2_2["AWS EC2-02: Redis 7 AOF + Scheduler + 5 Workers"]
  end

  subgraph RenderCloud["Render Cloud (Workspaces 01-05)"]
    R_01["Render 01: GitHub API"]
    R_02["Render 02: Jobs Mail API"]
    R_03["Render 03: Apply Copilot API"]
    R_04["Render 04: AI Router API"]
    R_05["Render 05: Staging"]
  end

  subgraph ManagedDB["Managed Cloud Databases"]
    N1[("Neon Project 1: Identity + Copilot")]
    N2[("Neon Project 2: GitHub")]
    A3[("Aiven PG: Jobs + Mail")]
  end

  subgraph SaaS["External Auth, Monitoring & APIs"]
    FB["Firebase Auth (Spark)"]
    UR["UptimeRobot (5-Min Monitors)"]
    Sentry["Sentry (Error Alerts)"]
    CloudAPIs["GitHub + Google Gmail + Groq + Gemini"]
  end

  Pages --> DNS --> EC2_1
  EC2_1 <--> EC2_2
  EC2_1 --> R_01 & R_02 & R_03 & R_04
  R_01 --> N2
  R_02 --> A3 & R2
  R_03 --> N1
  EC2_1 --> N1 & FB
  EC2_2 --> N1 & N2 & A3 & R2 & CloudAPIs
  UR --> R_01 & R_02 & R_03 & R_04 & EC2_1
  EC2_1 & EC2_2 & RenderCloud -.-> Sentry
```
