# AWS EC2 Distribution Plan (`EC2-01`, `EC2-02`, Optional `EC2-03`)

---

## 1. AWS Free Tier Eligibility & Cost Reality (Verified)

Before provisioning EC2 instances, check your AWS account's creation date (`AWS Billing Console -> Free Tier`):

1. **Accounts Created Before July 15, 2025 (Legacy 12-Month Model):**
   - Allowance: **750 total EC2 hours/month** across ALL running Free-Tier eligible instances (`t2.micro` or `t3.micro` — exact eligible type depends on AWS region, e.g., `ap-south-1` Mumbai uses `t2.micro` or `t3.micro` = `2 vCPU / 1 GB RAM` for `t3.micro` or `1 vCPU / 1 GB RAM` for `t2.micro`).
   - Storage: **30 GB total EBS (`gp2`/`gp3`)** + 2M I/Os across the account.
   - **Critical Math:** `1 instance 24x7` = 720–744 hrs (fits 750h). **`EC2-01 + EC2-02` simultaneously in ONE account** = `1,440–1,488 hrs/month` -> **exhausts 750h around day 15**, billing standard On-Demand EC2 rates + extra EBS/IPv4 fees afterward!
   - *(Also note: AWS introduced public IPv4 hourly charges (`$0.005/hr` per in-use public IPv4 beyond any free-tier inclusion or post-trial; check current Free Tier IPv4 credit in your AWS billing console — currently UNVERIFIED for your specific account).)*
2. **Accounts Created On or After July 15, 2025 (Credit Model):**
   - Up to **$200 Free Plan credits valid for 6 months**; every running EC2 instance, EBS volume, and network transfer deducts directly from the credit balance.

> **Actionable Check Required Before Phase 2:** Inspect your AWS account's exact Free Tier model, region (`ap-south-1` recommended for India/IST users), eligible instance type (`t3.micro` preferred for 2 vCPU vs `t2.micro` 1 vCPU), and remaining credits (**UNVERIFIED until checked by user**).

---

## 2. Node Allocation & Resource Budgeting

### `EC2-01` — API Infrastructure Node (Recommended: `t3.micro`, 2 vCPU / 1 GB RAM + 2 GB Swapfile, 15 GB EBS)

| Process | Role | Estimated Idle/Active RAM |
|---|---|---|
| Ubuntu LTS + OS + Docker Engine | Base host | ~180 MB |
| `nginx` (Reverse Proxy) | HTTPS termination (Cloudflare Origin CA cert), timeouts, compression | ~25 MB |
| `gateway` (`apps/gateway`, Fastify) | Firebase token validation, Redis rate limiting, request IDs, circuit breaker proxy to Render / workers | ~70–110 MB |
| `auth-vault` (`services/auth-vault`) | AES-256-GCM decrypt/encrypt, Neon DB-01 calls | ~65–95 MB |
| **Total on EC2-01 (with Render offloading APIs)** | Lightweight gateway + vault only | **~340–410 MB** (fits comfortably in 1 GB RAM + 2 GB swap) |
| **If Render APIs are consolidated onto EC2-01 too** | + GitHub, Jobs, Copilot, SLM routers (`--max-old-space-size=160` each) | **~650–800 MB** (requires 2 GB swapfile + careful concurrency tuning) |

**Mandatory Gateway Safeguards on EC2-01:**
- **Request ID Propagation:** Generate `x-request-id` UUID on every request; return in response headers and forward to Render/Auth Vault.
- **Timeouts:** Short connect/read timeouts (`3s` health, `10s–15s` standard CRUD/enqueue APIs; slightly longer only if calling cold Render wakeups cleanly).
- **Bounded Retries & Circuit Breakers:** Max `1` retry on idempotent `GET` 502/503 only (NEVER retry non-idempotent `POST /send`!). Open circuit breaker for 30s if a Render service fails 5 consecutive requests so Gateway doesn't pile up hanging sockets.
- **No Unnecessary Duplication:** Do NOT host a second copy of `apply-copilot-runner` on EC2-01 if Render 03 handles it (or vice versa — pick one canonical host).

---

### `EC2-02` — Async Queue & Worker Node (Recommended: `t3.micro`, 2 vCPU / 1 GB RAM + 2 GB Swapfile, 15 GB EBS)

| Process | Role | Concurrency (Initial Safe Cap) | Estimated RAM |
|---|---|---|---|
| Ubuntu LTS + OS + Docker | Base host | N/A | ~180 MB |
| `redis:7-alpine` (`--appendonly yes --maxmemory 180mb`) | Persistent BullMQ state, locks, rate limits, quotas | Single-threaded | ~50–180 MB |
| `central-scheduler` | Evaluates IST schedules in Neon DB-02 & Aiven DB-03 every 60s -> enqueues BullMQ jobs | 1 process | ~55 MB |
| `github-worker` | Processes `github-maintenance` queue (PAT decrypt, GitHub tree, AI patch, commit/PR) | Concurrency `2` | ~80–120 MB |
| `discovery-worker` | Processes `job-discovery` queue (ATS APIs, feeds, SSRF crawl, dedup, MX verify) | Concurrency `2` | ~90–140 MB |
| `resume-worker` | Processes `resume-processing` queue (R2 fetch, `pdf-parse`/Flate extract, SLM parse) | Concurrency `1` | ~90–160 MB (spikes on 5 MB PDFs) |
| `email-worker` | Processes `email-outreach` queue (12-check gate, R2 PDF fetch, OAuth refresh, Gmail API) | Concurrency `2` | ~75–110 MB |
| `ai-worker` | Processes `ai-processing` (P4 email drafts + fact check) & `copilot-tasks` | Concurrency `3` | ~65–95 MB |
| **Total on EC2-02** | Consolidated Worker Container + Redis + Scheduler *(Note: combining the 5 BullMQ worker processors inside 1–2 Node processes drastically lowers baseline Node V8 RAM from ~450 MB to ~150 MB!)* | Global cap `<= 5–8` concurrent jobs | **~450–650 MB** *(using unified BullMQ worker runner with per-queue concurrency!)* |

> **Architectural Engineering Tip for 1 GB RAM EC2-02:** Instead of spawning 5 separate OS Node.js containers (`5 × ~70 MB` V8 base overhead = 350 MB wasted before processing 1 job), run **1 consolidated BullMQ Worker Node process** hosting 6 logical queues (`github-maintenance`, `job-discovery`, `email-outreach`, `resume-processing`, `ai-processing`, `copilot-tasks`) with bounded concurrency per queue. This preserves full logical queue separation while saving ~250+ MB RAM on a 1 GB EC2!

---

### `EC2-03` — Optional Overflow Node

- **Status:** **DO NOT provision initially.**
- **When to enable later:** Only if metrics show EC2-02 CPU sustained `> 75%` or RAM swap thrashing due to concurrent OCR/Chromium scraping, or if you decide to run a self-hosted LLM/PaddleOCR Python service (`ai-slm-router` + OCR worker).
- **Cost impact:** Wait until workload telemetry proves EC2-02 saturation before paying for/adding a 3rd EC2 node.
