// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { SyncEngine } from "./engine";
import type { LocalPlayerEvent, PlayerAdapter, PlayerSnapshot, RoomView, Participant } from "../types/protocol";

function createMockAdapter(snapshot: PlayerSnapshot) {
  const listeners = new Map<LocalPlayerEvent, Set<(s: PlayerSnapshot) => void>>();
  let current = { ...snapshot };
  const adapter: PlayerAdapter = {
    platform: "youtube",
    detect: () => true,
    getSnapshot: () => current,
    play: vi.fn(async () => {
      current = { ...current, status: "PLAYING" };
    }),
    pause: vi.fn(() => {
      current = { ...current, status: "PAUSED" };
    }),
    seek: vi.fn((pos: number) => {
      current = { ...current, position: pos };
    }),
    setPlaybackRate: vi.fn((rate: number) => {
      current = { ...current, playbackRate: rate };
    }),
    getPlaybackRate: () => current.playbackRate,
    subscribe: (event, cb) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
      return () => listeners.get(event)?.delete(cb);
    },
    destroy: vi.fn(),
  };
  return {
    adapter,
    setSnapshot: (next: Partial<PlayerSnapshot>) => {
      current = { ...current, ...next };
    },
    emit: (event: LocalPlayerEvent) => {
      for (const cb of listeners.get(event) ?? []) cb(current);
    },
  };
}

describe("SyncEngine buffering loop prevention", () => {
  it("does not hard-seek on periodic snapshots or ready events when drift is under 1.5s", async () => {
    const now = Date.now();
    const { adapter, emit } = createMockAdapter({
      source: "youtube",
      contentId: "abc",
      title: "Test",
      position: 10.6,
      duration: 120,
      playbackRate: 1,
      status: "PLAYING",
      buffering: false,
      seeking: false,
      ready: true,
    });

    const engine = new SyncEngine(adapter, vi.fn(), vi.fn());
    const member: Participant = { id: "m1", name: "Viewer", role: "guest", online: true, buffering: false, ready: true, joinedAt: now };
    const room: RoomView = {
      code: "ROOM1",
      source: "youtube",
      contentId: "abc",
      title: "Test",
      hostId: "m0",
      createdAt: now,
      members: [member],
      playback: {
        source: "youtube",
        contentId: "abc",
        status: "PLAYING",
        position: 10.0,
        playbackRate: 1,
        updatedAt: now,
        version: 1,
      },
    };

    engine.updateConnection("connected");
    engine.attachRoom(room, member);
    // Simulate ready event while already in-sync / small drift (0.6s)
    emit("ready");

    engine.handleEnvelope({
      v: 1,
      type: "playback.snapshot",
      eventId: "snap-1",
      roomId: "ROOM1",
      sentAt: now,
      payload: { state: room.playback, reason: "periodic" },
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(adapter.seek).not.toHaveBeenCalled();
    engine.destroy();
  });

  it("deduplicates replayed chat.message events by messageId", () => {
    const now = Date.now();
    const { adapter } = createMockAdapter({
      source: "youtube",
      contentId: "abc",
      title: "Test",
      position: 10,
      duration: 120,
      playbackRate: 1,
      status: "PLAYING",
      buffering: false,
      seeking: false,
      ready: true,
    });

    const engine = new SyncEngine(adapter, vi.fn(), vi.fn());
    const msg = { messageId: "msg-1", memberId: "m1", username: "Viewer", content: "hello", videoPosition: 10, createdAt: now };

    engine.handleEnvelope({ v: 1, type: "chat.message", eventId: "ev-1", roomId: "ROOM1", sentAt: now, payload: msg });
    engine.handleEnvelope({ v: 1, type: "chat.message", eventId: "ev-2", roomId: "ROOM1", sentAt: now, payload: msg });

    expect(engine.getState().chat).toHaveLength(1);
    engine.destroy();
  });
});
