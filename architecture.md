# Watch Party — Architecture & Design

## Product boundary

Watch Party synchronizes player metadata and commands only. Video remains on YouTube or the participant's own HTML5 page; no video bytes, cookies, credentials, DRM data, or protected content are collected or relayed. The first shippable slice is a real, host-authoritative room with two or more extension profiles, YouTube and generic HTML5 adapters, Play/Pause/Seek, participant presence, chat/reactions, reconnect and recovery snapshots.

## System shape

- `extension/`: Manifest V3, React/TypeScript overlay in a Shadow DOM, popup, background service worker, player-adapter registry, clock/sync engine, and typed extension messages. YouTube is statically matched; generic HTML5 support is injected only after the user grants host access for the current site. The service worker owns one WebSocket per extension profile, persists room intent and resume credentials in `chrome.storage.local`, and recovers on worker restart/alarms.
- `backend/`: Go modular monolith. REST creates/joins rooms and issues one-use, short-lived WebSocket tickets. A versioned JSON WebSocket protocol carries room state, presence, playback commits, buffering, chat and reactions. Per-room mutexes serialize commands; each client has a bounded outbound queue and independent read/write loops. No network writes occur while room state is locked.
- `web/`: Next.js/React/TypeScript/Tailwind companion site for creating a room from a YouTube URL, viewing room details, copying invitations, and joining instructions. It never embeds or streams video. API/WebSocket origin is configurable and derives the current Cloud Preview API endpoint only in development.
- `shared/protocol/`: canonical protocol examples and event documentation.
- `docs/`: development, player-adapter and protocol guides.

## Playback and reliability model

1. Server-assigned member IDs and roles are bound to a random resume secret; room codes are cryptographically random. REST exchanges the secret for a single-use ticket, never a long-lived URL credential.
2. The server is authoritative. A local player action is an intent with an event/command ID and expected state version. Only the host may issue playback intents. Server validation checks membership, host role, content identity, schema, rate limits and version before incrementing the room version and broadcasting a commit.
3. Commits include a server `effectiveAt` 300–500 ms ahead. Host and guests apply commits at the scheduled time; the host does not bypass the server. Content mismatch is a hard non-ready state, not a simulated synchronization.
4. Clock probes use NTP-style four timestamps: `RTT=(t3-t0)-(t2-t1)` and `offset=((t1-t0)+(t2-t3))/2`. The client records monotonic `performance.now()` anchors, retains a bounded sample window, and chooses the lowest-RTT measurements to estimate server time.
5. Expected position is committed position plus server elapsed time times playback rate while playing, and committed position while paused. A 2-second drift loop ignores <250 ms, applies short bounded rate correction from 250 ms to 1.5 s, and seeks above 1.5 s. It restores the original rate and observes cooldown, buffering, active seeks, duration and player capabilities.
6. Remote event suppression is causal: command ID, target state/position, version and observed player state are correlated. A short timer alone is never the suppression mechanism. Duplicate event IDs and stale/out-of-order versions are discarded; version gaps request a fresh snapshot.
7. Buffering is member-local and never pauses the room. A resumed player requests/reapplies the authoritative snapshot. Reconnect uses exponential backoff with jitter, a new one-use ticket, and fresh state/content validation before readiness.
8. Live rooms are in-memory, with persistence behind a store interface for room recovery where configured. Chat messages can use the same store; reactions remain ephemeral. The initial integration targets the project's provisioned MySQL-compatible database rather than the prompt's preferred PostgreSQL because the managed Webdev database is MySQL-compatible; the repository keeps storage isolated so a PostgreSQL driver can replace it without changing protocol/domain code. If no DSN is supplied for local tests, in-memory room storage remains real runtime behavior (rooms work; process restart loses them), not a simulated client.

## Security and permissions

- YouTube needs only `https://www.youtube.com/*` by default. Generic sites use `activeTab`, `scripting` and optional per-origin host permission requested after an explicit user click.
- The background validates extension message types and sender context; page `postMessage` is never treated as an extension command. The content script can submit player intents only; the backend remains the authority.
- WebSocket origins are checked, payloads are bounded, tickets are one-use and short-lived, invite codes are random, and REST/WS actions have rate limits. User text is rendered as text. No broad always-on `<all_urls>` content-script permission.

## Visual design

The user-specified direction is a premium dark media companion: charcoal and neutral-gray surfaces, crisp typography, subtle borders, restrained accent color, compact controls, and clear connection/buffering/autoplay states. The overlay is a draggable, resizable floating panel that avoids the center of the video, collapses to a compact presence/status pill, persists geometry locally, and repositions into a fullscreen container when possible. If the fullscreen element cannot contain an extension overlay, explain that Escape returns the room controls. Respect reduced motion, keyboard access, narrow screens and touch targets. The website is a focused editorial layout—not a generic analytics dashboard—with the room/video identity as the primary hierarchy and one clear action per state.

Brand essence: “The room around the video, not another video player.” Personality: composed, social, dependable. Ownable accent: electric mint `#9be7c4`, used sparingly for ready/active states. Wordmark concept: `watch` + `party` in a compact lower-case wordmark, with a two-person/paired-play glyph made from two offset arcs. Headlines are direct and human (“Same video. Same moment.”); CTAs name the action (“Create a room”, “Join on YouTube”).

## Development and validation

- Root uses pnpm; web and extension are separately buildable. Go modules are pinned in `backend/go.mod`.
- `go test ./...` exercises clock-independent server behavior, authorization, idempotency, content mismatch, ticket use, and WebSocket synchronization. Extension unit tests cover clock math, expected-position/drift thresholds and duplicate suppression. `pnpm test` checks UI/protocol logic. Build extension into `extension/dist` for unpacked Chrome loading.
- Integration verification uses an actual Go WebSocket server and two independent Chromium user-data directories, each with its own installed unpacked extension; HTML5 playback can be verified with a local fixture. YouTube adapter capability is exercised against the real YouTube player when the browser network/player permits it. Report browser restrictions or autoplay failures explicitly rather than calling compile-only evidence an E2E pass.
- A production deployment must configure HTTPS/WSS, a persistent database DSN, allowed web/extension origins and separately host the Go backend. The task sandbox preview is ephemeral and is not a production deployment.
