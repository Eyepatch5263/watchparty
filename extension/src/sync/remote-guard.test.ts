import { describe, expect, it } from "vitest";
import { RemoteEventGuard } from "./remote-guard";
import type { PlayerSnapshot } from "../types/protocol";

const snapshot:PlayerSnapshot={source:"youtube",contentId:"dQw4w9WgXcQ",title:"test",position:45,duration:100,playbackRate:1,status:"PLAYING",buffering:false,seeking:false,ready:true};

describe("RemoteEventGuard",()=>{
  it("suppresses a remote play event only when committed state agrees",()=>{const guard=new RemoteEventGuard();guard.mark({commandId:"cmd1",version:2,action:"play",expectedStatus:"PLAYING",issuedAtPerf:100});expect(guard.shouldSuppress("play",snapshot,150)).toBe(true);expect(guard.shouldSuppress("play",snapshot,160)).toBe(false);});
  it("keeps a seek marker until the observed media position matches the command",()=>{const guard=new RemoteEventGuard();guard.mark({commandId:"cmd2",version:4,action:"seek",expectedPosition:72,issuedAtPerf:10});expect(guard.shouldSuppress("seek",snapshot,20)).toBe(false);expect(guard.shouldSuppress("seek",{...snapshot,position:72.2},200)).toBe(true);});
  it("drops stale events by ID and advances monotonically through versions",()=>{const guard=new RemoteEventGuard();expect(guard.rememberEvent("event-1",10)).toBe(true);expect(guard.rememberEvent("event-1",11)).toBe(false);expect(guard.observeVersion(8)).toBe(true);expect(guard.observeVersion(8)).toBe(false);expect(guard.currentVersion).toBe(8);});
});
