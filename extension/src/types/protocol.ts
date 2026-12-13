export type PlayerSource = "youtube" | "html5";
export type PlaybackStatus = "PLAYING" | "PAUSED";
export type LocalPlayerEvent = "play" | "pause" | "seek" | "rate" | "buffering" | "ready" | "ended";

export interface PlayerSnapshot {
  source: PlayerSource;
  contentId: string;
  title: string;
  position: number;
  duration: number;
  playbackRate: number;
  status: PlaybackStatus;
  buffering: boolean;
  seeking: boolean;
  ready: boolean;
}

export interface PlayerAdapter {
  readonly platform: PlayerSource;
  detect(): boolean;
  getSnapshot(): PlayerSnapshot;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  subscribe(event: LocalPlayerEvent, callback: (snapshot: PlayerSnapshot) => void): () => void;
  destroy(): void;
}

export interface PlaybackState {
  source: PlayerSource;
  contentId: string;
  status: PlaybackStatus;
  position: number;
  playbackRate: number;
  updatedAt: number;
  version: number;
}

export interface Participant {
  id: string;
  name: string;
  role: "host" | "guest";
  online: boolean;
  buffering: boolean;
  ready: boolean;
  joinedAt: number;
}

export interface RoomView {
  code: string;
  source: PlayerSource;
  contentId: string;
  title: string;
  hostId: string;
  playback: PlaybackState;
  members: Participant[];
  createdAt: number;
}

export interface ServerEnvelope<T = unknown> {
  v: number;
  type: string;
  eventId: string;
  requestId?: string;
  roomId?: string;
  sentAt: number;
  payload: T;
}

export interface SessionState {
  room?: RoomView;
  member?: Participant;
  connection: "disconnected" | "connecting" | "connected" | "reconnecting" | "error";
  sync: "idle" | "syncing" | "in-sync" | "mismatch" | "autoplay-blocked" | "buffering";
  error?: string;
  autoplayBlocked?: boolean;
  chat: ChatMessage[];
  reactions: Reaction[];
  latestCommit?: { version: number; commandId: string; effectiveAt: number };
}

export interface ChatMessage {
  messageId: string;
  memberId: string;
  username: string;
  content: string;
  videoPosition: number;
  createdAt: number;
}

export interface Reaction {
  reactionId: string;
  memberId: string;
  username: string;
  emoji: string;
  createdAt: number;
}

export type ExtensionRequest =
  | { type: "GET_SESSION" }
  | { type: "GET_PLAYER_SNAPSHOT" }
  | { type: "CREATE_ROOM"; displayName?: string }
  | { type: "JOIN_ROOM"; roomCode: string; displayName?: string; claimCode?: string }
  | { type: "LEAVE_ROOM" }
  | { type: "PLAYBACK_INTENT"; action: "play" | "pause" | "seek" | "rate"; position?: number; playbackRate?: number }
  | { type: "CHAT_SEND"; content: string; videoPosition: number }
  | { type: "REACTION_SEND"; emoji: string }
  | { type: "RESYNC_NOW" }
  | { type: "SET_GEOMETRY"; geometry: { x: number; y: number; width: number; height: number; collapsed?: boolean } }
  | { type: "ENABLE_HTML5" }
  | { type: "REGISTER_PLAYER"; snapshot: PlayerSnapshot };

export const REACTION_CHOICES = ["❤️", "😂", "👏", "🔥", "😮", "🎉", "💯", "🍿"] as const;
