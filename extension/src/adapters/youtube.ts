import { emptySnapshot, finiteNonNegative, type LocalPlayerEvent, type PlayerAdapter, type PlayerSnapshot } from "./types";

type YouTubePlayer = HTMLElement & {
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlayerState?: () => number;
  getPlaybackRate?: () => number;
  setPlaybackRate?: (rate: number) => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  getVideoData?: () => { video_id?: string; title?: string };
};

const YT_STATE: Record<number, "PLAYING" | "PAUSED" | "BUFFERING" | "ENDED" | "UNKNOWN"> = {
  [-1]: "UNKNOWN", 0: "ENDED", 1: "PLAYING", 2: "PAUSED", 3: "BUFFERING", 5: "PAUSED",
};

const REQ_ATTR = "data-wp-yt-req";
const RES_ATTR = "data-wp-yt-res";
const CMD_EVENT = "wp:yt:cmd";

type BridgeStateResponse = {
  ok: boolean;
  hasPlayer?: boolean;
  playerState?: number;
  currentTime?: number;
  duration?: number;
  playbackRate?: number;
  videoId?: string;
  title?: string;
};

function callBridge(cmd: string, args: unknown[] = []): BridgeStateResponse | null {
  try {
    const root = document.documentElement;
    root.removeAttribute(RES_ATTR);
    root.setAttribute(REQ_ATTR, JSON.stringify({ cmd, args }));
    window.dispatchEvent(new Event(CMD_EVENT));
    const raw = root.getAttribute(RES_ATTR);
    root.removeAttribute(RES_ATTR);
    if (!raw) return null;
    return JSON.parse(raw) as BridgeStateResponse;
  } catch {
    return null;
  }
}

export function youtubeVideoId(url = location.href): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") return parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    if (host !== "youtube.com" && !host.endsWith(".youtube.com")) return "";
    const queryId = parsed.searchParams.get("v");
    if (queryId) return queryId;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (["shorts", "live", "embed"].includes(parts[0] ?? "")) return parts[1] ?? "";
  } catch { /* malformed browser location */ }
  return "";
}

export class YouTubeAdapter implements PlayerAdapter {
  readonly platform = "youtube" as const;
  private player: YouTubePlayer | null = null;
  private video: HTMLVideoElement | null = null;
  private timer: number | null = null;
  private subscribers = new Map<LocalPlayerEvent, Set<(snapshot: PlayerSnapshot) => void>>();
  private nativeListeners = new Map<string, EventListener>();
  private stateListener: ((event: unknown) => void) | null = null;
  private last: PlayerSnapshot | null = null;
  private lastPerf = performance.now();
  private lastNotice = new Map<string, number>();
  private destroyed = false;

  constructor() { this.refreshPlayer(); }

  detect(): boolean {
    const host = location.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "youtube.com" && !host.endsWith(".youtube.com") && host !== "youtu.be") return false;
    if (!youtubeVideoId()) return false;
    this.refreshPlayer();
    const bridge = this.player ? null : callBridge("getState");
    return Boolean(this.player || bridge?.hasPlayer || this.video || document.getElementById("movie_player"));
  }

  getSnapshot(): PlayerSnapshot {
    this.refreshPlayer();
    const id = youtubeVideoId();
    const base = emptySnapshot("youtube", id);
    const player = this.player;
    const bridge = player ? null : callBridge("getState");
    const video = this.video;
    if (!player && !bridge?.hasPlayer && !video) return base;
    try {
      const rawState = player
        ? Number(player.getPlayerState?.() ?? -1)
        : bridge?.hasPlayer
          ? Number(bridge.playerState ?? -1)
          : video
            ? (video.ended ? 0 : video.paused ? 2 : video.readyState < 3 ? 3 : 1)
            : -1;
      const state = YT_STATE[rawState] ?? "UNKNOWN";
      const videoData = player ? player.getVideoData?.() : bridge?.hasPlayer ? { video_id: bridge.videoId, title: bridge.title } : undefined;
      const title = (videoData?.title || document.querySelector("h1.ytd-watch-metadata yt-formatted-string")?.textContent || document.title.replace(/\s*-\s*YouTube\s*$/i, "")).trim();
      const duration = finiteNonNegative((player ? player.getDuration?.() : bridge?.duration) ?? video?.duration);
      const position = finiteNonNegative((player ? player.getCurrentTime?.() : bridge?.currentTime) ?? video?.currentTime);
      const playbackRate = finiteNonNegative((player ? player.getPlaybackRate?.() : bridge?.playbackRate) ?? video?.playbackRate) || 1;
      return {
        ...base,
        contentId: videoData?.video_id || id,
        title: title || "YouTube video",
        position,
        duration,
        playbackRate,
        status: state === "PLAYING" ? "PLAYING" : "PAUSED",
        buffering: state === "BUFFERING" || Boolean(video && video.readyState < 3 && !video.paused),
        seeking: Boolean(video?.seeking),
        ready: duration > 0 && rawState !== -1,
      };
    } catch {
      return base;
    }
  }

  async play(): Promise<void> {
    this.refreshPlayer();
    if (this.player?.playVideo) {
      this.player.playVideo();
    } else if (callBridge("playVideo")?.ok) {
      // Controlled via MAIN-world YouTube bridge.
    } else if (this.video) {
      try {
        await this.video.play();
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "NotAllowedError") {
          throw new Error("YouTube blocked automatic playback. Click “Synchronize” to start it here.");
        }
        throw cause;
      }
    } else {
      throw new Error("YouTube playback controls are not available on this page.");
    }
    await this.waitFor(() => this.getSnapshot().status === "PLAYING" || this.getSnapshot().buffering, 4500);
    const snapshot = this.getSnapshot();
    if (snapshot.status !== "PLAYING" && !snapshot.buffering) throw new Error("YouTube blocked automatic playback. Click “Synchronize” to start it here.");
  }

  pause(): void {
    this.refreshPlayer();
    if (this.player?.pauseVideo) {
      this.player.pauseVideo();
    } else if (callBridge("pauseVideo")?.ok) {
      // Controlled via MAIN-world YouTube bridge.
    } else if (this.video) {
      this.video.pause();
    } else {
      throw new Error("YouTube pause control is unavailable.");
    }
  }

  seek(seconds: number): void {
    this.refreshPlayer();
    const duration = this.getSnapshot().duration;
    const target = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds);
    if (!Number.isFinite(target)) throw new Error("Seek is not available on this video.");
    if (this.player?.seekTo) {
      this.player.seekTo(target, true);
    } else if (callBridge("seekTo", [target, true])?.ok) {
      // Controlled via MAIN-world YouTube bridge.
    } else if (this.video) {
      this.video.currentTime = target;
    } else {
      throw new Error("YouTube seek control is unavailable.");
    }
  }

  setPlaybackRate(rate: number): void {
    this.refreshPlayer();
    const clamped = Math.max(0.75, Math.min(1.25, rate));
    if (this.player?.setPlaybackRate) {
      this.player.setPlaybackRate(clamped);
    } else if (callBridge("setPlaybackRate", [clamped])?.ok) {
      // Controlled via MAIN-world YouTube bridge.
    } else if (this.video) {
      this.video.playbackRate = clamped;
    } else {
      throw new Error("YouTube playback-rate correction is not supported.");
    }
  }

  getPlaybackRate(): number { return this.getSnapshot().playbackRate; }

  subscribe(event: LocalPlayerEvent, callback: (snapshot: PlayerSnapshot) => void): () => void {
    let callbacks = this.subscribers.get(event);
    if (!callbacks) { callbacks = new Set(); this.subscribers.set(event, callbacks); }
    callbacks.add(callback);
    if (this.timer === null) this.startObserving();
    return () => { callbacks?.delete(callback); if (callbacks?.size === 0) this.subscribers.delete(event); if (![...this.subscribers.values()].some((set) => set.size) && this.timer !== null) this.stopObserving(); };
  }

  destroy(): void { this.destroyed = true; this.stopObserving(); this.subscribers.clear(); this.player = null; this.video = null; }

  private refreshPlayer(): void {
    const playerEl = document.getElementById("movie_player") as YouTubePlayer | null;
    const player = playerEl && typeof playerEl.getCurrentTime === "function" ? playerEl : null;
    const video = (playerEl?.querySelector("video.html5-main-video") ?? document.querySelector("video.html5-main-video")) as HTMLVideoElement | null;
    if (player !== this.player || video !== this.video) {
      this.detachNative();
      this.removePlayerListener();
      this.player = player;
      this.video = video;
      if (this.timer !== null) this.attachNative();
      this.last = null;
    }
  }

  private startObserving(): void { this.refreshPlayer(); this.attachNative(); this.last = this.getSnapshot(); this.lastPerf = performance.now(); this.timer = window.setInterval(() => this.poll(), 200); }
  private stopObserving(): void { if (this.timer !== null) window.clearInterval(this.timer); this.timer = null; this.detachNative(); this.removePlayerListener(); }

  private attachNative(): void {
    if (this.video) {
      const map: Record<string, LocalPlayerEvent> = { play: "play", pause: "pause", seeking: "seek", ratechange: "rate", waiting: "buffering", playing: "ready", ended: "ended", seeked: "seek" };
      for (const [name, event] of Object.entries(map)) {
        const listener: EventListener = () => this.emit(event);
        this.nativeListeners.set(name, listener); this.video.addEventListener(name, listener, true);
      }
    }
    const player = this.player as (YouTubePlayer & { addEventListener?: (name: string, callback: (event: unknown) => void) => void }) | null;
    if (player?.addEventListener && !this.stateListener) {
      this.stateListener = () => this.poll();
      try { player.addEventListener("onStateChange", this.stateListener); } catch { this.stateListener = null; }
    }
  }

  private removePlayerListener(): void {
    const player = this.player as (YouTubePlayer & { removeEventListener?: (name: string, callback: (event: unknown) => void) => void }) | null;
    if (this.stateListener && player?.removeEventListener) { try { player.removeEventListener("onStateChange", this.stateListener); } catch { /* player may already be disposed */ } }
    this.stateListener = null;
  }

  private detachNative(): void { if (this.video) for (const [name, listener] of this.nativeListeners) this.video.removeEventListener(name, listener, true); this.nativeListeners.clear(); }

  private poll(): void {
    if (this.destroyed) return;
    this.refreshPlayer();
    const current = this.getSnapshot();
    const previous = this.last;
    const now = performance.now();
    if (previous) {
      if (previous.status !== current.status) this.emit(current.status === "PLAYING" ? "play" : "pause", current);
      if (previous.buffering !== current.buffering) this.emit("buffering", current);
      if (Math.abs(previous.playbackRate - current.playbackRate) > 0.03) this.emit("rate", current);
      const expected = previous.position + Math.max(0, now - this.lastPerf) / 1000 * previous.playbackRate;
      if (Math.abs(current.position - expected) > 2.25 && !current.buffering) this.emit("seek", current);
      if (!previous.ready && current.ready) this.emit("ready", current);
      if (previous.contentId !== current.contentId) this.emit("ready", current);
    }
    this.last = current; this.lastPerf = now;
  }

  private emit(event: LocalPlayerEvent, snapshot = this.getSnapshot()): void {
    const key = `${event}:${snapshot.status}:${snapshot.buffering}:${Math.round(snapshot.position * 2) / 2}:${snapshot.playbackRate.toFixed(2)}`;
    const now = performance.now(); if (now - (this.lastNotice.get(key) ?? -1000) < 250) return; this.lastNotice.set(key, now);
    for (const callback of this.subscribers.get(event) ?? []) callback(snapshot);
  }

  private async waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> { const start = performance.now(); while (performance.now() - start < timeoutMs) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 100)); } }
}
