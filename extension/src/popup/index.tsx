import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

declare const __WATCHPARTY_WEB_BASE__: string;
const ALL_SITES = ["http://*/*", "https://*/*"];

function Popup() {
  const [session, setSession] = useState<any>(null);
  const [code, setCode] = useState("");
  const [claimCode, setClaimCode] = useState("");
  const [name, setName] = useState("Viewer");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasSiteAccess, setHasSiteAccess] = useState(true);

  useEffect(() => {
    chrome.runtime.sendMessage({ type: "GET_SESSION" }).then((r: any) => setSession(r?.session ?? null));
    chrome.permissions?.contains({ origins: ALL_SITES }).then((ok) => setHasSiteAccess(ok)).catch(() => {});
  }, []);

  const grantSiteAccess = async () => {
    setError("");
    try {
      const granted = await chrome.permissions.request({ origins: ALL_SITES });
      setHasSiteAccess(granted);
      if (!granted) setError("Site access is needed for embedded HTML5/anime video players.");
    } catch {
      setError("Could not request site access.");
    }
  };

  const act = async (type: string) => {
    setBusy(true);
    setError("");
    try {
      let snapshot: any;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== undefined) {
        let result = await chrome.tabs.sendMessage(tab.id, { type: "GET_PLAYER_SNAPSHOT" }).catch(() => null);
        if (!result?.snapshot && tab.url && /^https?:\/\//i.test(tab.url)) {
          const isYouTube = /^https:\/\/(www\.)?youtube\.com\/|^https:\/\/youtu\.be\//i.test(tab.url);
          if (isYouTube) {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["youtube-bridge.js"], world: "MAIN" }).catch(() => {});
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
          } else {
            try {
              await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] });
            } catch {
              await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
            }
          }
          result = await chrome.tabs.sendMessage(tab.id, { type: "GET_PLAYER_SNAPSHOT" }).catch(() => null);
        }
        snapshot = result?.snapshot;
        if (!snapshot?.contentId && !hasSiteAccess && tab.url && !/^https:\/\/(www\.)?youtube\.com\/|^https:\/\/youtu\.be\//i.test(tab.url)) {
          throw new Error("Click 'Allow HTML5 & anime sites' above to detect embedded video players.");
        }
      }
      const r = await chrome.runtime.sendMessage({
        type,
        roomCode: code.trim(),
        claimCode: claimCode.trim(),
        displayName: name.trim(),
        snapshot,
      });
      if (!r?.ok) throw new Error(r?.error ?? "Could not reach the room service.");
      setSession(r.session ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main>
      <header>
        <div className="mark">◉</div>
        <div>
          <strong>Watch Party</strong>
          <small>Watch together, in sync.</small>
        </div>
      </header>
      {session ? (
        <>
          <div className="room">
            <small>ACTIVE ROOM</small>
            <strong>{session.room.code}</strong>
            <span>{session.room.title}</span>
          </div>
          <button className="primary" onClick={() => navigator.clipboard.writeText(session.room.code)}>
            Copy room code
          </button>
          <button onClick={() => act("LEAVE_ROOM")}>Leave room</button>
        </>
      ) : (
        <>
          {!hasSiteAccess && (
            <button onClick={grantSiteAccess}>Allow HTML5 &amp; anime sites (embedded players)</button>
          )}
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />
          </label>
          <button className="primary" disabled={busy} onClick={() => act("CREATE_ROOM")}>
            Create room for this video
          </button>
          <div className="divider">or join an existing room</div>
          <div className="join">
            <input
              placeholder="Room code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
            <button disabled={busy || !code.trim()} onClick={() => act("JOIN_ROOM")}>
              Join
            </button>
          </div>
          <label>
            Optional one-use host claim
            <input
              placeholder="Only for a room you created on the website"
              value={claimCode}
              onChange={(e) => setClaimCode(e.target.value.toUpperCase())}
            />
          </label>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <footer>Open a YouTube or HTML5 video before creating or joining.</footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Popup />);
