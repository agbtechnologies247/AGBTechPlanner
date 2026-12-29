# Google Cloud Console Setup Guide — "Sign in with Google" (OAuth 2.0 / OIDC)

This application implements the **Authorization Code Flow with PKCE (`S256`)**, CSRF `state` verification, OIDC `nonce` replay protection, server-side **RS256 ID token verification** against Google's JWKS endpoint, `google_sub` account linking, and **HTTP-only / Secure / SameSite=Lax** opaque session cookies.

> **Security rule:** `GOOGLE_CLIENT_SECRET` must **only** exist in `backend/.env` (or server secrets). Never place it in `frontend/` or any `NEXT_PUBLIC_*` variable.

---

## 1. Create OAuth Consent Screen
1. Open [Google Cloud Console](https://console.cloud.google.com/) → select or create your project (e.g., `AGBTech Planner`).
2. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding**).
3. Choose **User Type**:
   - **External** for multi-tenant B2B SaaS customers.
   - **Internal** only if restricted exclusively to your single Google Workspace org.
4. Fill in App Name (`AGBTech Planner`), User Support Email, and Developer Contact Email.
5. Under **Scopes**, add only minimal OIDC scopes:
   - `openid`
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
6. While in **Testing** mode, add your developer/tester Google accounts under **Test users**. Publish the app before accepting external customers.

## 2. Create OAuth 2.0 Client ID (Web Application)
1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Name: `AGBTech Planner Web & API`.
4. **Authorized JavaScript origins** (required for **Google One Tap / `g_id_onload` auto sign-up** & GIS Sign-In button):
   - Local dev: `http://localhost:3000`
   - Local dev (loopback): `http://localhost`
   - Production: `https://planner.agbtechnologies.com`
   - Production (www): `https://www.planner.agbtechnologies.com`
5. **Authorized redirect URIs** (must match `GOOGLE_REDIRECT_URI` **exactly**, character-for-character):
   - Local dev: `http://localhost:4000/api/v1/auth/google/callback`
   - Production (same-origin via Nginx `/api/`): `https://planner.agbtechnologies.com/api/v1/auth/google/callback`
   - Production (www, optional): `https://www.planner.agbtechnologies.com/api/v1/auth/google/callback`
6. Configured Client ID: `762952675319-ij3n545g5ql7779ggf85vkqvihd5jat6.apps.googleusercontent.com`
   - Copy the matching **Client Secret** from Google Cloud Console into `backend/.env` only (never into `frontend/`).

## 3. Configure Environment Variables

### Backend (`backend/.env` — Production on `147.79.67.234`)
```env
NODE_ENV=production
FRONTEND_URL=https://planner.agbtechnologies.com
CORS_ORIGIN=https://planner.agbtechnologies.com,https://www.planner.agbtechnologies.com

GOOGLE_CLIENT_ID=762952675319-ij3n545g5ql7779ggf85vkqvihd5jat6.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-your_server_only_secret
GOOGLE_REDIRECT_URI=https://planner.agbtechnologies.com/api/v1/auth/google/callback

SESSION_COOKIE_NAME=agbtech_session
SESSION_TTL_DAYS=7
# Optional: restrict sign-in to specific corporate domains (comma-separated)
ALLOWED_EMAIL_DOMAINS=
```

### Frontend (`frontend/.env.production`)
```env
NEXT_PUBLIC_API_URL=https://planner.agbtechnologies.com/api/v1
NEXT_PUBLIC_GOOGLE_CLIENT_ID=762952675319-ij3n545g5ql7779ggf85vkqvihd5jat6.apps.googleusercontent.com
```

## 4. Database Migration
Apply migration `003_google_oidc_sessions.sql` to PostgreSQL 16:
```bash
cd backend
npm run migrate
```
This adds `users.google_sub`, `users.email_verified`, `organizations.allowed_email_domains`, `oauth_transactions`, and `user_sessions`.

## 5. Auth Endpoints Reference
| Method & Path | Purpose |
|---|---|
| `GET /api/v1/auth/me` | Returns authenticated session user & `googleConfigured` flag |
| `GET /api/v1/auth/google/start?redirect=/` | Generates `state`, `nonce`, PKCE `S256` & redirects to Google |
| `GET /api/v1/auth/google/callback` | Validates CSRF state (single-use), exchanges code server-side, verifies RS256 ID token, links/provisions user, sets HttpOnly cookie |
| `POST /api/v1/auth/google/token` | Verifies a Google ID token directly (for One Tap / mobile clients) |
| `POST /api/v1/auth/logout` | Revokes active session server-side & clears cookie |
| `POST /api/v1/auth/logout-all` | Revokes all active sessions for the current user |

## 6. Common Troubleshooting
- **`redirect_uri_mismatch`**: Confirm Google Console matches `GOOGLE_REDIRECT_URI` exactly (including `http`/`https`, port, no trailing slash).
- **`invalid_state`**: Cookies were blocked or callback took >10 minutes; ensure `FRONTEND_URL` and `CORS_ORIGIN` match and `credentials: 'include'` is sent.
- **`domain_restricted`**: The user's email domain is not listed in `ALLOWED_EMAIL_DOMAINS` (or `organizations.allowed_email_domains`).
- **Secure cookie not set locally**: Keep `NODE_ENV=development` on `http://localhost`; set `NODE_ENV=production` only behind HTTPS.
