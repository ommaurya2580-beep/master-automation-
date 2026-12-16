# Free-Tier Cost Validation & Risk Table

All provider allowances below were verified against current documentation (December 2026) and strictly flag expiration, billing traps, and account policy risks. **Zero mandatory infrastructure cost** requires honoring every ceiling below.

---

## 1. Provider Free-Tier Limits & Cost Risk Matrix

| Provider | Verified Free Allowance | Expiration / Time Limit | Sleep / Idle Behavior | Billing / Over-Limit Trap | Account / ToS Risk |
|---|---|---|---|---|---|
| **AWS EC2 (Account Level)** | **Pre-July 15, 2025 accounts:** 750 total hrs/mo (`t2.micro`/`t3.micro`), 30 GB EBS, 2M I/Os for 12 mo.<br>**Post-July 15, 2025 accounts:** 6-mo Free Plan / up to $200 credits | **12 months OR 6 months / credits exhausted** (NOT forever free!) | Never sleeps | **CRITICAL:** 2 × 24x7 instances in **1 AWS account** consume ~1,488 hrs/mo -> exhausts 750h in ~15 days & bills On-Demand hourly + EBS over 30 GB + public IPv4 fees (`$0.005/hr`) if not covered | Standard single-account rules; must set **$0 AWS Billing Alarm** |
| **Render Free Web Services** | 512 MB RAM, ~0.1 vCPU, **750 instance-hours/mo/workspace**, **100 GB egress/mo** | None (ongoing free tier) | Spins down after **15 min** idle (~30–50s cold start) | Hard-suspends workspace until next month if `750h` breached (31d × 24h = 744h -> **only 6h margin!**); zero background worker free tier ($7+/mo) | **HIGH RISK:** Using 4–5 separate Render free accounts to bypass single-account quotas risks TOS violation & linked suspension |
| **Render Free Key Value (Redis)** | 25 MB RAM, 50 connections | None | Persistent host restarts wipe all RAM | **Unusable for BullMQ** (no disk persistence; wipes queued jobs on restart) | 1 per workspace |
| **Neon PostgreSQL Free** | **1 GB storage/project** (up to 20 GB across up to 100 free projects), **1 GB RAM (`0.25 CU`)**, **100 CU-hours/mo**, **10,000 PgBouncer pooled conns**, 10 branches | Ongoing free tier | Compute scales to zero after 5 min idle | **100 CU-hours TRAP:** Polling Neon every 60s prevents scale-to-zero (`~180 CU-h/mo` -> hits limit!). Must keep schedule check intervals >= 10–15 min or cache schedule map in Redis! | **100% Allowed** to host DB-01 & DB-02 as 2 projects inside **1 Neon account** |
| **Aiven Free PostgreSQL** | **1 GB RAM**, 1 vCPU, **1 GB disk**, **`20` max connections** (~14–17 usable) | Ongoing free tier | Never sleeps | Strict RAM & connection ceiling; storing PDF `BYTEA` or running unpooled multi-service connections triggers low-memory warnings & lockups | Avoid creating multiple free Aiven accounts just for quota multiplication |
| **Firebase Auth (Spark)** | **50,000 MAUs** free (Email/Password, Google Sign-In); App Check free (+ reCAPTCHA Enterprise 10k/mo) | Ongoing Spark free tier | Managed SaaS | Daily limits (150 password-reset emails/day; 3k DAU on Identity Platform features); Phone SMS requires Blaze card | Compliant under Spark terms |
| **Cloudflare Pages + DNS + R2** | **Pages Static:** Unlimited bandwidth, 500 builds/mo.<br>**R2:** **10 GB/mo free**, 1M Class A writes, 10M Class B reads, **$0 egress** | Always Free (card often requested on R2 signup to prevent abuse, $0 charged within quota) | Never sleeps | Charges apply only if `> 10 GB` storage or `> 1M` writes/mo | Compliant |
| **Upstash Redis Free** | 500,000 commands/mo, 250 MB RAM, 10 GB bandwidth | Permanent Free | Never sleeps | **BullMQ polling consumes 500k commands rapidly** even when idle (unlike self-hosted EC2-02 Redis) | Compliant |
| **UptimeRobot Free** | **50 monitors**, **5-min fixed interval**, email alerts, 90d logs | Ongoing Free | Continuous | Missing advanced webhook/SMS/1-min intervals unless paid | General fair use permitted; using keep-alive solely to fake 24x7 Render hosting carries platform suspension risk |
| **GitHub Actions + Sentry + Groq/Gemini** | Public repos: unlimited GitHub Actions; private: 2,000 min/mo; Sentry Free error quota; Groq & Gemini API free rate tiers | Ongoing free tiers | Managed SaaS | Groq/Gemini RPM/TPM rate limits handled by `GROQ_API_KEYS` multi-key rotation & BullMQ backoff | Compliant |

---

## 2. Minimum-Cost Reality Summary

- **Months 1–6 / 1–12 ($0 Target):** Technically achievable **$0/month** ONLY if:
  1. You run **1 EC2 instance** per eligible AWS free allowance (or consolidate APIs + Workers cleanly on **1 AWS EC2** instead of paying On-Demand for a 2nd EC2 in the same account!),
  2. You replace `pdf_bytes BYTEA` with **Cloudflare R2 (10 GB Free)**,
  3. You cache schedule metadata in **EC2 Redis** so **Neon PostgreSQL stays under 100 CU-hours/month**, and
  4. You avoid relying on 4–5 multi-account Render TOS workarounds for critical production endpoints.
- **After AWS Free Tier Expires (~6–12 Months Later):** A single small cloud VPS ($4–$6/month, ~₹350–500/mo on Hetzner/Lightsail/EC2 `t4g.small` with 2 GB RAM) replaces EC2-01 + EC2-02 combined cleanly, while **Cloudflare Pages + R2 + Neon + Aiven + Firebase remain $0/month**.
