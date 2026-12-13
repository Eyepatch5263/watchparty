export type DriftAction =
  | { kind: "none"; driftSeconds: number }
  | { kind: "rate"; driftSeconds: number; rate: number; correctionMs: number }
  | { kind: "seek"; driftSeconds: number; position: number };

export interface DriftInput {
  expectedPosition: number;
  actualPosition: number;
  duration: number;
  originalRate: number;
  status: "PLAYING" | "PAUSED";
  buffering: boolean;
  seeking: boolean;
  nowPerf: number;
  lastCorrectionPerf: number;
  correctionCooldownMs?: number;
}

export function decideDrift(input: DriftInput): DriftAction {
  const drift = input.actualPosition - input.expectedPosition;
  const abs = Math.abs(drift);
  if (input.status !== "PLAYING" || input.buffering || input.seeking) return { kind: "none", driftSeconds: drift };
  if (!Number.isFinite(drift) || abs < 0.25) return { kind: "none", driftSeconds: drift };
  if (input.nowPerf - input.lastCorrectionPerf < (input.correctionCooldownMs ?? 1500)) return { kind: "none", driftSeconds: drift };
  const target = Math.max(0, input.duration > 0 ? Math.min(input.duration, input.expectedPosition) : input.expectedPosition);
  if (abs > 1.5) return { kind: "seek", driftSeconds: drift, position: target };
  const factor = abs <= 0.75 ? 0.04 : 0.12;
  // Positive drift means this player is ahead and must slow down; negative drift must catch up.
  const rate = Math.max(0.75, Math.min(1.25, input.originalRate * (drift > 0 ? 1 - factor : 1 + factor)));
  return { kind: "rate", driftSeconds: drift, rate, correctionMs: 1500 };
}

export function expectedPosition(
  state: { position: number; playbackRate: number; status: "PLAYING" | "PAUSED"; updatedAt: number },
  serverNow: number,
  duration: number,
): number {
  const elapsed = state.status === "PLAYING" ? Math.max(0, serverNow - state.updatedAt) / 1000 : 0;
  const position = state.position + elapsed * state.playbackRate;
  return Math.max(0, duration > 0 ? Math.min(duration, position) : position);
}
