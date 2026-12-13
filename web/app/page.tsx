"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api, CreatedRoom, inviteUrl, youtubeVideoId } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();
  const [videoUrl, setVideoUrl] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const contentId = youtubeVideoId(videoUrl);
    if (!contentId) {
      setError("Paste a valid YouTube watch, Shorts, live or youtu.be link.");
      return;
    }
    setBusy(true);
    try {
      const { room, claimCode } = await api<CreatedRoom>("/v1/rooms", {
        method: "POST",
        body: JSON.stringify({ source: "youtube", contentId, title: "YouTube video", displayName: name.trim() || "Host", creator: "web" }),
      });
      if (claimCode) sessionStorage.setItem(`watchparty:claim:${room.code}`, claimCode);
      router.push(`/room/${encodeURIComponent(room.code)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't create that room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="site-shell">
      <nav className="topbar" aria-label="Main navigation">
        <a className="wordmark" href="/" aria-label="Watch Party home"><span className="mark" aria-hidden="true"><i /><i /></span>watchparty</a>
        <div className="topbar-note"><span className="live-dot" /> Your browser. Your video. Together.</div>
        <a className="nav-link" href="#how-it-works">How it works <span aria-hidden="true">↘</span></a>
      </nav>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-line" /> A room around the video</p>
          <h1 id="hero-title">Same video.<br /><em>Same moment.</em></h1>
          <p className="hero-description">A tiny room that keeps everyone in sync. You watch on YouTube in your own browser; we never touch the video itself.</p>
          <div className="proof-row"><span className="proof-icon">↗</span><span>Playback stays on the original site</span><span className="proof-divider" /><span>Private by design</span></div>
        </div>

        <form className="create-panel" onSubmit={createRoom}>
          <div className="panel-topline"><span className="panel-kicker">START A ROOM</span><span className="secure-label"><span className="shield">◇</span> No account needed</span></div>
          <label htmlFor="video-url">YouTube link</label>
          <div className="field-shell"><span className="field-prefix" aria-hidden="true">▶</span><input id="video-url" type="url" placeholder="Paste a YouTube link" value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} required /></div>
          <label htmlFor="display-name">Your name <span className="optional">optional</span></label>
          <input className="name-input" id="display-name" maxLength={32} placeholder="How friends will see you" value={name} onChange={(event) => setName(event.target.value)} />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={busy}>{busy ? <><span className="spinner" /> Creating room</> : <>Create a room <span aria-hidden="true">→</span></>}</button>
          <p className="panel-footnote">Your room link is ready in seconds. Playback starts from the extension on the video page.</p>
        </form>
      </section>

      <section className="steps" id="how-it-works" aria-labelledby="steps-title">
        <div className="steps-heading"><p className="eyebrow">THE SHORT VERSION</p><h2 id="steps-title">Three steps. No new player.</h2></div>
        <ol className="steps-list">
          <li><span className="step-number">01</span><span className="step-icon">↗</span><h3>Make the room</h3><p>Paste your YouTube link and get a shareable invite.</p></li>
          <li><span className="step-number">02</span><span className="step-icon">◉</span><h3>Open the video</h3><p>Everyone opens that same video on their own YouTube page.</p></li>
          <li><span className="step-number">03</span><span className="step-icon">⏵</span><h3>Press play together</h3><p>The extension syncs play, pause and seek—never video bytes.</p></li>
        </ol>
      </section>

      <footer className="site-footer"><a className="wordmark footer-mark" href="/"><span className="mark" aria-hidden="true"><i /><i /></span>watchparty</a><p>Good company, right on time.</p><span className="footer-status"><span className="live-dot" /> YouTube + HTML5 video</span></footer>
    </main>
  );
}
