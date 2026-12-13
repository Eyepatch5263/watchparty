// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { YouTubeAdapter, youtubeVideoId } from "./youtube";

describe("YouTubeAdapter", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-wp-yt-req");
    document.documentElement.removeAttribute("data-wp-yt-res");
  });

  it("extracts video ID from watch, shorts, live, and youtu.be URLs", () => {
    expect(youtubeVideoId("https://www.youtube.com/watch?v=abc123")).toBe("abc123");
    expect(youtubeVideoId("https://www.youtube.com/shorts/short99")).toBe("short99");
    expect(youtubeVideoId("https://www.youtube.com/live/live42")).toBe("live42");
    expect(youtubeVideoId("https://youtu.be/tiny77")).toBe("tiny77");
  });

  it("detects and snapshots a YouTube video in an isolated world without movie_player JS methods", () => {
    const player = document.createElement("div");
    player.id = "movie_player";
    const video = document.createElement("video");
    video.className = "html5-main-video";
    Object.defineProperty(video, "duration", { value: 212, configurable: true });
    Object.defineProperty(video, "currentTime", { value: 45, configurable: true, writable: true });
    Object.defineProperty(video, "paused", { value: false, configurable: true });
    Object.defineProperty(video, "readyState", { value: 4, configurable: true });
    player.appendChild(video);
    document.body.appendChild(player);

    const adapter = new YouTubeAdapter();
    expect(adapter.detect()).toBe(true);

    const snapshot = adapter.getSnapshot();
    expect(snapshot.source).toBe("youtube");
    expect(snapshot.contentId).toBe("dQw4w9WgXcQ");
    expect(snapshot.duration).toBe(212);
    expect(snapshot.position).toBe(45);
    expect(snapshot.status).toBe("PLAYING");
    expect(snapshot.ready).toBe(true);
  });

  it("uses the MAIN-world bridge when available", () => {
    const player = document.createElement("div");
    player.id = "movie_player";
    document.body.appendChild(player);

    const handler = () => {
      const req = JSON.parse(document.documentElement.getAttribute("data-wp-yt-req") || "{}");
      document.documentElement.removeAttribute("data-wp-yt-req");
      if (req.cmd === "getState") {
        document.documentElement.setAttribute(
          "data-wp-yt-res",
          JSON.stringify({
            ok: true,
            hasPlayer: true,
            playerState: 2,
            currentTime: 18.5,
            duration: 120,
            playbackRate: 1.25,
            videoId: "dQw4w9WgXcQ",
            title: "Bridge Video",
          }),
        );
      }
    };
    window.addEventListener("wp:yt:cmd", handler);

    try {
      const adapter = new YouTubeAdapter();
      expect(adapter.detect()).toBe(true);
      const snapshot = adapter.getSnapshot();
      expect(snapshot.title).toBe("Bridge Video");
      expect(snapshot.position).toBe(18.5);
      expect(snapshot.duration).toBe(120);
      expect(snapshot.playbackRate).toBe(1.25);
      expect(snapshot.status).toBe("PAUSED");
    } finally {
      window.removeEventListener("wp:yt:cmd", handler);
    }
  });
});
