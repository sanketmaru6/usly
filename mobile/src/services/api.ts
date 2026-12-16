import { getApiBaseUrl } from "../constants/config";
import {
  IncomingRequest,
  MessageItem,
  UserContact,
  UserProfile,
} from "../types";

async function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const method = (init?.method || "GET").toUpperCase();
  const useAbort = method === "GET";
  const controller = useAbort ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 15000) : null;
  try {
    const res = await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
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
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Request timed out. Check your connection and try again.");
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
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

  async testPushNotification(username: string) {
    return apiFetch<{ ok: boolean; error?: string; ticket?: any }>("/api/user/push-token", {
      method: "PUT",
      body: JSON.stringify({ username }),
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
  async getMessages(myUsername: string, partnerUsername: string, since?: string) {
    const me = encodeURIComponent(myUsername);
    const partner = encodeURIComponent(partnerUsername);
    const sinceParam = since ? `&since=${encodeURIComponent(since)}` : "";
    return apiFetch<{ messages: MessageItem[]; readUpTo?: string | null }>(
      `/api/messages?myUsername=${me}&partnerUsername=${partner}${sinceParam}`
    );
  },

  async sendMessage(
    payload: {
      senderUsername: string;
      senderName: string;
      senderAvatar: string;
      receiverUsername?: string;
      receiverUsernames?: string[];
      type: MessageItem["type"];
      content: string;
      audioDuration?: number;
      isForwarded?: boolean;
    },
    onProgress?: (pct: number) => void
  ) {
    // Fast fetch path for small text/sticker/ping messages (avoids XHR setup overhead)
    if (!onProgress && payload.type !== "image" && payload.type !== "voice") {
      return apiFetch<{
        success: boolean;
        message: MessageItem;
        messages?: MessageItem[];
      }>("/api/messages", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }

    const postWithXhr = () =>
      new Promise<{
        success: boolean;
        message: MessageItem;
        messages?: MessageItem[];
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${getApiBaseUrl()}/api/messages`, true);
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.timeout = 30000;

        if (xhr.upload && onProgress) {
          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable && evt.total > 0) {
              const pct = Math.min(99, Math.max(1, Math.round((evt.loaded / evt.total) * 100)));
              onProgress(pct);
            }
          };
        }

        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || "{}");
            if (xhr.status >= 200 && xhr.status < 300) {
              onProgress?.(100);
              resolve(data);
            } else {
              reject(new Error(data?.error || `Request failed (${xhr.status})`));
            }
          } catch {
            reject(new Error(`Request failed (${xhr.status})`));
          }
        };

        xhr.onerror = () => reject(new Error("Network error while sending message."));
        xhr.ontimeout = () => reject(new Error("Request timed out. Please try again."));
        xhr.onabort = () => reject(new Error("Request was canceled."));

        try {
          xhr.send(JSON.stringify(payload));
        } catch (err) {
          reject(err);
        }
      });

    try {
      return await postWithXhr();
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (/cancel|network|timeout|aborted|reset/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 350));
        return await postWithXhr();
      }
      throw err;
    }
  },

  async reactToMessage(messageId: string, user: string, emoji: string) {
    return apiFetch<{ success: boolean }>("/api/messages", {
      method: "PUT",
      body: JSON.stringify({ messageId, user, emoji }),
    });
  },

  async markMessagesRead(myUsername: string, partnerUsername: string) {
    return apiFetch<{ success: boolean; updated: number }>("/api/messages", {
      method: "PATCH",
      body: JSON.stringify({ myUsername, partnerUsername }),
    });
  },

  // ── WebRTC Calls ──
  async getIceServers(username: string) {
    return apiFetch<{ iceServers: any[] }>(
      `/api/calls/ice-servers?username=${encodeURIComponent(username)}`
    );
  },

  async initiateCall(payload: {
    callId: string;
    callerUsername: string;
    callerName: string;
    callerAvatar: string;
    receiverUsername: string;
    receiverName: string;
    receiverAvatar: string;
    type: "audio" | "video";
    offer: any;
    candidates?: any[];
  }) {
    return apiFetch<{ success: boolean; call: any }>("/api/calls/signal", {
      method: "POST",
      body: JSON.stringify({ action: "initiate", ...payload }),
    });
  },

  async answerCall(callId: string, answer: any, candidates?: any[]) {
    return apiFetch<{ success: boolean; call: any }>("/api/calls/signal", {
      method: "POST",
      body: JSON.stringify({ action: "answer", callId, answer, candidates }),
    });
  },

  async sendCallIce(callId: string, role: "caller" | "receiver", candidates: any[]) {
    return apiFetch<{ success: boolean }>("/api/calls/signal", {
      method: "POST",
      body: JSON.stringify({ action: "ice", callId, role, candidates }),
    });
  },

  async endCall(
    callId: string,
    action: "end" | "decline" | "missed" = "end",
    durationSeconds?: number
  ) {
    return apiFetch<{ success: boolean }>("/api/calls/signal", {
      method: "POST",
      body: JSON.stringify({ action, callId, durationSeconds }),
    });
  },

  async getCallState(callId: string) {
    return apiFetch<{ call: any }>(
      `/api/calls/signal?callId=${encodeURIComponent(callId)}`
    );
  },

  async getIncomingCall(username: string) {
    return apiFetch<{ incomingCall: any | null }>(
      `/api/calls/signal?username=${encodeURIComponent(username)}`
    );
  },
};

export type StreamEvent =
  | { type: "connected"; username: string }
  | { type: "new_message"; message: MessageItem }
  | { type: "message_reaction"; messageId: string; user: string; emoji: string }
  | { type: "new_request"; request: IncomingRequest }
  | { type: "request_accepted"; request: any }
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
              if (parsed?.id && parsed?.senderUsername && parsed?.receiverUsername && parsed?.content !== undefined) {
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
