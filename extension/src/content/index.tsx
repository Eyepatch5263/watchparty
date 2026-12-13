import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createPlayerAdapter } from "../adapters";
import { SyncEngine } from "../sync/engine";
import type { PlayerAdapter, PlayerSnapshot, SessionState } from "../types/protocol";

declare const __WATCHPARTY_WEB_BASE__: string;

const LOADED_FLAG = "__watchpartyContentLoaded";
const AVATAR_COLORS = ["#7c3aed", "#2563eb", "#059669", "#d97706", "#db2777", "#0891b2"];
const REACTIONS = ["😂", "❤️", "🔥", "😮", "👏"] as const;

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function formatMessageTime(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; }
section {
  font: 13px/1.45 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #f3f4f6;
  background: #0e0f14;
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: -12px 0 40px rgba(0, 0, 0, 0.65);
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
section.collapsed {
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
  height: auto;
}
header {
  padding: 14px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  background: #12131a;
}
section.collapsed header {
  border-bottom: none;
  padding: 10px 14px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.brand-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: #ef4444;
  color: #fff;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 700;
}
.brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.brand-title {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
}
.brand-sub {
  font-size: 11px;
  color: #8b909d;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.live-pill {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.15);
  color: #4ade80;
  border: 1px solid rgba(34, 197, 94, 0.3);
}
.live-pill.offline {
  background: rgba(148, 163, 184, 0.14);
  color: #94a3b8;
  border-color: rgba(148, 163, 184, 0.25);
}
.icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.04);
  color: #cbd5e1;
  display: grid;
  place-items: center;
  cursor: pointer;
  padding: 0;
  font-size: 13px;
  transition: background 0.15s, color 0.15s;
}
.icon-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.icon-btn.exit:hover {
  background: rgba(239, 68, 68, 0.22);
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}
main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 16px;
  overflow: hidden;
  min-height: 0;
}
.room-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}
.room-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: #7c818f;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-weight: 600;
}
.room-title {
  font-size: 15px;
  font-weight: 700;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.members-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.avatars-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.avatars {
  display: flex;
  align-items: center;
}
.avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  border: 2px solid #0e0f14;
  margin-left: -6px;
  flex-shrink: 0;
}
.avatar:first-child { margin-left: 0; }
.friends-count {
  font-size: 12px;
  color: #9ca3af;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.invite-btn {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  color: #d1d5db;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 9px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s;
}
.invite-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}
.section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  font-weight: 600;
  color: #e5e7eb;
}
.sync-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.14);
  color: #4ade80;
}
.now-card {
  background: #161820;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.now-info {
  display: flex;
  align-items: center;
  gap: 10px;
}
.now-thumb {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: #232632;
  display: grid;
  place-items: center;
  color: #e5e7eb;
  font-size: 14px;
  flex-shrink: 0;
}
.now-meta {
  min-width: 0;
  flex: 1;
}
.now-title {
  font-size: 13px;
  font-weight: 600;
  color: #f3f4f6;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.now-sub {
  font-size: 11px;
  color: #8b909d;
}
.time-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: #9ca3af;
}
.time-sync { color: #4ade80; font-weight: 500; }
.progress-track {
  height: 3px;
  width: 100%;
  background: #282b36;
  border-radius: 999px;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: #ef4444;
  border-radius: 999px;
  transition: width 0.4s linear;
}
.controls {
  display: grid;
  grid-template-columns: 1fr auto auto auto;
  gap: 6px;
}
.ctrl-btn {
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: #21242e;
  color: #f3f4f6;
  padding: 6px 10px;
  cursor: pointer;
  transition: background 0.15s;
}
.ctrl-btn:hover:not(:disabled) { background: #2d313e; }
.ctrl-btn.primary {
  background: #ef4444;
  border-color: #ef4444;
  color: #fff;
}
.ctrl-btn.primary:hover:not(:disabled) { background: #dc2626; }
.ctrl-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.alert {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.25);
  padding: 8px 10px;
  border-radius: 9px;
  font-size: 12px;
}
.chat-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}
.chat-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 2px;
  min-height: 0;
}
.chat-list::-webkit-scrollbar { width: 4px; }
.chat-list::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.14); border-radius: 999px; }
.chat-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}
.chat-body { min-width: 0; flex: 1; }
.chat-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.chat-user { font-size: 12px; font-weight: 600; color: #f3f4f6; }
.chat-time { font-size: 10px; color: #6b7280; }
.chat-text { font-size: 12.5px; color: #d1d5db; overflow-wrap: anywhere; margin-top: 1px; }
.chat-empty {
  color: #6b7280;
  font-size: 12px;
  text-align: center;
  margin: auto 0;
}
.reactions-live {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.reaction-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #1f222d;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  padding: 3px 9px;
  font-size: 12px;
  animation: wp-pop 0.2s ease-out;
}
@keyframes wp-pop {
  from { transform: scale(0.8); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
footer {
  padding: 10px 16px 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: #101117;
}
.reaction-bar {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
}
.react-btn {
  background: #1b1d26;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 10px;
  padding: 7px 0;
  font-size: 16px;
  cursor: pointer;
  transition: background 0.15s, transform 0.12s;
}
.react-btn:hover {
  background: #262936;
  transform: translateY(-1px);
}
.input-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #181a22;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 10px;
  padding: 4px 6px 4px 12px;
}
.input-wrap input {
  min-width: 0;
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: #f9fafb;
  font: inherit;
  font-size: 12.5px;
  padding: 5px 0;
}
.send-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: none;
  background: #ef4444;
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
  font-size: 13px;
  flex-shrink: 0;
  transition: background 0.15s;
}
.send-btn:hover { background: #dc2626; }
.idle-card {
  margin: auto 0;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: #9ca3af;
}
.idle-title {
  color: #f3f4f6;
  font-weight: 600;
  font-size: 14px;
}
`;

if (!(window as unknown as Record<string, boolean>)[LOADED_FLAG]) {
  (window as unknown as Record<string, boolean>)[LOADED_FLAG] = true;

  let activeAdapter: PlayerAdapter | null = null;
  let activeEngine: SyncEngine | null = null;
  let mounted = false;

  const ensureMounted = (): PlayerAdapter | null => {
    if (mounted && activeAdapter) return activeAdapter;
    const adapter = createPlayerAdapter();
    if (!adapter) return null;

    activeAdapter = adapter;
    mounted = true;

    const host = document.createElement("div");
    host.id = "watchparty-extension-root";
    const applyHostLayout = (isCollapsed: boolean, inRoom: boolean) => {
      if (isCollapsed || !inRoom) {
        Object.assign(host.style, {
          position: "fixed",
          zIndex: "2147483647",
          right: "20px",
          bottom: "20px",
          top: "auto",
          width: isCollapsed ? "auto" : "340px",
          height: isCollapsed ? "auto" : "240px",
          colorScheme: "dark",
        });
      } else {
        Object.assign(host.style, {
          position: "fixed",
          zIndex: "2147483647",
          right: "0px",
          top: "0px",
          bottom: "0px",
          width: "370px",
          height: "100vh",
          colorScheme: "dark",
        });
      }
    };
    applyHostLayout(false, false);
    (document.fullscreenElement ?? document.documentElement).append(host);

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLES;
    shadow.append(style);
    const mount = document.createElement("div");
    mount.style.height = "100%";
    shadow.append(mount);

    let current: SessionState = { connection: "disconnected", sync: "idle", chat: [], reactions: [] };
    let snap: PlayerSnapshot = adapter.getSnapshot();

    const App = () => {
      const [state, setState] = useState(current);
      const [snapshot, setSnapshot] = useState(snap);
      const [text, setText] = useState("");
      const [collapsed, setCollapsed] = useState(false);
      const [copied, setCopied] = useState(false);
      const chatEndRef = useRef<HTMLDivElement | null>(null);

      useEffect(() => {
        applyHostLayout(collapsed, Boolean(state.room));
      }, [collapsed, Boolean(state.room)]);

      useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, [state.chat.length]);

      useEffect(() => {
        const update = (s: SessionState) => {
          current = s;
          setState(s);
        };
        const engine = new SyncEngine(adapter, (m) => chrome.runtime.sendMessage(m), update);
        activeEngine = engine;

        const tick = window.setInterval(() => {
          snap = adapter.getSnapshot();
          setSnapshot(snap);
          if (snap.contentId) {
            chrome.runtime.sendMessage({ type: "REGISTER_PLAYER", snapshot: snap }).catch(() => {});
          }
        }, 1000);

        if (snap.contentId) {
          void chrome.runtime.sendMessage({ type: "REGISTER_PLAYER", snapshot: snap }).catch(() => {});
        }
        void chrome.runtime.sendMessage({ type: "GET_SESSION" }).then((r: any) => {
          if (r?.session) {
            engine.updateConnection("connected");
            if (r.session.room && r.session.member) engine.attachRoom(r.session.room, r.session.member);
          }
        });

        const fs = () => {
          if (document.fullscreenElement && host.parentElement !== document.fullscreenElement) {
            document.fullscreenElement.append(host);
          } else if (!document.fullscreenElement && host.parentElement !== document.documentElement) {
            document.documentElement.append(host);
          }
        };
        document.addEventListener("fullscreenchange", fs);

        return () => {
          clearInterval(tick);
          document.removeEventListener("fullscreenchange", fs);
          engine.destroy();
          if (activeEngine === engine) activeEngine = null;
        };
      }, []);

      const room = state.room;
      const send = () => {
        if (text.trim()) activeEngine?.sendChat(text.trim(), snapshot.position);
        setText("");
      };
      const copyInvite = () => {
        if (!room) return;
        void navigator.clipboard.writeText(room.code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        });
      };
      const leaveParty = () => {
        void chrome.runtime.sendMessage({ type: "LEAVE_ROOM" }).catch(() => {});
        activeEngine?.leave();
      };

      const progressPct = snapshot.duration > 0 ? Math.min(100, Math.max(0, (snapshot.position / snapshot.duration) * 100)) : 0;
      const isConnected = state.connection === "connected";

      return (
        <section className={collapsed ? "collapsed" : ""}>
          <header>
            <div className="brand">
              <div className="brand-icon">▶</div>
              <div className="brand-text">
                <span className="brand-title">Together</span>
                <span className="brand-sub">{room ? `Room ${room.code}` : "Watch party"}</span>
              </div>
            </div>
            <div className="header-actions">
              <span className={`live-pill ${isConnected ? "" : "offline"}`}>
                {isConnected ? "LIVE" : state.connection}
              </span>
              <button
                className="icon-btn"
                title={collapsed ? "Expand theater panel" : "Minimize"}
                onClick={() => setCollapsed(!collapsed)}
              >
                {collapsed ? "⤢" : "—"}
              </button>
              {room && (
                <button className="icon-btn exit" title="Exit party" onClick={leaveParty}>
                  ✕
                </button>
              )}
            </div>
          </header>

          {!collapsed && (
            <>
              <main>
                {!room ? (
                  <div className="idle-card">
                    <div className="idle-title">{snapshot.title || "Video ready"}</div>
                    <div>Open the Watch Party extension button in your toolbar to create or join a room.</div>
                  </div>
                ) : (
                  <>
                    <div className="room-header">
                      <div className="room-top">
                        <span>Current Room</span>
                        <span>👥 {room.members.length}</span>
                      </div>
                      <div className="room-title">{room.title || snapshot.title}</div>
                      <div className="members-row">
                        <div className="avatars-wrap">
                          <div className="avatars">
                            {room.members.slice(0, 5).map((m) => (
                              <span
                                className="avatar"
                                key={m.id}
                                title={`${m.name}${m.role === "host" ? " (Host)" : ""}`}
                                style={{ background: avatarColor(m.name) }}
                              >
                                {m.name.slice(0, 1).toUpperCase()}
                              </span>
                            ))}
                          </div>
                          <span className="friends-count">
                            {room.members.length} {room.members.length === 1 ? "person" : "friends"} watching
                          </span>
                        </div>
                        <button className="invite-btn" onClick={copyInvite}>
                          {copied ? "Copied!" : "Copy code"}
                        </button>
                      </div>
                    </div>

                    <div className="section-head">
                      <span>Now watching</span>
                      <span className="sync-badge">{state.sync === "in-sync" ? "Synced" : state.sync}</span>
                    </div>

                    <div className="now-card">
                      <div className="now-info">
                        <div className="now-thumb">◉</div>
                        <div className="now-meta">
                          <div className="now-title">{snapshot.title}</div>
                          <div className="now-sub">
                            {snapshot.source === "youtube" ? "YouTube" : "HTML5 Video"} · {snapshot.buffering ? "Buffering" : snapshot.status === "PLAYING" ? "Playing" : "Paused"}
                          </div>
                        </div>
                      </div>
                      <div className="time-row">
                        <span>
                          {formatTime(snapshot.position)} / {formatTime(snapshot.duration)}
                        </span>
                        <span className="time-sync">{state.sync === "in-sync" ? "In sync" : state.sync}</span>
                      </div>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                      </div>
                      <div className="controls">
                        <button
                          className="ctrl-btn primary"
                          disabled={state.member?.role !== "host"}
                          onClick={() => activeEngine?.requestPlayback(snapshot.status === "PLAYING" ? "pause" : "play")}
                        >
                          {snapshot.status === "PLAYING" ? "Pause" : "Play"}
                        </button>
                        <button
                          className="ctrl-btn"
                          disabled={state.member?.role !== "host"}
                          onClick={() => activeEngine?.requestPlayback("seek", { position: Math.max(0, snapshot.position - 10) })}
                        >
                          −10s
                        </button>
                        <button
                          className="ctrl-btn"
                          disabled={state.member?.role !== "host"}
                          onClick={() => activeEngine?.requestPlayback("seek", { position: snapshot.position + 10 })}
                        >
                          +10s
                        </button>
                        <button className="ctrl-btn" onClick={() => activeEngine?.resynchronizeFromGesture()}>
                          Sync
                        </button>
                      </div>
                    </div>

                    {state.autoplayBlocked && (
                      <div className="alert">Playback was blocked. Press Sync to continue.</div>
                    )}
                    {state.error && <div className="alert">{state.error}</div>}

                    <div className="chat-section">
                      <div className="section-head">
                        <span>Party chat</span>
                        <span style={{ color: "#7c818f", fontWeight: 500 }}>Messages</span>
                      </div>
                      {state.reactions.length > 0 && (
                        <div className="reactions-live">
                          {state.reactions.map((r) => (
                            <span className="reaction-pill" key={r.reactionId}>
                              {r.emoji} <span style={{ color: "#9ca3af", fontSize: 11 }}>{r.username}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="chat-list">
                        {state.chat.length === 0 ? (
                          <div className="chat-empty">Say hello to start the party chat.</div>
                        ) : (
                          state.chat.map((m) => (
                            <div className="chat-item" key={m.messageId}>
                              <span className="avatar" style={{ background: avatarColor(m.username), marginLeft: 0 }}>
                                {m.username.slice(0, 1).toUpperCase()}
                              </span>
                              <div className="chat-body">
                                <div className="chat-meta">
                                  <span className="chat-user">{m.username}</span>
                                  <span className="chat-time">{formatMessageTime(m.createdAt)}</span>
                                </div>
                                <div className="chat-text">{m.content}</div>
                              </div>
                            </div>
                          ))
                        )}
                        <div ref={chatEndRef} />
                      </div>
                    </div>
                  </>
                )}
              </main>

              {room && (
                <footer>
                  <div className="reaction-bar">
                    {REACTIONS.map((emoji) => (
                      <button className="react-btn" key={emoji} onClick={() => activeEngine?.sendReaction(emoji)}>
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <div className="input-wrap">
                    <input
                      placeholder="Send a message..."
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.repeat) {
                          e.preventDefault();
                          send();
                        }
                      }}
                    />
                    <button className="send-btn" title="Send message" onClick={send}>
                      ➤
                    </button>
                  </div>
                </footer>
              )}
            </>
          )}
        </section>
      );
    };

    createRoot(mount).render(<App />);
    return adapter;
  };

  chrome.runtime.onMessage.addListener((message: any, _sender: any, respond: any) => {
    if (message?.type === "GET_PLAYER_SNAPSHOT") {
      const adapter = ensureMounted();
      if (!adapter) return false;
      respond({ snapshot: adapter.getSnapshot() });
      return true;
    }
    if (message?.type === "SESSION_UPDATED") {
      if (!message.session) {
        activeEngine?.leave();
      } else {
        activeEngine?.updateConnection("connected");
        if (message.session.room && message.session.member) {
          activeEngine?.attachRoom(message.session.room, message.session.member);
        }
      }
      return;
    }
    if (message?.type === "WS_EVENT") activeEngine?.handleEnvelope(message.envelope);
    if (message?.type === "CONNECTION_STATUS") activeEngine?.updateConnection(message.connection);
    if (message?.type === "RESYNC_NOW") activeEngine?.resynchronizeFromGesture();
  });

  ensureMounted();
  window.addEventListener("yt-navigate-finish", () => {
    ensureMounted();
  });
  window.addEventListener("popstate", () => {
    ensureMounted();
  });
  const bootPoll = window.setInterval(() => {
    if (ensureMounted()) window.clearInterval(bootPoll);
  }, 1000);
}
