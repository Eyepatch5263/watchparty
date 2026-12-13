# WebSocket protocol v1

All WebSocket frames are JSON envelopes: `{"v":1,"type":"…","eventId":"…","requestId":"…","roomId":"…","sentAt":<server Unix ms>,"payload":{}}`. `eventId` is unique per event; playback intents also have a `commandId`; `version` is the monotonic room state version. The server ignores duplicate event IDs, rejects unknown versions/types, enforces a 64 KiB frame cap and serializes commits per room.

## REST/bootstrap

- `POST /v1/rooms` body `{source,contentId,title,displayName,creator}`. `creator:"extension"` creates an authenticated host member and returns `{room,member,resumeToken,ticket}`. `creator:"web"` creates the room and returns `{room,claimCode}`; the one-time short-lived host claim is shown only on that creator's room page.
- `POST /v1/rooms/{code}/join` body `{source,contentId,displayName}`; server verifies exact content identity and returns `{room,member,resumeToken,ticket}`.
- `POST /v1/rooms/{code}/claim` body `{claimCode,source,contentId,displayName}`; consumes the one-use host claim and returns host credentials.
- `POST /v1/rooms/{code}/ticket` body `{resumeToken}`; returns a fresh one-use ticket for reconnecting an existing member.
- `GET /v1/rooms/{code}` returns public room details and current presence (no ticket or secrets).
- `GET /healthz` returns readiness.
- `GET /ws?ticket=<single-use-short-lived-ticket>` consumes the ticket during upgrade; long-lived resume credentials never appear in the WebSocket URL.

## Connection and room

- `connection.ready` server → client: `{member,room}` authoritative snapshot and membership.
- `connection.ping` client → server: `{clientSentAt}`. `connection.pong` echoes it plus `serverReceivedAt` and `serverSentAt` for NTP-style clock estimation.
- `room.state` server → client: `{room,playback,members}`; sent at join/reconnect and on version-gap recovery.
- `room.member_joined` / `room.member_left` server → room: `{member}`.
- `room.leave` client → server: `{}`; `error` server → client: `{code,message}`.

## Playback

- `playback.command` client → server: `{commandId,expectedVersion,action,position?,playbackRate?,rttMs?}`. Actions: `play`, `pause`, `seek`, `rate`. Host only. The client reports intent, not authoritative state.
- `playback.commit` server → room: `{commandId,originMemberId,action,state,effectiveAt}`. `state` has `{contentId,source,status,position,playbackRate,updatedAt,version}`. `effectiveAt` is a server timestamp, normally 300–500 ms ahead.
- `playback.snapshot` server → room: `{state,reason}` on join, reconnect, periodic recovery or version gap. It is not a continuous timestamp feed.
- `playback.buffering` client → server: `{buffering}`; presence indicator only, never an instruction to pause the room.
- `playback.ready` client → server: `{ready,reason?}` after local player synchronization/autoplay handling.
- `command.rejected` server → client: `{commandId,code,message,currentVersion}`.

## Social events

- `chat.send` client → server: `{content,videoPosition}`. Members only, plain text, max 500 chars and rate limited.
- `chat.message` server → room: `{messageId,memberId,username,content,videoPosition,createdAt}`.
- `reaction.send` client → server: `{emoji}` from an allowlist; `reaction.broadcast` server → room: `{reactionId,memberId,username,emoji,createdAt}`. Reactions are ephemeral.

## Clock and ordering

The client sends a probe at `t0`; server receive/send timestamps are `t1,t2`; the client records `t3`. `RTT=(t3-t0)-(t2-t1)` and `offset=((t1-t0)+(t2-t3))/2`. Prefer low-RTT samples and map server time onto monotonic `performance.now()`. Reject stale versions and duplicate command/event IDs. On a version gap request/use a fresh `room.state`. A join/reconnect validates content identity before applying playback.
