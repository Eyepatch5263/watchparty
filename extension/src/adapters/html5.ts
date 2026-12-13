import { emptySnapshot, finiteNonNegative, type LocalPlayerEvent, type PlayerAdapter, type PlayerSnapshot } from "./types";

const NATIVE_EVENTS: Record<string, LocalPlayerEvent> = {
  play: "play", pause: "pause", seeking: "seek", seeked: "seek", ratechange: "rate",
  waiting: "buffering", stalled: "buffering", playing: "ready", canplay: "ready", ended: "ended",
};

function canonicalPageId(): string {
  try {
    const url=new URL(location.href);
    const base=window===window.top?`${url.origin}${url.pathname}${url.search}`:`${url.origin}${url.pathname}`;
    return base.slice(0,512);
  } catch { return ""; }
}

export function chooseActiveVideo(videos: HTMLVideoElement[] = Array.from(document.querySelectorAll("video"))): HTMLVideoElement | null {
  let winner: HTMLVideoElement | null=null;let best=-Infinity;
  for(const video of videos){
    const rect=video.getBoundingClientRect();const style=getComputedStyle(video);
    const visible=rect.width>=100&&rect.height>=60&&style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0.05;
    if(!visible||!video.isConnected)continue;
    const duration=Number.isFinite(video.duration)?video.duration:0;
    const hasSource=Boolean(video.currentSrc||video.src||video.querySelector("source"));
    if(!hasSource||duration<=0&&video.readyState<1)continue;
    const area=Math.min(2_000_000,rect.width*rect.height);
    const score=Math.log1p(area)+(duration>0?3:0)+(video.readyState>=2?2:0)+(!video.paused?100:0)+(video.currentTime>0?Math.min(10,video.currentTime/30):0)+(video.controls?1:0);
    if(score>best){best=score;winner=video;}
  }
  return winner;
}

export class HTML5Adapter implements PlayerAdapter {
  readonly platform="html5" as const;
  private video:HTMLVideoElement|null=null;
  private callbacks=new Map<LocalPlayerEvent,Set<(snapshot:PlayerSnapshot)=>void>>();
  private listeners=new Map<string,EventListener>();
  private timer:number|null=null;
  private observer:MutationObserver|null=null;
  private lastNotice=new Map<string,number>();
  private destroyed=false;

  constructor(){this.selectVideo();}
  detect():boolean{this.selectVideo();return Boolean(this.video);}

  getSnapshot():PlayerSnapshot{
    this.selectVideo();const base=emptySnapshot("html5",canonicalPageId());const video=this.video;if(!video)return base;
    const duration=finiteNonNegative(video.duration);return{...base,title:document.title||"HTML5 video",position:finiteNonNegative(video.currentTime),duration,playbackRate:finiteNonNegative(video.playbackRate)||1,status:video.paused||video.ended?"PAUSED":"PLAYING",buffering:video.readyState<3&&!video.paused,seeking:video.seeking,ready:video.readyState>=2&&duration>0};
  }

  async play():Promise<void>{this.selectVideo();if(!this.video)throw new Error("No active HTML5 video was found on this page.");try{await this.video.play();}catch(cause){if(cause instanceof DOMException&&cause.name==="NotAllowedError")throw new Error("Your browser blocked autoplay. Click “Synchronize” to start this video.");throw cause;}if(this.video.paused)throw new Error("The video did not start playing. Click “Synchronize” to try again.");}
  pause():void{this.selectVideo();if(!this.video)throw new Error("No active video was found.");this.video.pause();}
  seek(seconds:number):void{this.selectVideo();if(!this.video||!Number.isFinite(seconds))throw new Error("Seek is not available on this video.");const end=Number.isFinite(this.video.duration)?this.video.duration:seconds;this.video.currentTime=Math.max(0,Math.min(end,seconds));}
  setPlaybackRate(rate:number):void{this.selectVideo();if(!this.video)throw new Error("No active video was found.");this.video.playbackRate=Math.max(.75,Math.min(1.25,rate));}
  getPlaybackRate():number{return this.getSnapshot().playbackRate;}

  subscribe(event:LocalPlayerEvent,callback:(snapshot:PlayerSnapshot)=>void):()=>void{let list=this.callbacks.get(event);if(!list){list=new Set();this.callbacks.set(event,list);}list.add(callback);if(this.timer===null)this.start();return()=>{list?.delete(callback);if(!list?.size)this.callbacks.delete(event);if(![...this.callbacks.values()].some((set)=>set.size))this.stop();};}
  destroy():void{this.destroyed=true;this.stop();this.callbacks.clear();this.video=null;}

  private selectVideo():void{const selected=chooseActiveVideo();if(selected===this.video)return;this.detach();this.video=selected;if(this.timer!==null)this.attach();if(selected)this.emit("ready");}
  private start():void{this.selectVideo();this.attach();this.timer=window.setInterval(()=>{this.selectVideo();if(this.video&&!this.destroyed){if(this.video.readyState<3&&!this.video.paused)this.emit("buffering");}},500);this.observer=new MutationObserver(()=>this.selectVideo());this.observer.observe(document.documentElement,{childList:true,subtree:true});}
  private stop():void{if(this.timer!==null)window.clearInterval(this.timer);this.timer=null;this.observer?.disconnect();this.observer=null;this.detach();}
  private attach():void{if(!this.video)return;for(const [name,event]of Object.entries(NATIVE_EVENTS)){const listener:EventListener=()=>this.emit(event);this.listeners.set(name,listener);this.video.addEventListener(name,listener,true);}}
  private detach():void{if(this.video)for(const[name,listener]of this.listeners)this.video.removeEventListener(name,listener,true);this.listeners.clear();}
  private emit(event:LocalPlayerEvent):void{if(this.destroyed)return;const snapshot=this.getSnapshot();const key=`${event}:${snapshot.status}:${snapshot.buffering}:${Math.round(snapshot.position*2)/2}:${snapshot.playbackRate.toFixed(2)}`;const now=performance.now();if(now-(this.lastNotice.get(key)??-1000)<120)return;this.lastNotice.set(key,now);for(const callback of this.callbacks.get(event)??[])callback(snapshot);}
}
