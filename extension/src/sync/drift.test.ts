import { describe, expect, it } from "vitest";
import { decideDrift, expectedPosition } from "./drift";

const base={expectedPosition:10,actualPosition:10,duration:100,originalRate:1,status:"PLAYING" as const,buffering:false,seeking:false,nowPerf:5000,lastCorrectionPerf:0};

describe("drift correction",()=>{
  it("ignores drift below 250ms",()=>expect(decideDrift({...base,actualPosition:10.24}).kind).toBe("none"));
  it("applies gentle correction for 250–750ms and restores the original scale",()=>{const result=decideDrift({...base,actualPosition:10.5});expect(result.kind).toBe("rate");if(result.kind==="rate")expect(result.rate).toBeCloseTo(.96);});
  it("uses stronger rate correction above 750ms until the seek threshold",()=>{const result=decideDrift({...base,actualPosition:11});expect(result.kind).toBe("rate");if(result.kind==="rate")expect(result.rate).toBeCloseTo(.88);});
  it("seeks above 1.5 seconds to the authoritative position",()=>{const result=decideDrift({...base,expectedPosition:99,actualPosition:101});expect(result.kind).toBe("seek");if(result.kind==="seek")expect(result.position).toBe(99);});
  it("does not fight buffering, seeking, paused playback or cooldown",()=>{expect(decideDrift({...base,actualPosition:12,buffering:true}).kind).toBe("none");expect(decideDrift({...base,actualPosition:12,seeking:true}).kind).toBe("none");expect(decideDrift({...base,actualPosition:12,status:"PAUSED"}).kind).toBe("none");expect(decideDrift({...base,actualPosition:12,lastCorrectionPerf:4500}).kind).toBe("none");});
  it("calculates expected position with server elapsed time and rate",()=>{expect(expectedPosition({position:20,playbackRate:1.5,status:"PLAYING",updatedAt:10000},12000,100)).toBe(23);expect(expectedPosition({position:20,playbackRate:1.5,status:"PAUSED",updatedAt:10000},12000,100)).toBe(20);});
});
