# Proposed Free-Tier Distributed Architecture (Evaluation & Technical Plan)

> **Scope:** Evaluates your proposed hybrid architecture across **Cloudflare**, **AWS EC2 (EC2-01, EC2-02, optional EC2-03)**, **4 Render Free Web Services + Render 05 Staging**, **UptimeRobot**, **Firebase Auth**, **Neon + Aiven DBs**, and **Redis + BullMQ** against real codebase compatibility and verified free-tier policies. **No infrastructure or code has been modified.**

---

## 1. High-Level Evaluation Verdict

Your proposed split cleanly removes **Vercel Active CPU bottlenecks**, **Aiven BYTEA bloat**, and **serverless cron timeouts** by decoupling:
1. **Static Frontend & Object Storage** -> **Cloudflare Pages + Cloudflare R2** (compatible today with minimal export/endpoint updates).
2. **Gateway + Identity + Orchestration** -> **AWS EC2-01** (`Nginx + Fastify Gateway + Firebase token validation + Auth Vault`).
3. **Async Queues & Heavy Background Workers** -> **AWS EC2-02** (`Redis 7 + BullMQ + Central Scheduler + 5 Workers`).
4. **Domain Data Separation** -> **Neon DB-01 (Identity/Copilot)**, **Neon DB-02 (GitHub)**, **Aiven DB-03 (Jobs/Mail)** — zero SQL code breaks because Cadence services already communicate over HTTP rather than cross-domain SQL joins.

### Two Major Reality Warnings Built Into This Proposal

1. **Multi-Account Render + UptimeRobot Cannot Guarantee 24x7 Production Uptime:**
   - **ToS Warning:** Using 4–5 separate Render free accounts/workspaces solely to multiply single-user free quotas bends/violates Render's fair-use Terms of Service and carries sudden account-suspension risk across linked IPs/cards.
   - **Math & Sleep Risk:** 31 days = **744 hours** vs **750 hours/month/workspace** (only **6 hours buffer**!). Furthermore, UptimeRobot Free checks every **5 minutes**, whereas Render sleeps after **15 minutes** and can restart containers cleanly anytime. Treating Render Free + UptimeRobot as guaranteed 24x7 production APIs introduces cold-start latency (~30–50s if a check misses/restarts) and sudden quota shutoff risk at month-end.
   - **Realistic Adjustment Documented:** Keep stateless/tolerable APIs cleanly designed for Render OR **run lightweight APIs locally inside EC2-01 Docker alongside Gateway** if using only free tiers safely without ToS risks! Both topologies are documented clearly in `RENDER_FOUR_SERVICES_PLAN.md` and `FINAL_RECOMMENDATIONS.md`.
2. **Two 24x7 AWS EC2 Instances in One AWS Account Exceed Free Tier Hours:**
   - Under legacy 12-month AWS Free Tier, **750 hours/month are pooled across ALL running instances in 1 AWS account** (2 × 744h = **1,488 hours/month** -> runs out around Day 15, triggering standard On-Demand EC2 billing!). Under post-July 15, 2025 AWS accounts, usage draws down from a 6-month / up to $200 credit pool.
   - Therefore, unless `EC2-01` and `EC2-02` run on separate eligible free allowances OR consolidate cleanly when budget requires $0/mo, running 2 EC2 instances in 1 account incurs AWS charges after day 15!

---

## 2. Target Component Allocation Matrix

| Layer | Component | Hosting Platform | Network / Security Exposure | Primary Database / Store | Existing Code Changes Required (Later, After Approval) |
|---|---|---|---|---|---|
| **Client UI** | `apps/web` (Next.js Static Export) | **Cloudflare Pages** + CDN | Public HTTPS (`https://<domain>`) | Browser `localStorage` | Enable `output: "export"` in `next.config.ts`; set `NEXT_PUBLIC_GATEWAY_URL`; lazy hydration |
| **Extension** | `apps/extension` (MV3) | Chrome Browser | Calls API domain | `chrome.storage.local` | Update `manifest.json` `host_permissions`; fix hardcoded `"app-201"` in `content.js` |
| **Identity** | Sign-Up, Login, Google OAuth | **Firebase Authentication** (Spark Free) | Public client auth SDK | Firebase Cloud Identity | Keep as-is (`apps/web/src/lib/firebase.ts`) |
| **API Front Door** | `Nginx` + `gateway` + `auth-vault` + Firebase Verification | **AWS EC2-01** | Public HTTPS ONLY via Cloudflare Proxy (`api.<domain>`) | **Neon DB-01** (for `auth-vault`) + Redis (for rate limit & BullMQ push) | Enforce Firebase token check (Admin SDK or `jose` JWKS), add circuit breakers/timeouts/request IDs, integrate BullMQ enqueue producers |
| **API Domain 1** | `github-maintainer` API (HTTP CRUD + Enqueue only) | **Render 01** *(or co-located on EC2-01)* | Locked down by `INTERNAL_MESH_SECRET` (+ optional Cloudflare/IP rule) | **Neon DB-02** | Split HTTP API from worker loop; enqueue scans into BullMQ instead of inline execution |
| **API Domain 2** | `jobs-resume-mailer` API (HTTP CRUD, Metadata, Presigned Upload + Enqueue) | **Render 02** *(or co-located on EC2-01)* | Locked down by `INTERNAL_MESH_SECRET` | **Aiven DB-03** + **Cloudflare R2** | Replace `BYTEA` writes with R2 upload/signed URLs; enqueue crawl/parse/send tasks into BullMQ |
| **API Domain 3** | `apply-copilot-runner` API | **Render 03** *(or co-located on EC2-01)* | Locked down by `INTERNAL_MESH_SECRET` | **Neon DB-01** | Add user FK consistency; enqueue heavy tasks to `copilot-tasks` queue if needed |
| **API Domain 4** | `ai-slm-router` API (Stateless HTTP -> Groq/Gemini) | **Render 04** *(or co-located on EC2-01)* | Locked down by `INTERNAL_MESH_SECRET` | None (stateless) | Require `x-internal-secret` header; add response validation & streaming/memory caps |
| **Async Engine** | `Redis 7 (AOF)` + `Central Scheduler` + `6 BullMQ Queues` + `5 Workers` | **AWS EC2-02** | Private access only (EC2-01 SG / TLS + Redis AUTH password) | Reads/writes **DB-01**, **DB-02**, **DB-03**, **Cloudflare R2** | Brand-new **Phases P4–P6 implementation** (`ioredis`, `bullmq`, 5 workers, DLQ, rate/quota guards) |
| **Staging** | Staging Mirror APIs | **Render 05** | Staging subdomain + Neon Branch | Neon Staging Branch | Add `render.yaml` staging definition |
| **Monitoring** | Health Pingers & Error Telemetry | **UptimeRobot Free** (5-min) + **Sentry Free** | Probes `/health` | External SaaS | Keep `/health` DB-free / zero external API calls |
