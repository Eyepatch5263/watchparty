export interface ClockSample {
  rttMs: number;
  offsetMs: number;
  serverPerfOffsetMs: number;
  sampledAtPerf: number;
}

export interface ClockProbe {
  id: string;
  t0Perf: number;
  t0Epoch: number;
}

export class ClockEstimator {
  private samples: ClockSample[] = [];
  private pending = new Map<string, ClockProbe>();
  private sampleListeners = new Set<() => void>();
  private nextId = 0;

  beginProbe(perfNow = performance.now(), epochNow = Date.now()): ClockProbe {
    const probe = { id: `clock-${++this.nextId}-${Math.random().toString(36).slice(2)}`, t0Perf: perfNow, t0Epoch: epochNow };
    this.pending.set(probe.id, probe);
    if (this.pending.size > 32) this.pending.delete(this.pending.keys().next().value as string);
    return probe;
  }

  acceptProbe(
    id: string,
    serverReceivedAt: number,
    serverSentAt: number,
    t3Perf = performance.now(),
    t3Epoch = Date.now(),
  ): ClockSample | null {
    const probe = this.pending.get(id);
    if (!probe || serverSentAt < serverReceivedAt || t3Perf < probe.t0Perf) return null;
    this.pending.delete(id);
    const t0Epoch = t3Epoch - (t3Perf - probe.t0Perf);
    const rttMs = (t3Perf - probe.t0Perf) - (serverSentAt - serverReceivedAt);
    if (!Number.isFinite(rttMs) || rttMs < 0 || rttMs > 60_000) return null;
    // NTP offset: server time minus local epoch time.
    const offsetMs = ((serverReceivedAt - t0Epoch) + (serverSentAt - t3Epoch)) / 2;
    // Anchor server time to a monotonic performance.now() line. Future wall-clock jumps do not move it.
    const serverPerfOffsetMs = offsetMs + t3Epoch - t3Perf;
    const sample = { rttMs, offsetMs, serverPerfOffsetMs, sampledAtPerf: t3Perf };
    this.samples.push(sample);
    if (this.samples.length > 20) this.samples.shift();
    for (const listener of this.sampleListeners) listener();
    return sample;
  }

  bestSamples(count = 4): ClockSample[] {
    return [...this.samples].sort((a, b) => a.rttMs - b.rttMs).slice(0, count);
  }

  get sampleCount(): number { return this.samples.length; }
  get rttMs(): number { return this.bestSamples(1)[0]?.rttMs ?? 0; }
  get offsetMs(): number { return this.bestOffset()?.offsetMs ?? 0; }
  get ready(): boolean { return this.samples.length > 0; }

  serverNow(perfNow = performance.now()): number {
    const best = this.bestOffset();
    return best ? perfNow + best.serverPerfOffsetMs : Date.now();
  }

  toLocalPerformance(serverTimestamp: number, perfNow = performance.now()): number {
    return perfNow + (serverTimestamp - this.serverNow(perfNow));
  }

  async waitForSamples(count: number, timeoutMs = 1200): Promise<void> {
    if (this.samples.length >= count) return;
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const done = () => { clearTimeout(timer); this.sampleListeners.delete(check); resolve(); };
      const check = () => { if (this.samples.length >= count) done(); };
      timer = setTimeout(done, timeoutMs);
      this.sampleListeners.add(check);
    });
  }

  clear(): void {
    this.samples = [];
    this.pending.clear();
  }

  private bestOffset(): ClockSample | undefined {
    const lowLatency = this.bestSamples(4);
    if (!lowLatency.length) return undefined;
    const sorted = [...lowLatency].sort((a, b) => a.serverPerfOffsetMs - b.serverPerfOffsetMs);
    return sorted[Math.floor((sorted.length - 1) / 2)];
  }
}

export function effectiveLeadMs(rttMs: number): number {
  return Math.max(300, Math.min(500, 300 + Math.max(0, rttMs) / 2));
}
