import type { LocalPlayerEvent, PlayerSnapshot } from "../types/protocol";

export interface RemoteCommandMarker {
  commandId: string;
  version: number;
  action: "play" | "pause" | "seek" | "rate";
  expectedPosition?: number;
  expectedStatus?: "PLAYING" | "PAUSED";
  issuedAtPerf: number;
  expiresAtPerf: number;
}

export class RemoteEventGuard {
  private markers: RemoteCommandMarker[] = [];
  private seen = new Map<string, number>();
  private latestVersion = 0;

  mark(marker: Omit<RemoteCommandMarker, "expiresAtPerf">, lifetimeMs = 12_000): void {
    this.latestVersion = Math.max(this.latestVersion, marker.version);
    this.markers = this.markers.filter((item) => item.version >= marker.version && item.expiresAtPerf > marker.issuedAtPerf);
    this.markers.push({ ...marker, expiresAtPerf: marker.issuedAtPerf + lifetimeMs });
    if (this.markers.length > 32) this.markers.splice(0, this.markers.length - 32);
  }

  shouldSuppress(event: LocalPlayerEvent, snapshot: PlayerSnapshot, nowPerf = performance.now()): boolean {
    this.markers = this.markers.filter((item) => item.expiresAtPerf > nowPerf && item.version >= this.latestVersion - 8);
    for (let index = 0; index < this.markers.length; index++) {
      const marker = this.markers[index];
      const statusMatch = marker.expectedStatus === undefined || snapshot.status === marker.expectedStatus;
      const positionMatch = marker.expectedPosition === undefined || Math.abs(snapshot.position - marker.expectedPosition) <= 0.8;
      const eventMatch =
        (marker.action === "play" && event === "play" && statusMatch) ||
        (marker.action === "pause" && event === "pause" && statusMatch) ||
        (marker.action === "seek" && event === "seek" && positionMatch) ||
        (marker.action === "rate" && event === "rate");
      if (eventMatch) {
        this.markers.splice(index, 1);
        return true;
      }
    }
    return false;
  }

  rememberEvent(eventId: string, nowPerf = performance.now()): boolean {
    for (const [id, at] of this.seen) if (nowPerf - at > 30_000) this.seen.delete(id);
    if (this.seen.has(eventId)) return false;
    this.seen.set(eventId, nowPerf);
    return true;
  }

  observeVersion(version: number): boolean {
    if (version <= this.latestVersion) return false;
    this.latestVersion = version;
    this.markers = this.markers.filter((item) => item.version >= version - 8);
    return true;
  }

  get currentVersion(): number { return this.latestVersion; }

  reset(): void {
    this.markers = [];
    this.seen.clear();
    this.latestVersion = 0;
  }
}
