type BridgeRequest = {
  cmd: string;
  args?: unknown[];
};

type YouTubePlayerElement = HTMLElement & {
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

const REQ_ATTR = "data-wp-yt-req";
const RES_ATTR = "data-wp-yt-res";
const CMD_EVENT = "wp:yt:cmd";

function getPlayer(): YouTubePlayerElement | null {
  const player = document.getElementById("movie_player") as YouTubePlayerElement | null;
  if (!player || typeof player.getCurrentTime !== "function") return null;
  return player;
}

if (!(window as unknown as { __watchpartyYtBridge?: boolean }).__watchpartyYtBridge) {
  (window as unknown as { __watchpartyYtBridge?: boolean }).__watchpartyYtBridge = true;
  window.addEventListener(CMD_EVENT, () => {
    const root = document.documentElement;
    const raw = root.getAttribute(REQ_ATTR);
    root.removeAttribute(REQ_ATTR);
    if (!raw) return;

    try {
      const req = JSON.parse(raw) as BridgeRequest;
      const player = getPlayer();
      if (!player) {
        root.setAttribute(RES_ATTR, JSON.stringify({ ok: false, hasPlayer: false }));
        return;
      }

      if (req.cmd === "getState") {
        const videoData = player.getVideoData?.();
        root.setAttribute(
          RES_ATTR,
          JSON.stringify({
            ok: true,
            hasPlayer: true,
            playerState: Number(player.getPlayerState?.() ?? -1),
            currentTime: player.getCurrentTime?.(),
            duration: player.getDuration?.(),
            playbackRate: player.getPlaybackRate?.(),
            videoId: videoData?.video_id ?? "",
            title: videoData?.title ?? "",
          }),
        );
        return;
      }

      const fn = player[req.cmd as keyof YouTubePlayerElement];
      if (typeof fn !== "function") {
        root.setAttribute(RES_ATTR, JSON.stringify({ ok: false, hasPlayer: true }));
        return;
      }

      (fn as (...args: unknown[]) => unknown).apply(player, req.args ?? []);
      root.setAttribute(RES_ATTR, JSON.stringify({ ok: true, hasPlayer: true }));
    } catch {
      root.setAttribute(RES_ATTR, JSON.stringify({ ok: false, hasPlayer: false }));
    }
  });
}
