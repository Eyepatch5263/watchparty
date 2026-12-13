import { describe, expect, it, vi } from "vitest";
import { ClockEstimator, effectiveLeadMs } from "./clock";

describe("ClockEstimator", () => {
  it("estimates server offset and round trip using NTP timestamps", () => {
    const clock=new ClockEstimator();const probe=clock.beginProbe(1000,1_000_000);
    const sample=clock.acceptProbe(probe.id,1_000_110,1_000_112,1020,1_000_020)!;
    expect(sample.rttMs).toBe(18);
    expect(sample.offsetMs).toBeCloseTo(101,4);
    expect(clock.serverNow(1020)).toBeCloseTo(1_000_121,1);
  });

  it("prefers low-RTT samples over a jittered sample", () => {
    const clock=new ClockEstimator();
    const add=(perf:number,epoch:number,server:number,delay:number)=>{const probe=clock.beginProbe(perf,epoch);clock.acceptProbe(probe.id,server,server+2,perf+delay,epoch+delay);};
    add(0,10_000,10_110,100);add(200,10_200,10_310,12);add(400,10_400,10_510,14);
    expect(Math.abs(clock.offsetMs-110)).toBeLessThan(15);
    expect(clock.rttMs).toBeLessThan(20);
  });

  it("advances from a monotonic anchor even if the local wall clock later jumps", () => {
    const clock=new ClockEstimator();const probe=clock.beginProbe(500,5_000);
    clock.acceptProbe(probe.id,5_040,5_042,510,5_010);
    vi.spyOn(Date,"now").mockReturnValue(99_000_000);
    expect(clock.serverNow(1510)).toBeCloseTo(6_046,1);
    vi.restoreAllMocks();
  });
});

describe("effectiveLeadMs",()=>{
  it("clamps a latency-aware lead into the safe 300-500ms window",()=>{
    expect(effectiveLeadMs(0)).toBe(300);expect(effectiveLeadMs(100)).toBe(350);expect(effectiveLeadMs(900)).toBe(500);
  });
});
