# Multi-User Capacity & Load-Testing Plan

> **Honest Engineering Disclaimer:** Registered users != simultaneous active requests. Exact concurrent-user throughput cannot be guaranteed from paper estimates alone — realistic capacity limits are projected below and paired with a concrete pre-cutover load-testing plan (Phase 12).

---

## 1. Registered vs Active Concurrent Users Reality

For an automation platform like Cadence with **100 registered users**:
- Typically **5%–15% (5–15 users)** interact with the dashboard at any single moment, while **60%–90%** rely on scheduled background automation (e.g., 09:00 AM / 09:30 AM IST peaks).
- Therefore, **burst concurrency happens at two times**:
  1. **User Interactive Login / Hydration** (`10–25+` simultaneous active users if all open dashboard after an email/cron alert).
  2. **IST Morning Schedule Spike (`09:00` / `09:30` IST)** when dozens of users share the same default schedule slot (`["09:00"]` / `["09:30"]`).

---

## 2. Per-Layer Capacity Evaluation (10, 25, 50, 100 Concurrent Requests)

### A. Four Render Free Web Services (`512 MB RAM`, `~0.1 vCPU` each)

| Concurrent Active Users | Render 01 (`GitHub API`) | Render 02 (`Jobs API`) | Render 03 (`Copilot API`) | Render 04 (`AI Router`) | Bottleneck Assessment |
|---|---|---|---|---|---|
| **10 Concurrent** | Est. ~90 MB RAM, ~0.04 CPU, <200ms (if warm) | Est. ~110 MB RAM, ~0.05 CPU (Metadata + R2 Presign) | Est. ~80 MB RAM, ~0.02 CPU | Est. ~75 MB RAM, I/O bound waiting on Groq/Gemini | **Workable if warm**; 50s spike if any service slept |
| **25 Concurrent** | Est. ~130 MB RAM, queuing if DB slow | Est. ~160 MB RAM; **FAILS if PDF uploads aren't offloaded to R2 presign!** | Est. ~110 MB RAM | Est. ~100 MB RAM; watch Node fetch socket pool | **0.1 vCPU saturation risk** during TLS/JSON spikes |
| **50 Concurrent** | High tail latency (`>1–3s`) due to `0.1 vCPU` single-thread sharing | Risk of `502` timeout if Aiven DB-03 saturates | Acceptable if queue ops are light | Groq rate limits hit before Render CPU if un-queued | **Error rate rises** unless Gateway applies caching & concurrency queue |
| **100 Concurrent (Simultaneous HTTP)** | **Likely Exceeds `0.1 vCPU` CPU throttling** | **Likely Exhausts Aiven DB connections / `0.1 vCPU`** | High p95 latency | Concurrent upstream sockets & response buffering spikes RAM | **Cannot guarantee 100 truly simultaneous HTTP requests on `0.1 vCPU` Free tier without load tests + CDN caching** |

### B. AWS EC2 Infrastructure (`EC2-01` & `EC2-02`, `t3.micro` 2 vCPU / 1 GB RAM + 2 GB Swap)

- **`EC2-01` (Nginx + Gateway + Auth Vault):** `2 vCPU` handles Firebase JWKS verification & HTTP proxying comfortably at **10–50 concurrent users** (~150–350 MB RAM total if only Gateway + Auth Vault run here). At **100 simultaneous logins**, initial RS256 JWKS signature verification CPU spikes; horizontal limit is `1 GB RAM` + downstream Render/DB wait sockets.
- **`EC2-02` (Redis + Central Scheduler + Consolidated Workers):**
  - Queue throughput does **NOT** stall HTTP requests because BullMQ decouples spikes cleanly (`Central Scheduler` jitter/staggers 09:00 IST jobs over a 5–10 minute window rather than launching 100 crawls in second 0!).
  - With safe initial concurrency (`github: 2`, `discovery: 2`, `resume: 1`, `ai: 3`, `email: 2`), `EC2-02` consumes ~450–650 MB RAM + `<250 MB` Redis, handling **100+ registered users smoothly** asynchronously (`100 users × 15 mails/day = 1,500 mails/day` spread at 1 mail every 5–10s across worker capacity!).

### C. Databases (`Neon DB-01`, `Neon DB-02`, `Aiven DB-03`)

- **Neon DB-01 & DB-02:** Built-in PgBouncer (`10,000` pooled connections) easily handles 100 concurrent clients; monitor **100 CU-hours/month** compute limit (`0.25 CU` active continuously consumes ~180 CU-hours/mo! **WATCH OUT:** Because Neon scales to zero only when completely idle for 5 min, a 60s Central Scheduler querying Neon DB-02 every 1 minute keeps DB-02 awake 24x7 -> `720h × 0.25 CU = 180 CU-hours/mo`, which **EXCEEDS Neon Free's 100 CU-hours/month allowance!!**).
  - **CRITICAL SCHEDULE OPTIMIZATION DISCOVERED HERE:** Run Central Scheduler against Neon DB-02 only **every 10–15 minutes** (or keep schedule trigger map cached in **EC2-02 Redis** and query Neon only when a repo slot is actually due or modified!) so Neon DB-02 scales to zero at night and stays well under **100 CU-hours/month**!
- **Aiven DB-03 (`20` max conns, `1 GB RAM`):** With R2 offloading PDFs and strict pool caps (`API max: 3 + Worker max: 6 + Scheduler max: 2 = 11 total`), 100 registered users fit comfortably as long as `email-worker` runs sequentially/bounded concurrency.

---

## 3. Pre-Production Load Testing Strategy (Phase 12)

Before claiming production readiness, execute staged `k6` / `autocannon` tests against **Render 05 Staging + EC2 Staging**:
1. **Stage 1 (10 VUs, 3 min):** Baseline `GET /api/v1/jobs/opportunities`, `GET /api/v1/github/repos`, measure p95 `< 400ms`, zero `5xx`.
2. **Stage 2 (25 VUs, 5 min):** Mixed read + `POST /discover` enqueue + R2 presigned URL flow -> monitor Render 512 MB RAM graph, Aiven active connection count (`SELECT count(*) FROM pg_stat_activity`), and EC2-02 Redis latency.
3. **Stage 3 (50 -> 100 VU Burst Spike, 3 min):** Simulate 100 users logging in + dashboard hydration simultaneously (`Firebase verify` -> `Gateway` -> `Render` -> `DB`). Verify circuit breakers trip gracefully instead of OOM-crashing Render or exhausting Aiven connections.
4. **Chaos Tests:** Kill `EC2-02` container mid-job (`SIGKILL`) -> verify BullMQ stalled-job recovery; temporarily pause a Render service -> verify Gateway circuit breaker & retry behavior without duplicate sends.
