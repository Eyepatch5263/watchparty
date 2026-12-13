# Development

## Components

- `web/` is the Next.js companion (port 3000).
- `backend/` is the Go HTTP/WebSocket server (port 8080).
- `extension/` is the MV3 React/TypeScript extension. Its source talks only to the Go API and current page player.

## Local run

```sh
pnpm install
(cd backend && go run ./cmd/server)
pnpm --filter watchparty-web dev
pnpm build:extension
```

Load `extension/dist` through `chrome://extensions` → Developer mode → Load unpacked. The extension defaults to `http://127.0.0.1:8080`; set `VITE_API_BASE_URL` and `VITE_WEB_BASE_URL` before building for another HTTPS/WSS server. The extension manifest includes the resulting API origin. Do not ship an ephemeral Preview hostname as a production API URL.

To run multiple clients, use separate Chromium profiles (or separate `--user-data-dir` directories) and load the same unpacked extension in both. On YouTube, open the same video ID in each profile. For generic HTML5, click “Enable on this site” in the extension and approve that exact origin before injection.

## Database

The managed Webdev database is MySQL-compatible. With `DATABASE_URL` present, the Go service creates only additive application tables and persists rooms/members/chat for recovery; without it, rooms use the in-memory store and survive WebSocket reconnects but not a backend process restart. `DATABASE_URL` is read from process environment and is never exposed to the browser. The implementation expects a MySQL URL (`mysql://user:pass@host:port/database?ssl=...`).

The product prompt preferred PostgreSQL. This project uses the provisioned MySQL-compatible database because that is the only managed database exposed to this project; storage is behind an interface to support a PostgreSQL implementation later. No destructive schema changes are part of startup.

## Verification

```sh
pnpm build:web
pnpm build:extension
pnpm test:extension
(cd backend && go test ./...)
manus-test-db run --empty -- sh -c 'cd backend && WATCHPARTY_DB_INTEGRATION=1 go test ./internal/storage -run MySQL'
```

The isolated DB command is optional if `manus-test-db` / `tidb-server` are unavailable. Do not use the managed shared database for destructive tests. E2E verification should create a room with one profile, join from a second, and assert actual pause/play/seek changes on each page—not just matching UI state.
