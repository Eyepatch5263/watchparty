"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, inviteUrl, Room } from "@/lib/api";

export default function RoomPage() {
  const params = useParams<{ code: string }>();
  const code = (params.code ?? "").toUpperCase();
  const [room, setRoom] = useState<Room | null>(null);
  const [claimCode, setClaimCode] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ room: Room }>(`/v1/rooms/${encodeURIComponent(code)}`);
      setRoom(data.room);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Room not found.");
    }
  }, [code]);

  useEffect(() => {
    if (!code) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 8000);
    setClaimCode(sessionStorage.getItem(`watchparty:claim:${code}`) ?? "");
    return () => window.clearInterval(timer);
  }, [code, refresh]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(""), 1800);
    } catch {
      setError("Clipboard access was blocked. Select and copy the text instead.");
    }
  }

  if (error && !room) return <main className="room-shell"><a className="wordmark" href="/"><span className="mark"><i /><i /></span>watchparty</a><section className="room-error"><span className="error-symbol">!</span><h1>This room isn't available</h1><p>{error}</p><a className="secondary-button" href="/">Back to Watch Party</a></section></main>;
  if (!room) return <main className="room-shell"><a className="wordmark" href="/"><span className="mark"><i /><i /></span>watchparty</a><div className="room-loading"><span className="spinner" /> Loading room…</div></main>;

  const videoUrl = room.source === "youtube" ? `https://www.youtube.com/watch?v=${encodeURIComponent(room.contentId)}` : room.contentId;
  const host = room.members.find((member) => member.id === room.hostId);

  return (
    <main className="room-shell">
      <nav className="topbar room-topbar"><a className="wordmark" href="/"><span className="mark" aria-hidden="true"><i /><i /></span>watchparty</a><a className="nav-link" href="/">Create a room <span aria-hidden="true">↗</span></a></nav>
      <section className="room-page">
        <div className="room-overline"><span className="room-live"><span className="live-dot" /> ROOM INVITE</span><span className="room-code-top">ROOM {room.code}</span></div>
        <h1>Come watch<br /><em>with us.</em></h1>
        <p className="room-subtitle">The room is ready. Open this exact video on YouTube, then join from the Watch Party extension.</p>

        <article className="video-preview">
          <div className="video-icon"><span>▶</span></div>
          <div className="video-copy"><span className="card-label">WATCHING ON {room.source.toUpperCase()}</span><strong>{room.title || "Shared video"}</strong><a href={videoUrl} target="_blank" rel="noreferrer">Open the original video <span aria-hidden="true">↗</span></a></div>
          <span className="external-icon" aria-hidden="true">↗</span>
        </article>

        <div className="room-facts"><div><span className="fact-label">HOST</span><strong>{host?.name ?? "Host"}</strong></div><div><span className="fact-label">HERE NOW</span><strong>{room.members.filter((member) => member.online).length} watching</strong></div><div><span className="fact-label">PLAYBACK</span><strong className="play-state"><span className={room.playback.status === "PLAYING" ? "state-dot playing" : "state-dot"} />{room.playback.status === "PLAYING" ? "In sync" : "Ready"}</strong></div></div>

        {claimCode && <aside className="claim-card"><div><span className="claim-label">HOST SETUP CODE</span><p>Paste this into the extension on the video page to take host controls. This code is private—share the room link below with everyone else.</p></div><div className="claim-row"><code>{claimCode}</code><button className="copy-button" onClick={() => void copy("claim", claimCode)}>{copied === "claim" ? "Copied" : "Copy code"}</button></div></aside>}

        <div className="invite-block"><div className="invite-head"><span className="fact-label">YOUR INVITE</span><span className="invite-ready"><span className="live-dot" /> Ready to share</span></div><div className="invite-row"><code>{inviteUrl(room.code)}</code><button className="copy-button" onClick={() => void copy("invite", inviteUrl(room.code))}>{copied === "invite" ? "Copied" : "Copy link"}</button></div></div>

        <section className="join-instructions"><div className="instructions-title"><span className="instruction-icon">↗</span><div><span className="card-label">JOIN THE ROOM</span><h2>Pick up where we are.</h2></div></div><ol><li><span>1</span><div>Open the video above in your own YouTube tab.</div></li><li><span>2</span><div>Open the Watch Party extension and join <strong>{room.code}</strong>.</div></li><li><span>3</span><div>Once connected, the host's play, pause and seek keep everyone in step.</div></li></ol><div className="install-note"><span>◉</span><p>Don't have the extension yet? Load the <code>extension/dist</code> folder in Chrome at <strong>chrome://extensions</strong>.</p></div></section>
        {error && <p className="inline-error" role="status">{error}</p>}
      </section>
      <footer className="site-footer room-footer"><a className="wordmark footer-mark" href="/"><span className="mark" aria-hidden="true"><i /><i /></span>watchparty</a><p>The room around the video, not another player.</p><span className="footer-status"><span className="live-dot" /> Updates every few seconds</span></footer>
    </main>
  );
}
