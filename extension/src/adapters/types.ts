import type { LocalPlayerEvent, PlayerAdapter, PlayerSnapshot, PlayerSource } from "../types/protocol";

export type { LocalPlayerEvent, PlayerAdapter, PlayerSnapshot, PlayerSource };

export function emptySnapshot(source: PlayerSource, contentId = ""): PlayerSnapshot {
  return { source, contentId, title: "Shared video", position: 0, duration: 0, playbackRate: 1, status: "PAUSED", buffering: false, seeking: false, ready: false };
}

export function finiteNonNegative(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}
