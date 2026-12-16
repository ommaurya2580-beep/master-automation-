# Cloudflare Frontend, CDN, DNS & R2 Storage Plan

## 1. Next.js Compatibility Verification for Cloudflare Pages

I directly inspected all App Router pages in `apps/web/src/app/`:
- `page.tsx`, `github/page.tsx`, `internships/page.tsx`, `copilot/page.tsx`, and `architecture/page.tsx` **all begin with `"use client";`**.
- `layout.tsx` exports only static `metadata` (no dynamic `cookies()`, `headers()`, `server-actions`, or `app/api/*` route handlers exist anywhere in `apps/web/src/app/`).

**Verified Verdict:** `apps/web` is a **100% Client-Side SPA** and is **directly compatible with Cloudflare Pages Static Export (`output: "export"`)**!
- **Cloudflare Pages Static Free Limits (Verified):** Unlimited static bandwidth & asset requests, 500 builds/month, 1 concurrent build, 20,000 files max, 25 MiB max per asset.
- **Zero Worker CPU Used:** Because it compiles to static HTML/JS/CSS (`out/`), it does NOT require `@opennextjs/cloudflare` Workers (`10ms` CPU / `100k req/day` limits) — `apps/web` serves infinitely from Cloudflare's edge CDN for $0!
- **Required Code Change (Phase 10):** Add `output: "export"` to `apps/web/next.config.ts` and configure `NEXT_PUBLIC_GATEWAY_URL=https://api.<yourdomain>` at build time.

---

## 2. Cloudflare DNS, SSL & CDN Security

- **UI Domain (`app.<yourdomain>` or `<yourdomain>`):** Points to Cloudflare Pages (automatic SSL + global CDN).
- **API Subdomain (`api.<yourdomain>`):** Proxied `A` record (Orange Cloud ON) pointing to **`AWS EC2-01` Public IP**.
  - Set Cloudflare SSL/TLS mode to **Full (Strict)** using a free 15-year **Cloudflare Origin CA Certificate** installed on `EC2-01 Nginx`.
  - Lock down `EC2-01` AWS Security Group port `443` **strictly to official Cloudflare IPv4/IPv6 ranges** (never expose Fastify port `8000` or microservices directly to `0.0.0.0/0`!).
  - Result: Free Cloudflare DDoS protection + HTTPS edge + zero raw IP exposure + valid HTTPS callbacks for Google Gmail OAuth2 & GitHub OAuth!

---

## 3. Cloudflare R2 Object Storage Plan (Replacing PG `BYTEA`)

- **Cloudflare R2 Always-Free Limits (Verified):** **10 GB/month storage**, **1M Class A writes/month**, **10M Class B reads/month**, **$0 egress fees**.
- **Existing Code Compatibility:** `services/jobs-resume-mailer/src/storage.ts` already implements raw AWS SigV4 `PUT`/`GET`/`DELETE` requests (`s3SignedRequest`), currently hardcoding `.amazonaws.com`. Updating 3 lines to read `process.env.S3_ENDPOINT` enables native Cloudflare R2 support with **zero new npm packages**!

### Bucket Structure & Lifecycle (Private Bucket Only)

- **Bucket Name:** `cadence-resumes-prod` (Private — public access disabled (`r2.dev` off)).
- **Object Keys:**
  - `resumes/{userId}/{resumeId}/original.pdf` — Uploaded directly from browser using a short-lived (**60–120s**) R2 Presigned PUT URL minted by `jobs-resume-mailer` (so 5 MB PDFs bypass Render/EC2-01 RAM completely!).
  - `resumes/{userId}/{resumeId}/sanitized.pdf` — Optional post-validation clean copy written by `EC2-02 resume-worker`.
  - `generated/{userId}/{oppId}/tailored.pdf` — Optional future tailored PDF documents.
  - `temp/{userId}/{jobId}/...` — Auto-deleted via R2 Lifecycle Rule after **1 day** (`AbortIncompleteMultipartUpload` + prefix expiration).
  - `backups/db-dumps/{YYYY-MM-DD}/...` — Daily encrypted `pg_dump` backups retained for 7–14 days.
- **PostgreSQL Reference:** `resumes` table in Aiven DB-03 stores ONLY `storage_driver = 'r2'`, `storage_key`, `sha256_hash`, `size_bytes`, and `version` — **no `pdf_bytes` binary data inside Postgres**. User downloads in browser use short-lived (60s) R2 Presigned GET URLs generated after strict `user_id` ownership verification.
