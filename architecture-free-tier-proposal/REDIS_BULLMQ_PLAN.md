# Redis & BullMQ Async Queue Architecture

## 1. Redis Hosting Comparison: EC2-02 Self-Hosted vs Upstash Free

| Criterion | Option A: Self-Hosted Redis 7 on `EC2-02` | Option B: Upstash Redis Free |
|---|---|---|
| **Monthly Commands Limit** | **Unlimited** | **500,000 commands / month** (HARD cap — excess calls error out!) |
| **BullMQ Compatibility Trap** | **100% Native** (blocking `BZPOPMIN`, Lua scripts, low-latency LAN/private TCP) | **HIGH RISK FOR BULLMQ:** Even with **zero jobs running**, active BullMQ workers poll Redis via Lua scripts/stalled-job checks continuously (1 queue × 1 worker can emit ~100k–300k+ commands/mo; **6 queues easily exhaust 500k commands/month within days!**) |
| **RAM Allowance** | **180–250 MB configurable** (`--maxmemory 200mb` inside EC2-02 `1 GB RAM + 2 GB swap`) | **250 MB storage** |
| **Disk Persistence** | **Yes — `--appendonly yes` (AOF on 15 GB EBS)** survives worker/host restarts | Persisted by Upstash |
| **Network Latency to Workers** | **< 0.5 ms** (`localhost` on EC2-02 — zero internet bandwidth burn!) | **10–80 ms** TLS roundtrip per Redis command + counts toward **10 GB/mo Upstash bandwidth** |
| **Operational Complexity** | Medium (must configure `requirepass`, disable dangerous commands / firewall `:6379`) | Low |

**Architectural Decision:** **Use Option A (Self-Hosted Redis 7 on `EC2-02`)** for BullMQ queues + locks + rate limits. Upstash Free's 500,000 commands/month ceiling is structurally incompatible with 6 continuously listening BullMQ queues!

---

## 2. The 6 Queues & Configuration

`BullMQ` uses Redis as its state engine (hashes, sorted sets, streams, Lua scripts — **BullMQ is NOT a separate database**).

| Queue Name | Producer(s) | Worker Concurrency | Attempts & Backoff | Timeout / Lock | Key Safety & Idempotency Rules |
|---|---|---|---|---|---|
| `1. github-maintenance` | `Central Scheduler`, `github-maintainer` API (`/repos/scan`) | `2` | `3` attempts, exponential (`30s`, `2m`, `10m`) | `lockDuration: 120s` | Deterministic `jobId: "gh:${userId}:${repoId}:${slotKey}"`; worker validates atomic `claimAutoSlot` in Neon DB-02 before touching GitHub API |
| `2. job-discovery` | `Central Scheduler`, `jobs-resume-mailer` API (`/discover`) | `2` | `2` attempts, exponential (`60s`, `5m`) | `lockDuration: 180s` | Per-user cooldown lock `disc:lock:${userId}` (`NX EX 600`) prevents overlapping crawls; SSRF-safe HTTP + partial source errors logged without aborting remaining sources |
| `3. resume-processing` | `jobs-resume-mailer` API (after R2 upload complete) | `1` *(bounds RAM spikes)* | `3` attempts, exponential (`15s`, `60s`, `3m`) | `lockDuration: 90s` | `jobId: "res:${resumeId}:${sha256}"`; streams PDF bytes from Cloudflare R2, enforces malware dictionary checks before extraction |
| `4. ai-processing` | `discovery-worker`, `github-worker`, API draft request | `3` | `4` attempts, exponential (`10s`, `30s`, `2m`, `5m`) | `lockDuration: 60s` | Rotates across `GROQ_API_KEYS` -> Gemini fallback; enforces fact validator & prompt-injection delimiters before persisting `email_drafts` |
| `5. email-outreach` | `Central Scheduler` (for due `AUTO` items), Approval Manager UI (`MANUAL` approve) | `2` + BullMQ `limiter` (`max: 1, duration: 5000` + per-user Redis quota) | `3` attempts **ONLY on verified pre-send errors** | `lockDuration: 60s` | **CRITICAL:** Deterministic `jobId: "mail:${userId}:${oppId}"` + DB status check + `X-Cadence-Idempotency-Key`; **DO NOT blindly auto-retry ambiguous Gmail network timeouts** (verify status / mark `delivery_unknown` first!) |
| `6. copilot-tasks` | `apply-copilot-runner` API | `2` | `3` attempts | `lockDuration: 60s` | Processes match-scoring / screening question drafting for queued extension tasks |

---

## 3. Required Production Behaviors

1. **Fair Multi-Tenant Scheduling (100+ Users):** Never dump 500 emails for User A ahead of User B in FIFO order; schedule/group via BullMQ `group` or round-robin per-user daily caps tracked atomically in Redis (`INCRBY` daily counter key `quota:mail:${userId}:${YYYY-MM-DD}` synced with Aiven DB-03 `mail_runs`).
2. **Dead-Letter Queues (DLQ):** Every failed job exceeding `attempts` moves to `failed` set and pushes a diagnostic record (`queueName`, `jobId`, `userId`, `error`, `timestamp`) into `dead-letter-audit` / DB `audit_logs` + Sentry alert for manual review/replay.
3. **Graceful Shutdown:** Listen to `SIGTERM`/`SIGINT` -> `await worker.close()` + `await redis.quit()` so active Gmail/GitHub API calls finish cleanly without corrupting in-flight locks during `EC2-02` deploys.
4. **Redis Persistence Config (`redis.conf`):**
   - `appendonly yes` + `appendfsync everysec` (survives crashes with `<= 1s` loss)
   - `maxmemory 200mb` + `maxmemory-policy noeviction` (**MANDATORY for BullMQ!** `allkeys-lru` silently corrupts BullMQ job keys!).
