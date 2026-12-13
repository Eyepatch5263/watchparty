import type { PlayerAdapter } from "./types";
import { HTML5Adapter } from "./html5";
import { YouTubeAdapter } from "./youtube";

export function createPlayerAdapter(): PlayerAdapter | null {
  const host=location.hostname.toLowerCase();
  if(host==="youtube.com"||host.endsWith(".youtube.com")||host==="youtu.be"){
    const adapter=new YouTubeAdapter();return adapter.detect()?adapter:null;
  }
  const adapter=new HTML5Adapter();return adapter.detect()?adapter:null;
}
