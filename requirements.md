# Watch Party — Product Requirements

## Product principles

- Synchronize playback state, never video content. Each participant watches the original page in their own browser.
- Keep website, extension and streaming-platform adapters separate. Never claim support for an adapter that cannot control the actual player.
- Host controls playback initially. Server authorization and committed state—not client UI—are authoritative.
- Keep the injected overlay primary; the companion website creates rooms, shares invitations and explains how to join on the participant's streaming page.

## First vertical slice (YouTube + generic HTML5)

1. Build a Manifest V3 Chromium extension with a React/TypeScript popup and Shadow-DOM overlay, a background-owned WebSocket, typed messages, persisted room intent, and service-worker recovery.
2. Detect YouTube video identity from supported watch/live/short URL forms and control the real YouTube player. Detect the active generic HTML5 video using visibility, size, duration and playback activity. Do not choose an arbitrary hidden video.
3. Support user-authorized per-origin injection for generic HTML5 sites; do not request broad permanent website access.
4. Let a host create a room from the current video or companion site, share/copy an invitation, and let another independent browser profile join the same room only when its source/content identity matches.
5. Implement synchronized Play, Pause and Seek through the Go WebSocket backend. The backend validates membership, host role, event/command IDs, content, state version, rate limits and input size. The host also applies only server commits.
6. Include room name/code, host marker, participants/presence, connection/sync/buffering state, host controls, chat and emoji reactions, copy invite, minimize/close, draggable/resizable/collapsible overlay and a useful autoplay-blocked “Click to synchronize” action.
7. Keep chat on the real WebSocket transport and render safely as text; reactions are ephemeral. Buffering by one participant never pauses other members.
8. The companion site provides responsive room creation from YouTube URLs, room/invitation details, copy-link behavior and explicit join instructions; it does not stream or embed the video.
9. Support same-room reconnect, extension service-worker restart recovery, join-midway synchronization, content mismatch rejection, autoplay rejection reporting, and host-only command enforcement.
10. Polish visual hierarchy, spacing, restrained animations, responsive/touch behavior, fullscreen-aware placement/fallback and interaction feedback without removing an implemented feature.

## Reliability acceptance

- Estimate clock offset with NTP-style timestamps and monotonic client timing; prefer low-RTT samples.
- Correct drift about every two seconds: ignore below 250 ms, gradual/stronger rate correction from 250 ms to 1.5 s, seek above 1.5 s; restore original rate and observe cooldown.
- Do not fight buffering, active user seeks or unsupported player capabilities.
- Deduplicate by event/command IDs and causally associate remote player events; never use only a short timeout.
- Serialize commands and ignore stale versions; resync from an authoritative snapshot on version gaps or reconnect.
- Use bounded outbound queues, heartbeat, reconnect exponential backoff and jitter, input limits, origin checks and short-lived single-use WebSocket tickets.

## Explicitly not part of this slice

Netflix, Prime Video, Disney+, authentication/accounts, host transfer, room settings, full production deployment, durable chat history, and broad browser support beyond Chromium are not advertised as implemented. Do not add bypasses for DRM or protected content. Store room state only as needed for active-room and reconnect behavior; document any runtime mode that loses rooms after process restart.

## Design

Dark-first, compact media companion: charcoal surfaces, neutral grays, subtle borders and sparing mint accent. Prioritize readable controls and unobstructed video over decoration. Overlay geometry persists locally. Respect reduced motion and accessible keyboard/focus behavior. Fullscreen controls move into a compatible fullscreen container when possible; otherwise provide a clear fallback.
