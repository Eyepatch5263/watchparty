import type { PlayerSnapshot, ServerEnvelope } from "../types/protocol";

declare const __WATCHPARTY_API_BASE__: string;
const API = __WATCHPARTY_API_BASE__.replace(/\/$/, "");
type RoomSession = { room: any; member: any; resumeToken: string; ticket?: string };
let session: RoomSession | null = null;
let socket: WebSocket | null = null;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const tabs = new Map<number, number>();
const players = new Map<number, PlayerSnapshot>();
const sendEnvelope = (type: string, payload: unknown, eventId = crypto.randomUUID(), roomCode = session?.room?.code) => {
  if (socket?.readyState === WebSocket.OPEN && roomCode) socket.send(JSON.stringify({ v: 1, type, eventId, roomId: roomCode, sentAt: Date.now(), payload }));
};
const post = async <T,>(path: string, body?: unknown): Promise<T> => {
  const response = await fetch(`${API}${path}`, { method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? "Room service request failed.");
  return data as T;
};
async function persist() { if (session) await chrome.storage.local.set({ watchPartySession: session }); else await chrome.storage.local.remove("watchPartySession"); }
function broadcast(message: unknown) { for (const tabId of tabs.keys()) chrome.tabs.sendMessage(tabId, message).catch(() => {}); }
async function connect(ticket?: string) {
  if (!session) return;
  if (socket) { socket.onclose = null; socket.close(); }
  let auth = ticket ?? session.ticket;
  if (!auth) {
    const result = await post<{ticket:string}>(`/v1/rooms/${encodeURIComponent(session.room.code)}/ticket`, { resumeToken: session.resumeToken }); auth = result.ticket;
  }
  session.ticket = undefined; await persist();
  const url = new URL(`${API.replace(/^http/, "ws")}/ws`); url.searchParams.set("ticket", auth);
  const ws = new WebSocket(url); socket = ws;
  ws.onopen = () => { retry = 0; broadcast({ type: "CONNECTION_STATUS", connection: "connected" }); };
  ws.onmessage = (event) => { try { const envelope = JSON.parse(String(event.data)) as ServerEnvelope; if (envelope.type === "connection.ready") { const p = envelope.payload as any; session!.room = p.room; session!.member = p.member; void persist(); } broadcast({ type: "WS_EVENT", envelope }); } catch {} };
  ws.onclose = () => { if (socket !== ws) return; broadcast({ type: "CONNECTION_STATUS", connection: "reconnecting" }); if (retryTimer) clearTimeout(retryTimer); const delay = Math.min(30000, 500 * 2 ** retry++) * (0.7 + Math.random() * 0.6); retryTimer = setTimeout(() => void connect().catch(() => {}), delay); };
  ws.onerror = () => ws.close();
}
chrome.runtime.onStartup.addListener(() => void restore());
chrome.runtime.onInstalled.addListener(() => void restore());
async function restore() { const saved = (await chrome.storage.local.get("watchPartySession")).watchPartySession as RoomSession | undefined; if (saved) { session = saved; await connect().catch(() => {}); } }
chrome.alarms.create("watchparty-keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "watchparty-keepalive" && session && (!socket || socket.readyState > WebSocket.OPEN)) void connect().catch(() => {}); });
chrome.tabs.onRemoved.addListener((id) => { tabs.delete(id); players.delete(id); });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const tabId = sender.tab?.id;
  if (message?.type === "REGISTER_PLAYER" && tabId !== undefined) { players.set(tabId, message.snapshot as PlayerSnapshot); tabs.set(tabId, tabId); respond({ ok: true }); return; }
  if (message?.type === "WS_SEND") { sendEnvelope(message.eventType, message.payload, message.eventId, message.roomCode); respond({ ok: true }); return; }
  if (message?.type === "GET_SESSION") { respond({ session, player: tabId === undefined ? undefined : players.get(tabId) }); return; }
  if (message?.type === "PLAYER_SNAPSHOT" && message.snapshot) { if (tabId !== undefined) tabs.set(tabId, tabId); players.set(tabId ?? -1, message.snapshot as PlayerSnapshot); respond({ok:true}); return; }
  if (message?.type === "CREATE_ROOM" || message?.type === "JOIN_ROOM") {
    void (async () => {
      const snapshot = (message.snapshot as PlayerSnapshot | undefined) ?? (tabId === undefined ? undefined : players.get(tabId));
      if (!snapshot?.contentId) throw new Error("Open a YouTube or HTML5 video first.");
      const displayName = message.displayName || "Viewer";
      const result = message.type === "CREATE_ROOM"
        ? await post<RoomSession>("/v1/rooms", { source:snapshot.source, contentId:snapshot.contentId, title:snapshot.title, displayName, duration:snapshot.duration, creator:"extension" })
        : message.claimCode
          ? await post<RoomSession>(`/v1/rooms/${encodeURIComponent(message.roomCode)}/claim`, { claimCode:message.claimCode, source:snapshot.source, contentId:snapshot.contentId, displayName, duration:snapshot.duration })
          : await post<RoomSession>(`/v1/rooms/${encodeURIComponent(message.roomCode)}/join`, { source:snapshot.source, contentId:snapshot.contentId, displayName, duration:snapshot.duration });
      session = result; await persist(); broadcast({ type:"SESSION_UPDATED", session }); await connect(result.ticket); respond({ ok:true, session });
    })().catch((error) => respond({ ok:false, error:error instanceof Error ? error.message : "Could not join room." }));
    return true;
  }
  if (message?.type === "LEAVE_ROOM") { sendEnvelope("room.leave", {}); session = null; void persist(); if (socket) socket.close(); broadcast({type:"SESSION_UPDATED",session:null}); respond({ok:true}); return; }
  if (message?.type === "CHAT_SEND") { sendEnvelope("chat.send", {content:message.content, videoPosition:message.videoPosition}); respond({ok:true}); return; }
  if (message?.type === "REACTION_SEND") { sendEnvelope("reaction.send", {emoji:message.emoji}); respond({ok:true}); return; }
  if (message?.type === "RESYNC_NOW") { broadcast({type:"RESYNC_NOW"}); respond({ok:true}); return; }
  if (message?.type === "PLAYBACK_INTENT") { broadcast({type:"PLAYBACK_INTENT", action:message.action, position:message.position, playbackRate:message.playbackRate}); respond({ok:true}); return; }
});
void restore();
