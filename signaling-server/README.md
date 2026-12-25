# Hello BAU — Signaling Server

Standalone, strictly **zero-log**, **in-memory** Socket.io signaling server for **Hello BAU** (1-to-1 anonymous WebRTC audio calls, created by Imran & Arefin).

## Privacy Guarantees (Application Layer)

- All state lives strictly in RAM (`Set` / `Map`): online count, FIFO waiting queue, and active 1-to-1 room mappings.
- No database, no file logging, no IP storage, no analytics, and no SDP/ICE payload logging.
- Only startup/shutdown lifecycle lines are emitted to stdout/stderr.
- Relay destinations are always derived server-side from the active room map (never from client-supplied target IDs).

> **Note:** Cloud hosting platforms (Render/Railway) may keep standard infrastructure-level access logs outside this application process. Review your platform's log retention settings if needed.

## Requirements

- Node.js `>= 20.0.0`

## Environment Variables

Copy `.env.example` to `.env` for reference (or set these in your Render/Railway dashboard):

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | Set to `production` in deployment. |
| `PORT` | `4000` | HTTP/WebSocket listening port (provided automatically by Render/Railway). |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` (dev only) | Comma-separated allowlist of frontend origins. **Required in production; wildcards (`*`) are rejected.** |

## Scripts

```bash
npm install        # Install dependencies
npm run dev        # Run in watch mode (tsx)
npm run typecheck  # Type-check src/ and test/
npm run lint       # Run ESLint
npm run build      # Compile TypeScript to dist/
npm start          # Run compiled production server (node dist/index.js)
npm test           # Run unit + integration tests
```

## Endpoints

### HTTP

- `GET /health` (and `HEAD /health`) → `200 OK` `{ "status": "ok" }` (`Cache-Control: no-store`)
- All other HTTP routes → `404 Not Found`

### Socket.io Events

#### Client → Server

| Event | Payload | Behavior |
| --- | --- | --- |
| `find_partner` | *(none)* | Pairs immediately with the oldest waiting peer (FIFO), or joins the queue. |
| `leave_queue` | *(none)* | Removes the socket from the waiting queue if queued. |
| `hang_up` | *(none)* | Leaves the queue or active room; notifies the partner (`partner_left`, `reason: "left"`). |
| `next_partner` | *(none)* | Exits the current room (notifies previous partner with `reason: "next"`) and re-enters matchmaking. |
| `webrtc_offer` | `{ roomId, sdp }` | Relays SDP offer (`type: "offer"`) strictly to the verified partner in `roomId`. |
| `webrtc_answer` | `{ roomId, sdp }` | Relays SDP answer (`type: "answer"`) strictly to the verified partner in `roomId`. |
| `webrtc_ice_candidate` | `{ roomId, candidate }` | Relays ICE candidate strictly to the verified partner in `roomId`. |

#### Server → Client

| Event | Payload | Description |
| --- | --- | --- |
| `online_count` | `{ count: number }` | Broadcast to all connected clients on connect/disconnect. |
| `queue_joined` | `{ position: number }` | Confirms the client is queued (1-indexed position). |
| `queue_left` | *(none)* | Confirms removal from the waiting queue. |
| `matched` | `{ roomId, partnerId, role, polite }` | Sent to both peers when paired. Newly arriving peer gets `role: "initiator", polite: false`; waiting peer gets `role: "responder", polite: true`. |
| `partner_left` | `{ roomId, reason }` | Sent when the partner leaves (`"left"`), switches (`"next"`), or disconnects (`"disconnected"`). |
| `webrtc_offer` | `{ roomId, from, sdp }` | Relayed SDP offer from active room partner. |
| `webrtc_answer` | `{ roomId, from, sdp }` | Relayed SDP answer from active room partner. |
| `webrtc_ice_candidate` | `{ roomId, from, candidate }` | Relayed ICE candidate from active room partner. |
| `signaling_error` | `{ code, message }` | Sent on invalid payload, mismatched/non-existent room relay, or duplicate call attempt. |

## Deploying on Render / Railway

- **Root Directory:** `signaling-server`
- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`
- **Environment Variables:**
  - `NODE_ENV=production`
  - `CORS_ORIGINS=https://<your-site>.netlify.app` (comma-separated for multiple domains)
