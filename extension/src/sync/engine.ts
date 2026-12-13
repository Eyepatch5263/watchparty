import { ClockEstimator, effectiveLeadMs } from "./clock";
import { decideDrift, expectedPosition } from "./drift";
import { RemoteEventGuard } from "./remote-guard";
import type { ChatMessage, LocalPlayerEvent, Participant, PlaybackState, PlayerAdapter, PlayerSnapshot, Reaction, RoomView, ServerEnvelope, SessionState } from "../types/protocol";

type Sender = (message: Record<string, unknown>) => void;
type StateListener = (state: SessionState) => void;

type PlaybackCommit = { commandId: string; originMemberId: string; action: "play" | "pause" | "seek" | "rate"; state: PlaybackState; effectiveAt: number };

const allowedColors = new Set(["play", "pause", "seek", "rate"]);

export class SyncEngine {
  readonly clock = new ClockEstimator();
  readonly guard = new RemoteEventGuard();
  private sender: Sender;
  private listener: StateListener;
  private adapter: PlayerAdapter;
  private session: SessionState = { connection: "disconnected", sync: "idle", chat: [], reactions: [] };
  private unsubscribers: Array<() => void> = [];
  private probeTimer: number | null = null;
  private driftTimer: number | null = null;
  private rateRestoreTimer: number | null = null;
  private restoreRateValue: number | null = null;
  private lastCorrectionPerf = 0;
  private lastIntent = new Map<string, number>();
  private syncInFlight = new Map<string, Promise<void>>();
  private latestSnapshot: PlayerSnapshot;
  private destroyed = false;

  constructor(adapter: PlayerAdapter, sender: Sender, listener: StateListener) {
    this.adapter = adapter;
    this.sender = sender;
    this.listener = listener;
    this.latestSnapshot = adapter.getSnapshot();
    for (const event of ["play", "pause", "seek", "rate", "buffering", "ready", "ended"] as LocalPlayerEvent[]) {
      this.unsubscribers.push(adapter.subscribe(event, (snapshot) => this.onPlayerEvent(event, snapshot)));
    }
    this.driftTimer = window.setInterval(() => this.checkDrift(), 2000);
  }

  getState(): SessionState { return structuredClone(this.session); }

  updateConnection(connection: SessionState["connection"], error?: string): void {
    this.session = { ...this.session, connection, ...(error ? { error } : {}) };
    if (connection === "connected") this.startClockProbes(); else this.stopClockProbes();
    this.emit();
  }

  attachRoom(room: RoomView, member: Participant): void {
    if (this.session.room?.code !== room.code) this.guard.reset();
    this.session = { ...this.session, room, member, error: undefined, connection: this.session.connection === "connected" ? "connected" : "connecting", sync: "syncing", autoplayBlocked: false };
    this.clock.clear();
    this.guard.observeVersion(room.playback.version);
    this.emit();
    this.startClockProbes();
    void this.synchronize(room, "join");
  }

  leave(): void {
    this.stopClockProbes();
    this.cancelRateRestore();
    this.guard.reset();
    this.session = { connection: "disconnected", sync: "idle", chat: [], reactions: [] };
    this.emit();
  }

  handleEnvelope(envelope: ServerEnvelope): void {
    if (this.destroyed || envelope.v !== 1) return;
    if (envelope.eventId && !this.guard.rememberEvent(envelope.eventId)) return;
    switch (envelope.type) {
      case "connection.ready": {
        const payload = envelope.payload as { member?: Participant; room?: RoomView };
        this.updateConnection("connected");
        if (payload.room && payload.member) this.attachRoom(payload.room, payload.member);
        break;
      }
      case "connection.pong": {
        const payload = envelope.payload as { clientSentAt: number; serverReceivedAt: number; serverSentAt: number };
        const probe = this.clock.acceptProbe(envelope.eventId, payload.serverReceivedAt, payload.serverSentAt);
        if (probe) this.emit();
        break;
      }
      case "room.state": {
        const payload = envelope.payload as { room?: RoomView; reason?: string };
        if (payload.room) this.receiveRoomState(payload.room, payload.reason ?? "update");
        break;
      }
      case "room.member_joined": {
        const payload = envelope.payload as { member: Participant };
        this.updateRoom((room) => ({ ...room, members: room.members.some((member) => member.id === payload.member.id) ? room.members : [...room.members, payload.member] }));
        break;
      }
      case "room.member_left": {
        const payload = envelope.payload as { memberId: string };
        this.updateRoom((room) => ({ ...room, members: room.members.map((member) => member.id === payload.memberId ? { ...member, online: false, buffering: false, ready: false } : member) }));
        break;
      }
      case "playback.commit": {
        const payload = envelope.payload as PlaybackCommit;
        this.receiveCommit(payload);
        break;
      }
      case "playback.snapshot": {
        const payload = envelope.payload as { state?: PlaybackState; room?: RoomView; reason?: string };
        if (payload.room) this.receiveRoomState(payload.room, payload.reason ?? "snapshot");
        if (payload.state) this.receiveSnapshot(payload.state, payload.reason ?? "recovery");
        break;
      }
      case "chat.message": {
        const message = envelope.payload as ChatMessage;
        if (this.session.chat.some((item) => item.messageId === message.messageId)) break;
        this.session = { ...this.session, chat: [...this.session.chat, message].slice(-100) };
        this.emit();
        break;
      }
      case "reaction.broadcast": {
        const reaction = envelope.payload as Reaction;
        if (this.session.reactions.some((item) => item.reactionId === reaction.reactionId)) break;
        this.session = { ...this.session, reactions: [...this.session.reactions, reaction].slice(-12) };
        this.emit();
        window.setTimeout(() => { this.session = { ...this.session, reactions: this.session.reactions.filter((item) => item.reactionId !== reaction.reactionId) }; this.emit(); }, 3500);
        break;
      }
      case "command.rejected": {
        const payload = envelope.payload as { code: string; message: string; currentVersion: number };
        this.session = { ...this.session, error: payload.message, sync: "syncing" };
        this.emit();
        this.requestSnapshot();
        break;
      }
      case "error": {
        const payload = envelope.payload as { message?: string };
        this.session = { ...this.session, error: payload.message ?? "The server rejected an event." };
        this.emit();
        break;
      }
    }
  }

  resynchronizeFromGesture(): void {
    if (this.session.room) void this.synchronize(this.session.room, "gesture");
  }

  sendChat(content: string, videoPosition: number): void { this.send("chat.send", { content: content.slice(0, 500), videoPosition: Math.max(0, videoPosition) }); }
  sendReaction(emoji: string): void { this.send("reaction.send", { emoji }); }
  requestPlayback(action: "play" | "pause" | "seek" | "rate", values: { position?: number; playbackRate?: number } = {}): void {
    if (!this.session.room || !this.session.member) return;
    this.submitCommand(action, { ...values, position: values.position ?? this.latestSnapshot.position });
  }

  destroy(): void {
    this.destroyed = true;
    this.stopClockProbes();
    if (this.driftTimer !== null) window.clearInterval(this.driftTimer);
    this.driftTimer = null;
    this.cancelRateRestore();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    this.adapter.destroy();
  }

  private receiveRoomState(room: RoomView, reason: string): void {
    const current = this.session.room;
    if (current && room.code !== current.code) return;
    this.updateRoom(() => room);
    const version = room.playback.version;
    const oldVersion = current?.playback.version ?? 0;
    if (!current || reason === "join" || reason === "reconnect" || version > oldVersion) {
      this.guard.observeVersion(version);
      void this.synchronize(room, reason);
    }
  }

  private receiveSnapshot(state: PlaybackState, reason: string): void {
    const room = this.session.room;
    if (!room || state.contentId !== room.contentId || state.version < room.playback.version) return;
    const updatedRoom = { ...room, playback: state };
    this.session = { ...this.session, room: updatedRoom };
    this.guard.observeVersion(state.version);
    if (reason === "periodic") {
      const snapshot = this.adapter.getSnapshot();
      const expected = expectedPosition(state, this.clock.serverNow(), snapshot.duration);
      if (snapshot.status !== state.status || Math.abs(snapshot.position - expected) > 1.5) {
        void this.synchronize(updatedRoom, reason);
      }
    } else if (reason === "reconnect" || reason === "version_gap") {
      void this.synchronize(updatedRoom, reason);
    }
    this.emit();
  }

  private receiveCommit(commit: PlaybackCommit): void {
    const room = this.session.room;
    if (!room || !commit?.state || commit.state.contentId !== room.contentId || !allowedColors.has(commit.action)) return;
    const currentVersion = room.playback.version;
    if (commit.state.version <= currentVersion) return;
    if (currentVersion > 0 && commit.state.version !== currentVersion + 1) { this.requestSnapshot(); return; }
    if (!this.guard.observeVersion(commit.state.version)) return;
    const nextRoom = { ...room, playback: commit.state };
    this.session = { ...this.session, room: nextRoom, error: undefined, autoplayBlocked: false, sync: "syncing", latestCommit: { version: commit.state.version, commandId: commit.commandId, effectiveAt: commit.effectiveAt } };
    this.emit();
    this.scheduleCommit(commit);
  }

  private scheduleCommit(commit: PlaybackCommit): void {
    const delay = Math.max(0, this.clock.toLocalPerformance(commit.effectiveAt) - performance.now());
    window.setTimeout(() => {
      if (this.destroyed || this.session.room?.playback.version !== commit.state.version) return;
      const target = commit.state.status;
      const expected = expectedPosition(commit.state, this.clock.serverNow(), this.latestSnapshot.duration);
      this.guard.mark({ commandId: commit.commandId, version: commit.state.version, action: commit.action, expectedPosition: commit.action === "seek" ? commit.state.position : (commit.action === "play" || commit.action === "pause" ? expected : undefined), expectedStatus: commit.action === "play" ? "PLAYING" : commit.action === "pause" ? "PAUSED" : undefined, issuedAtPerf: performance.now() });
      void this.applyAction(commit.action, commit.state, expected, target === "PLAYING");
    }, delay);
  }

  private synchronize(room: RoomView, reason: string): Promise<void> {
    const key = `${room.code}:${room.playback.version}`;
    const active = this.syncInFlight.get(key);
    if (active) return active;
    const task = this.performSynchronization(room, reason).finally(() => this.syncInFlight.delete(key));
    this.syncInFlight.set(key, task);
    return task;
  }

  private async performSynchronization(room: RoomView, reason: string): Promise<void> {
    if (this.destroyed || !this.session.member) return;
    this.session = { ...this.session, sync: "syncing", error: undefined };
    this.emit();
    await this.clock.waitForSamples(3, 1500);
    if (this.destroyed || this.session.room?.code !== room.code) return;
    const snapshot = this.adapter.getSnapshot();
    this.latestSnapshot = snapshot;
    if (snapshot.source !== room.source || snapshot.contentId !== room.contentId) {
      this.session = { ...this.session, sync: "mismatch", error: "Open the exact video from this room before synchronizing." };
      this.send("playback.ready", { ready: false, reason: "content_mismatch" });
      this.emit();
      return;
    }
    if (!snapshot.ready) {
      this.session = { ...this.session, sync: snapshot.buffering ? "buffering" : "syncing" };
      this.emit();
      return;
    }
    const state = room.playback;
    const expected = expectedPosition(state, this.clock.serverNow(), snapshot.duration);
    const commandId = `recovery-${state.version}-${Math.round(expected * 10)}-${Math.floor(performance.now())}`;
    const action = state.status === "PLAYING" ? "play" : "pause";
    this.guard.mark({ commandId, version: state.version, action, expectedPosition: expected, expectedStatus: state.status, issuedAtPerf: performance.now() }, 10_000);
    try {
      const seekThreshold = reason === "periodic" || reason === "player_ready" ? 1.5 : 0.35;
      if (Math.abs(snapshot.position - expected) > seekThreshold) this.adapter.seek(expected);
      if (state.status === "PLAYING") {
        if (snapshot.status !== "PLAYING") await this.adapter.play();
      } else if (snapshot.status === "PLAYING") {
        this.adapter.pause();
      }
      this.session = { ...this.session, sync: "in-sync", autoplayBlocked: false, error: undefined };
      this.send("playback.ready", { ready: true });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Playback could not be started automatically.";
      const blocked = /autoplay|blocked|click|notallowed/i.test(message);
      this.session = { ...this.session, sync: blocked ? "autoplay-blocked" : "syncing", autoplayBlocked: blocked, error: message };
      this.send("playback.ready", { ready: false, reason: blocked ? "autoplay_blocked" : "player_error" });
    }
    this.emit();
  }

  private async applyAction(action: PlaybackCommit["action"], state: PlaybackState, position: number, playing: boolean): Promise<void> {
    try {
      if (action === "seek") this.adapter.seek(state.position);
      else if (action === "rate") { this.cancelRateRestore(); this.adapter.setPlaybackRate(state.playbackRate); }
      else if (action === "play") { if (Math.abs(this.latestSnapshot.position - position) > 0.75) this.adapter.seek(position); await this.adapter.play(); }
      else if (action === "pause") { if (Math.abs(this.latestSnapshot.position - position) > 0.75) this.adapter.seek(position); this.adapter.pause(); }
      this.latestSnapshot = this.adapter.getSnapshot();
      if (playing && this.latestSnapshot.buffering) this.session = { ...this.session, sync: "buffering" };
      else this.session = { ...this.session, sync: "in-sync", autoplayBlocked: false, error: undefined };
      this.send("playback.ready", { ready: true });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The player could not apply the room command.";
      const blocked = /autoplay|blocked|click|notallowed/i.test(message);
      this.session = { ...this.session, sync: blocked ? "autoplay-blocked" : "syncing", autoplayBlocked: blocked, error: message };
      this.send("playback.ready", { ready: false, reason: blocked ? "autoplay_blocked" : "player_error" });
    }
    this.emit();
  }

  private onPlayerEvent(event: LocalPlayerEvent, snapshot: PlayerSnapshot): void {
    this.latestSnapshot = snapshot;
    if (event === "buffering") {
      this.session = { ...this.session, sync: snapshot.buffering ? "buffering" : "in-sync" };
      this.send("playback.buffering", { buffering: snapshot.buffering });
      this.emit();
      return;
    }
    if (event === "ready") {
      this.send("playback.buffering", { buffering: false });
      if (this.session.room && this.session.member && this.session.sync !== "in-sync") {
        void this.synchronize(this.session.room, "player_ready");
      }
      return;
    }
    if (event === "ended") { if (this.session.room && this.session.room.playback.status === "PLAYING") this.requestPlayback("pause"); return; }
    if (!this.session.room || !this.session.member || this.session.connection !== "connected") return;
    if (this.guard.shouldSuppress(event, snapshot)) return;
    if (this.session.member.role !== "host") {
      this.session = { ...this.session, error: "Only the host can control playback. Returning to the room's shared position." };
      this.emit();
      window.setTimeout(() => this.requestSnapshot(), 200);
      return;
    }
    const action = event === "play" ? "play" : event === "pause" ? "pause" : event === "seek" ? "seek" : event === "rate" ? "rate" : null;
    if (!action) return;
    if (action === "pause" && this.session.room.playback.status === "PAUSED" || action === "play" && this.session.room.playback.status === "PLAYING") return;
    this.submitCommand(action, { position: snapshot.position, playbackRate: snapshot.playbackRate });
  }

  private submitCommand(action: "play" | "pause" | "seek" | "rate", values: { position?: number; playbackRate?: number }): void {
    if (!this.session.room || !this.session.member) return;
    const position = Math.max(0, values.position ?? this.latestSnapshot.position);
    const fingerprint = `${action}:${Math.round(position * 4) / 4}:${Math.round((values.playbackRate ?? 1) * 100)}`;
    const now = performance.now();
    if (now - (this.lastIntent.get(fingerprint) ?? -1000) < 300) return;
    this.lastIntent.set(fingerprint, now);
    this.send("playback.command", { commandId: crypto.randomUUID(), expectedVersion: this.session.room.playback.version, action, ...(action === "seek" ? { position } : {}), ...(action === "rate" ? { playbackRate: values.playbackRate ?? 1 } : {}), rttMs: this.clock.rttMs });
  }

  private checkDrift(): void {
    const room = this.session.room;
    if (!room || !this.session.member || this.session.connection !== "connected" || this.session.sync === "mismatch") return;
    const snapshot = this.adapter.getSnapshot();
    this.latestSnapshot = snapshot;
    if (snapshot.source !== room.source || snapshot.contentId !== room.contentId) { this.session = { ...this.session, sync: "mismatch", error: "The open video changed. Rejoin this room on its shared video." }; this.emit(); return; }
    if (snapshot.buffering || snapshot.seeking) return;
    const expected = expectedPosition(room.playback, this.clock.serverNow(), snapshot.duration);
    if (room.playback.status === "PAUSED" && snapshot.status === "PLAYING") {
      this.applyLocalCorrection("pause", room.playback, expected);
      return;
    }
    if (room.playback.status === "PLAYING" && snapshot.status === "PAUSED") {
      this.applyLocalCorrection("play", room.playback, expected);
      return;
    }
    const action = decideDrift({ expectedPosition: expected, actualPosition: snapshot.position, duration: snapshot.duration, originalRate: room.playback.playbackRate, status: room.playback.status, buffering: snapshot.buffering, seeking: snapshot.seeking, nowPerf: performance.now(), lastCorrectionPerf: this.lastCorrectionPerf });
    if (action.kind === "none") return;
    this.lastCorrectionPerf = performance.now();
    if (action.kind === "seek") {
      const commandId = `drift-${room.playback.version}-${Math.floor(this.lastCorrectionPerf)}`;
      this.guard.mark({ commandId, version: room.playback.version, action: "seek", expectedPosition: action.position, issuedAtPerf: this.lastCorrectionPerf });
      try { this.adapter.seek(action.position); this.session = { ...this.session, sync: "syncing" }; } catch { /* player capability may change while page is transitioning */ }
    } else {
      if (this.restoreRateValue === null) this.restoreRateValue = room.playback.playbackRate;
      try { this.adapter.setPlaybackRate(action.rate); this.session = { ...this.session, sync: "syncing" }; } catch { return; }
      this.cancelRestoreTimerOnly();
      this.rateRestoreTimer = window.setTimeout(() => this.restoreRate(), action.correctionMs);
    }
    this.emit();
  }

  private applyLocalCorrection(action: "play" | "pause", state: PlaybackState, expected: number): void {
    const commandId = `state-correction-${state.version}-${Math.floor(performance.now())}`;
    this.guard.mark({ commandId, version: state.version, action, expectedStatus: state.status, expectedPosition: expected, issuedAtPerf: performance.now() });
    if (action === "pause") this.adapter.pause(); else void this.adapter.play().catch((cause) => { this.session = { ...this.session, sync: "autoplay-blocked", autoplayBlocked: true, error: cause instanceof Error ? cause.message : "Click synchronize to resume." }; this.emit(); });
  }

  private restoreRate(): void {
    if (this.restoreRateValue !== null) { try { this.adapter.setPlaybackRate(this.restoreRateValue); } catch { /* adapter may have disappeared */ } }
    this.restoreRateValue = null; this.rateRestoreTimer = null;
  }
  private cancelRestoreTimerOnly(): void { if (this.rateRestoreTimer !== null) window.clearTimeout(this.rateRestoreTimer); this.rateRestoreTimer = null; }
  private cancelRateRestore(): void { this.cancelRestoreTimerOnly(); if (this.restoreRateValue !== null) { try { this.adapter.setPlaybackRate(this.restoreRateValue); } catch { /* player may have disappeared */ } }; this.restoreRateValue = null; }

  private startClockProbes(): void {
    this.stopClockProbes();
    const probe = () => { if (this.session.connection === "connected") { const request = this.clock.beginProbe(); this.send("connection.ping", { clientSentAt: request.t0Epoch }, request.id); } };
    probe();
    let burst = 0;
    this.probeTimer = window.setInterval(() => {
      probe();
      if (++burst >= 3) {
        if (this.probeTimer !== null) window.clearInterval(this.probeTimer);
        this.probeTimer = window.setInterval(probe, 5000);
      }
    }, 200);
  }
  private stopClockProbes(): void { if (this.probeTimer !== null) window.clearInterval(this.probeTimer); this.probeTimer = null; }

  private requestSnapshot(): void { this.send("room.sync_request", { knownVersion: this.session.room?.playback.version ?? 0 }); }
  private send(type: string, payload: unknown, eventId: string = crypto.randomUUID()): void { if (!this.session.room) return; this.sender({ type: "WS_SEND", eventType: type, eventId, payload, roomCode: this.session.room.code }); }
  private updateRoom(update: (room: RoomView) => RoomView): void { if (!this.session.room) return; this.session = { ...this.session, room: update(this.session.room) }; this.emit(); }
  private emit(): void { this.listener(this.getState()); }
}
