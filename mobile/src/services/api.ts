import { getApiBaseUrl } from "../constants/config";
import {
  CallHistoryItem,
  CallSignalData,
  IncomingRequest,
  MessageItem,
  UserContact,
  UserProfile,
} from "../types";

async function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const uslyApi = {
  // ── Profile & Users ──
  async upsertProfile(profile: Partial<UserProfile> & { username: string }) {
    return apiFetch<{
      success: boolean;
      user: UserProfile;
      dbConnected?: boolean;
    }>("/api/user/profile", {
      method: "POST",
      body: JSON.stringify(profile),
    });
  },

  async savePushToken(username: string, pushToken: string) {
    return apiFetch<{ success: boolean }>("/api/user/push-token", {
      method: "POST",
      body: JSON.stringify({ username, pushToken }),
    });
  },

  async searchUsers(query: string, excludeUsername: string) {
    const q = encodeURIComponent(query);
    const ex = encodeURIComponent(excludeUsername);
    return apiFetch<{ users: UserContact[] }>(
      `/api/users/search?q=${q}&currentUsername=${ex}`
    );
  },

  // ── Conversations & Requests ──
  async getConversations(username: string) {
    const u = encodeURIComponent(username);
    return apiFetch<{ conversations: UserContact[] }>(
      `/api/conversations?username=${u}`
    );
  },

  async getRequests(username: string) {
    const u = encodeURIComponent(username);
    return apiFetch<{
      incomingPending: IncomingRequest[];
      outgoingPending: IncomingRequest[];
      acceptedConnections: IncomingRequest[];
    }>(
      `/api/requests?username=${u}`
    );
  },

  async sendFriendRequest(payload: {
    senderUsername: string;
    senderName: string;
    senderAvatar: string;
    receiverUsername: string;
  }) {
    return apiFetch<{ success: boolean }>("/api/requests", {
      method: "POST",
      body: JSON.stringify({ action: "send", ...payload }),
    });
  },

  async respondFriendRequest(payload: {
    action: "accept" | "decline";
    requestId?: string;
    senderUsername?: string;
    receiverUsername?: string;
  }) {
    return apiFetch<{ success: boolean }>("/api/requests", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  // ── Messages ──
  async getMessages(myUsername: string, partnerUsername: string) {
    const me = encodeURIComponent(myUsername);
    const partner = encodeURIComponent(partnerUsername);
    return apiFetch<{ messages: MessageItem[] }>(
      `/api/messages?myUsername=${me}&partnerUsername=${partner}`
    );
  },

  async sendMessage(payload: {
    senderUsername: string;
    senderName: string;
    senderAvatar: string;
    receiverUsername: string;
    type: MessageItem["type"];
    content: string;
    audioDuration?: number;
  }) {
    return apiFetch<{ success: boolean; message: MessageItem }>("/api/messages", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async reactToMessage(messageId: string, user: string, emoji: string) {
    return apiFetch<{ success: boolean }>("/api/messages", {
      method: "PUT",
      body: JSON.stringify({ messageId, user, emoji }),
    });
  },

  // ── WebRTC Signaling & Call History ──
  async sendCallSignal(payload: Record<string, any>) {
    return apiFetch<{ success: boolean; callId?: string; call?: CallSignalData }>(
      "/api/calls/signal",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },

  async getCallState(params: { callId?: string; receiverUsername?: string }) {
    const qs = new URLSearchParams();
    if (params.callId) qs.set("callId", params.callId);
    if (params.receiverUsername) qs.set("receiverUsername", params.receiverUsername);
    return apiFetch<{ call: CallSignalData | null; incomingCall: CallSignalData | null }>(
      `/api/calls/signal?${qs.toString()}`
    );
  },

  async getCallHistory(username: string) {
    const u = encodeURIComponent(username);
    return apiFetch<{ history: CallHistoryItem[] }>(`/api/calls/history?username=${u}`);
  },
};

export type StreamEvent =
  | { type: "connected"; username: string }
  | { type: "new_message"; message: MessageItem }
  | { type: "message_reaction"; messageId: string; user: string; emoji: string }
  | { type: "new_request"; request: IncomingRequest }
  | { type: "request_accepted"; request: any }
  | { type: "call_signal"; call: CallSignalData }
  | { type: "call_reaction"; callId: string; emoji: string }
  | { type: string; [key: string]: any };

/**
 * XMLHttpRequest-based SSE subscriber that works reliably on iOS & Android React Native.
 */
export function subscribeToUserStream(
  username: string,
  onEvent: (event: StreamEvent) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  let closed = false;
  let xhr: XMLHttpRequest | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let lastIndex = 0;
  let pendingText = "";
  let retryDelay = 1500;

  const connect = () => {
    if (closed || !username) return;
    lastIndex = 0;
    pendingText = "";
    const url = `${getApiBaseUrl()}/api/calls/stream?username=${encodeURIComponent(username)}`;
    xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.setRequestHeader("Accept", "text/event-stream");
    xhr.setRequestHeader("Cache-Control", "no-cache");

    xhr.onreadystatechange = () => {
      if (!xhr || closed) return;
      if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED) {
        retryDelay = 1500;
        onStatusChange?.(true);
      }
      if (xhr.readyState === XMLHttpRequest.LOADING || xhr.readyState === XMLHttpRequest.DONE) {
        const text = xhr.responseText || "";
        const chunk = text.slice(lastIndex);
        lastIndex = text.length;
        if (chunk) {
          pendingText += chunk;
          const frames = pendingText.split(/\r?\n\r?\n/);
          pendingText = frames.pop() || "";
          for (const frame of frames) {
            const data = frame
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .join("\n");
            if (!data) continue;
            try {
              const parsed = JSON.parse(data);
              if (
                parsed?.type === "incoming_call" ||
                parsed?.type === "active_call" ||
                parsed?.type === "call_update" ||
                parsed?.type === "call_ended"
              ) {
                onEvent({ ...parsed, type: "call_signal", call: parsed.call });
              } else if (parsed?.call && parsed?.status) {
                onEvent({ type: "call_signal", call: parsed.call });
              } else if (parsed?.callId && parsed?.callerUsername && parsed?.receiverUsername && parsed?.status) {
                onEvent({ type: "call_signal", call: parsed });
              } else if (parsed?.id && parsed?.senderUsername && parsed?.receiverUsername && parsed?.content !== undefined) {
                onEvent({ type: "new_message", message: parsed });
              } else if (parsed?.id && parsed?.senderUsername && parsed?.receiverUsername && parsed?.status) {
                onEvent({
                  type: parsed.status === "accepted" ? "request_accepted" : "new_request",
                  request: parsed,
                });
              } else {
                onEvent(parsed);
              }
            } catch {
              console.warn("Ignoring malformed user stream event.");
            }
          }
        }
      }
      if (xhr.readyState === XMLHttpRequest.DONE && !closed) {
        pendingText = "";
        onStatusChange?.(false);
        scheduleReconnect();
      }
    };

    xhr.onerror = () => {
      if (!closed) {
        onStatusChange?.(false);
        scheduleReconnect();
      }
    };

    try {
      xhr.send();
    } catch {
      scheduleReconnect();
    }
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      retryDelay = Math.min(retryDelay * 1.5, 10000);
      connect();
    }, retryDelay);
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (xhr) {
      try {
        xhr.abort();
      } catch {}
    }
  };
}
