# UptimeRobot Monitoring & Sleep Analysis Plan

## 1. UptimeRobot Free Plan Limits (Verified)

- **Monitors:** Up to **50 monitors** free.
- **Check Interval:** Fixed **5 minutes** on Free tier (cannot be set faster, e.g., 1 min requires paid plans).
- **Monitor Types:** HTTP(S), Ping, Port, Keyword monitoring (advanced cron heartbeat / SSL alerts require paid plan).
- **History & Alerts:** **90-day log retention**, basic email alerts (Slack/Discord/webhooks require paid plan).
- **Usage Policy:** Commercial and personal uptime monitoring allowed under fair-use terms.

---

## 2. Proposed Monitor Configuration

| Monitor | Target Service | Endpoint | Interval | Alert Channel | DB Queries Allowed? | External API Calls Allowed? |
|---|---|---|---|---|---|---|
| **Monitor 01** | GitHub Maintainer API (`Render 01`) | `GET /health` | 5 min | Email | **ZERO (No DB query)** | **ZERO** |
| **Monitor 02** | Jobs Resume Mailer API (`Render 02`) | `GET /health` | 5 min | Email | **ZERO** | **ZERO** |
| **Monitor 03** | Apply Copilot API (`Render 03`) | `GET /health` | 5 min | Email | **ZERO** | **ZERO** |
| **Monitor 04** | AI SLM Router API (`Render 04`) | `GET /health` | 5 min | Email | **ZERO** | **ZERO** |
| **Monitor 05 (Recommended)** | AWS EC2-01 Public API Gateway | `GET https://api.<domain>/health` | 5 min | Email | **ZERO** | **ZERO** |

> **Existing Code Fix Needed for `ai-slm-router /health`:** Currently `services/ai-slm-router/src/app.ts:9-37` skips Ollama probes only when `VERCEL` env is set (`!process.env.OLLAMA_URL`). When deployed to Render or EC2 without `VERCEL=1`, `GET /health` attempts a 500ms HTTP fetch to `127.0.0.1:11434` on every monitor hit! That probe must be removed from lightweight `/health` (and moved to `/models` only).

---

## 3. Critical Evaluation: Can UptimeRobot Keep Render Free Awake 24x7?

### Technical Mechanics
- Render spins down Free Web Services after **15 minutes** without inbound HTTP traffic.
- UptimeRobot pings `/health` every **5 minutes** (~8,640 pings/month per service).
- In pure timing math, a 5-minute ping resets the 15-minute idle timer before spin-down occurs — **provided UptimeRobot's check succeeds and Render does not recycle/restart the container**.

### Why UptimeRobot Does NOT Guarantee 24x7 Availability (Policy & Math Risks)
1. **The 750-Hour Monthly Quota Wall:**
   - 30-day month = `720 hours`.
   - 31-day month = `744 hours`.
   - Running a free service continuously all month leaves **only 6 hours** of quota headroom on a 31-day month! Any overlapped zero-downtime deploy build, preview instance, or a second test service in the same workspace immediately pushes usage past **750 hours**, causing Render to **suspend the workspace until the 1st of next month**!
2. **Container Restarts Still Cause ~30–50s Outages:**
   - Render routinely restarts free containers for host maintenance, platform updates, or 512 MB OOM limits regardless of inbound traffic. During restarts or transient UptimeRobot probe failures, requests still see `502/503` or 30–50s boot delays.
3. **Policy Alignment Warning:**
   - Using UptimeRobot for **observability & outage alerting** is legitimate. Using external HTTP pings deliberately to run a Free Tier instance as a permanent 24/7 production microservice circumvents Render's free-tier intent (`"free tier is for hobby projects and testing"`). Never advertise or engineer uptime SLAs around Render Free keep-alive pings.

### Gateway `/health` Probe Safeguard
- Never trigger `/api/v1/gateway/health` (which fans out to 5 downstream services) from UptimeRobot every 5 minutes — point UptimeRobot directly to `/health` (stateless 200 OK `{"status":"ok"}`) or separate lightweight monitors, reserving full mesh checks strictly for manual admin diagnostics on `/architecture`.
