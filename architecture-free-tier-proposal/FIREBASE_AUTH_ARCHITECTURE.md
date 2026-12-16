# Firebase Authentication & Identity Vault Architecture

## 1. Current Verified Implementation vs Target Design

- **Primary Identity Provider (Verified Existing):** Firebase Authentication (`apps/web/src/lib/firebase.ts`) already handles Email/Password Sign-Up, Email Sign-In, Google Sign-In (`GoogleAuthProvider`), Password Reset, and automatic ~55-minute client token refresh (`onIdTokenChanged`).
- **Gateway Token Verification (Verified Existing):** `gateway/src/app.ts:345-365` verifies Firebase RS256 ID Tokens via `jose` + Google's public x509 certificate endpoint (`googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`) using `FIREBASE_PROJECT_ID` — **with zero external database calls on every authenticated request**.
- **Firebase Free Spark Plan Limits (Verified):** Free up to **50,000 Monthly Active Users (MAUs)** (Email/Password & Google Sign-In), **150 password-reset emails/day**, and **Firebase App Check** free at the Firebase layer (subject to reCAPTCHA Enterprise **10,000 free assessments/month**).

---

## 2. Firebase Admin SDK vs `jose` JWKS Verification on EC2-01

| Criterion | Existing `jose` JWKS Verification | Adding `firebase-admin` SDK on EC2-01 Gateway |
|---|---|---|
| **Token Signature & Expiry Check** | ✅ Verifies RS256 signature, `iss`, `aud`, `exp`, `sub` locally via cached public keys | ✅ Identical cryptographic JWT check |
| **Token Revocation & Disabled User Check (`checkRevoked: true`)** | ❌ Cannot check if admin disabled user or revoked refresh tokens immediately | ✅ Supports `auth.verifyIdToken(token, true)` (optional call for sensitive actions like credential vault export or account delete) |
| **Setup Requirements** | Only `FIREBASE_PROJECT_ID` env var | Requires Firebase Service Account JSON private key stored securely on `EC2-01` |
| **RAM Footprint** | ~1–2 MB (`jose` already installed) | +25–40 MB inside Gateway container |
| **Recommendation** | **Keep `jose` fast-path for standard requests**, add `firebase-admin` (`verifyIdToken(token, true)`) ONLY on `EC2-01` if immediate session revocation / custom workspace claims / server-side user deletion are needed! |

---

## 3. Canonical Identity & Token Boundaries (Strict Rules)

1. **Canonical `userId` = Firebase UID (`payload.sub`):**
   - Gateway extracts verified `uid = payload.sub` and injects trusted internal headers (`x-user-id`, `x-user-email`, `x-internal-secret`) when calling `auth-vault` and Render/domain APIs.
   - Downstream services **MUST reject** any request missing valid `x-internal-secret` (fix existing `ai-slm-router` gap + remove silent fallback `"usr_01_om_maurya"` in production!).
2. **Do Not Mix Firebase ID Tokens and Internal HS256 JWTs:**
   - **Rule for Proposed Architecture:** Retire/disable public HS256 `/auth/register` & `/auth/login` in Firebase mode (keep HS256 **strictly** if issuing short-lived internal service tokens or Chrome extension pairing/session tokens scoped separately with distinct `aud: "cadence-internal"` and `JWT_SECRET`, never interchangeable with Firebase ID tokens!).
3. **Auth Vault Responsibility Split (Never Mix With Identity):**
   - `Firebase` owns: Signup, Login, Password Reset, Google Identity, Session Token.
   - `Auth Vault (EC2-01 + Neon DB-01)` owns ONLY:
     - Encrypted GitHub OAuth / PAT (`cred-gh`, AES-256-GCM)
     - Encrypted Gmail OAuth2 `accessToken` + `refreshToken` + `expiresAt` (`cred-gmail`, AES-256-GCM)
     - User workspaces, permissions, and Chrome Extension `copilot_pairing_tokens` (hashed tokens preferred over plaintext storage).
4. **Firebase App Check Evaluation:**
   - Recommended for `apps/web` + Firebase Auth signups/logins using reCAPTCHA v3 / Enterprise (`10,000 free assessments/month`). Verify `X-Firebase-AppCheck` header on sensitive public endpoints (`/auth/*`, `/resumes/upload` presigned URL requests) if bot sign-up traffic increases.
