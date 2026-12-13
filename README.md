# Watch Party

A Chromium companion that synchronizes playback commands while every participant watches the original page in their own browser. It does not proxy, host or redistribute video.

## Current slice

- Chromium Manifest V3 extension with YouTube and explicitly enabled generic HTML5 adapters.
- Go REST/WebSocket service; server-authoritative room state, host-only Play/Pause/Seek, room matching, presence, buffering, chat/reactions and reconnect recovery.
- Responsive Next.js room creation/invitation companion.
- See [development guide](docs/development.md), [WebSocket protocol](docs/websocket-protocol.md), [player adapters](docs/player-adapters.md), [architecture](architecture.md), and [requirements](requirements.md).

## Quick start

Requirements: Go 1.25+, Node 22+, pnpm 11+, Chromium.

1. `pnpm install`
2. `cd backend && go run ./cmd/server` (defaults to `:8080`; rooms work in memory when `DATABASE_URL` is absent)
3. In another terminal, `pnpm --filter watchparty-web dev` (site at `http://localhost:3000`)
4. `pnpm build:extension`, then load `extension/dist` as an unpacked extension at `chrome://extensions`.
5. Open the same YouTube video in two separate Chrome profiles, create a room in one profile and join its code in the other. Generic sites require the extension's explicit per-site enable action.

For a persistent server, configure the compatible `DATABASE_URL`; in this managed project the provisioned database is MySQL-compatible, while the storage interface is kept replaceable. Production needs a persistent Go host, HTTPS/WSS, explicit origin allowlists and a production extension API origin; the sandbox's forwarded Preview URL is ephemeral and not a deploy target.

## Checks

`pnpm build:web`, `pnpm build:extension`, `pnpm test:extension`, and `cd backend && go test ./...`. The integration tests use real local HTTP/WebSocket handlers; browser-specific validation is documented separately and must not be inferred from a passing compile.
