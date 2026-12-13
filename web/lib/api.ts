export type Member = {
  id: string;
  name: string;
  role: "host" | "guest";
  online: boolean;
  buffering: boolean;
  ready: boolean;
};

export type Playback = {
  status: "PLAYING" | "PAUSED";
  position: number;
  playbackRate: number;
  updatedAt: number;
  version: number;
};

export type Room = {
  code: string;
  source: "youtube" | "html5";
  contentId: string;
  title: string;
  hostId: string;
  playback: Playback;
  members: Member[];
  createdAt: number;
};

export type CreatedRoom = { room: Room; claimCode?: string };

function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  if (typeof window === "undefined") return "http://127.0.0.1:8080";
  const { hostname, protocol } = window.location;
  const preview = hostname.match(/^8328-(.+)$/);
  if (preview) return `${protocol}//8080-${preview[1]}`;
  if (hostname === "localhost" || hostname === "127.0.0.1") return "http://127.0.0.1:8080";
  throw new Error("The Watch Party API is not configured for this site. Set NEXT_PUBLIC_API_BASE_URL to the Go API's HTTPS origin.");
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
  } catch {
    throw new Error("Can't reach the Watch Party service. Check that the Go backend is running and its URL is configured.");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message ?? payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

export function inviteUrl(code: string): string {
  if (typeof window === "undefined") return `/room/${encodeURIComponent(code)}`;
  return `${window.location.origin}/room/${encodeURIComponent(code)}`;
}

export function youtubeVideoId(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] ?? null;
    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      const direct = url.searchParams.get("v");
      if (direct) return direct;
      const parts = url.pathname.split("/").filter(Boolean);
      if (["shorts", "live", "embed"].includes(parts[0] ?? "")) return parts[1] ?? null;
    }
  } catch {
    return null;
  }
  return null;
}
