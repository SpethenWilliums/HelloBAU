# Hello BAU

Anonymous, zero-log, 1-to-1 direct WebRTC audio calling web app — **Created by Imran & Arefin**.

## Architecture

| Directory | Stack | Deployment | Role |
| --- | --- | --- | --- |
| `signaling-server/` | Node.js ≥20, TypeScript, Socket.io | Render / Railway | Strictly in-memory FIFO matchmaking, online count broadcast, and SDP/ICE relay. Zero database, zero file/IP/call logging. |
| `web/` | Next.js 15 (App Router), React 19, Tailwind CSS v4, WebRTC | Netlify | Dark-mode mobile-first UI, `WebRTCAudioEngine` (DTLS-SRTP + Perfect Negotiation), `useCallSession` state controller, bilingual Quick Guide (বাংলা + English). |

## Privacy & Technical Transparency

- No login, no account, no database, no analytics, and no persistent call history.
- All signaling state (connected sockets, FIFO queue, active 1-to-1 rooms) lives strictly in server memory.
- Direct audio uses WebRTC with standard **DTLS-SRTP** encryption.
- When no TURN relay server is configured, direct peer-to-peer WebRTC negotiation may expose each caller's IP address to their call partner.
- The Quick Guide dismissal flag uses `sessionStorage` only (no cookies, no cross-session tracking).

## Local Development

### 1. Start the signaling server

```bash
cd signaling-server
cp .env.example .env   # optional; defaults work locally
npm install
npm run dev            # http://localhost:4000 (health check: /health)
```

### 2. Start the Next.js frontend

```bash
cd web
cp .env.example .env.local   # optional; defaults to http://localhost:4000
npm install
npm run dev                  # http://localhost:3000
```

## Environment Variables

### Signaling Server (`signaling-server/` — Render / Railway)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes (prod) | `development` | Set to `production`. |
| `PORT` | Auto | `4000` | Listening port (injected by Render/Railway). |
| `CORS_ORIGINS` | **Yes (prod)** | `http://localhost:3000,http://127.0.0.1:3000` (dev only) | Comma-separated allowlist of frontend origins (e.g., `https://hellobau.netlify.app`). Wildcards (`*`) are rejected. |

**Render / Railway settings:**
- **Root Directory:** `signaling-server`
- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`

### Frontend (`web/` — Netlify)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SIGNALING_URL` | **Yes (prod)** | `http://localhost:4000` (dev only) | Full public URL of the signaling server (e.g., `https://hellobau-signal.onrender.com`). |
| `NEXT_PUBLIC_STUN_URLS` | No | Google + Cloudflare public STUN | Optional comma-separated `stun:` / `stuns:` URLs. |
| `NEXT_PUBLIC_TURN_URLS` | No | *(none)* | Optional comma-separated `turn:` / `turns:` URLs (alias `NEXT_PUBLIC_TURN_URL` also accepted). |
| `NEXT_PUBLIC_TURN_USERNAME` | No | *(none)* | Optional TURN username. |
| `NEXT_PUBLIC_TURN_CREDENTIAL` | No | *(none)* | Optional TURN credential. |

**Netlify settings:**
- **Base directory:** `web`
- **Build command:** `npm run build`
- **Publish directory:** `out` (static export enabled via `output: "export"`)
- **Important:** Make sure `CORS_ORIGINS` on Render/Railway includes your exact Netlify production URL (e.g., `https://your-site.netlify.app`, no trailing slash needed) and any custom domain, comma-separated.

### GitHub Pages (Static Frontend)

A ready-to-use GitHub Actions workflow is included at `.github/workflows/deploy-pages.yml`. Because GitHub Pages only hosts static files, keep `signaling-server/` deployed separately on Render/Railway.

1. Go to **GitHub repo → Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
2. Go to **Settings → Secrets and variables → Actions → Variables** and add:
   - `NEXT_PUBLIC_SIGNALING_URL` = your Render/Railway signaling server URL (e.g., `https://hellobau-signal.onrender.com`)
   - *(Optional)* `NEXT_PUBLIC_STUN_URLS`, `NEXT_PUBLIC_TURN_URLS`
   - *(Optional Secrets)* `NEXT_PUBLIC_TURN_USERNAME`, `NEXT_PUBLIC_TURN_CREDENTIAL`
3. On Render/Railway, add your GitHub Pages origin to `CORS_ORIGINS` (e.g., `https://spethenwilliums.github.io` — origin only, no `/HelloBAU` path).
4. Push to `main` (or trigger **Actions → Deploy web app to GitHub Pages → Run workflow**).

## Verification Scripts

```bash
# Signaling server
cd signaling-server && npm run typecheck && npm run lint && npm test && npm run build

# Frontend web app
cd web && npm run typecheck && npm run lint && npm test && npm run build
```

See [signaling-server/README.md](./signaling-server/README.md) for the complete Socket.io event contract.
