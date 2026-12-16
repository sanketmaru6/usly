import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking, Modal, StatusBar, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { loadApiBaseUrl, USLY_COLORS } from "./src/constants/config";
import { DEFAULT_THEME_ID } from "./src/constants/themes";
import { PingOption } from "./src/constants/lovePings";
import { subscribeToUserStream, uslyApi } from "./src/services/api";
import { mobileNotifications } from "./src/services/notifications";
import {
  CallSessionData,
  ChatThemeId,
  IncomingRequest,
  MessageItem,
  ToastNotification,
  UserContact,
  UserProfile,
} from "./src/types";
import LoginScreen from "./src/screens/LoginScreen";
import ChatHubScreen from "./src/screens/ChatHubScreen";
import ChatRoomScreen from "./src/screens/ChatRoomScreen";
import CallScreen, { CallSignalEvent } from "./src/screens/CallScreen";
import NotificationToast from "./src/components/NotificationToast";
import ThemePickerModal from "./src/components/ThemePickerModal";
import PingPickerModal from "./src/components/PingPickerModal";
import ProfileEditModal from "./src/components/ProfileEditModal";

const PROFILE_KEY = "usly_mobile_profile";
const THEME_KEY = "usly_mobile_theme";
const MESSAGE_CACHE_LIMIT = 50;
const PENDING_MESSAGE_TIMEOUT_MS = 30_000;

function getMessageCacheKey(username: string, partnerUsername: string) {
  return `usly_mobile_messages_${username.toLowerCase()}_${partnerUsername.toLowerCase()}`;
}

function getConversationsCacheKey(username: string) {
  return `usly_mobile_conversations_${username.toLowerCase()}`;
}

function mergeMessages(current: MessageItem[], incoming: MessageItem[]): MessageItem[] {
  const map = new Map<string, MessageItem>();
  for (const m of current) {
    map.set(m.id, m);
  }
  for (const m of incoming) {
    if (!m.id.startsWith("opt_")) {
      const messageTime = new Date(m.createdAt).getTime();
      const matchingOptimistic = Array.from(map.entries())
        .filter(
          ([id, existing]) =>
            id.startsWith("opt_") &&
            existing.content === m.content &&
            existing.type === m.type &&
            existing.senderUsername.toLowerCase() === m.senderUsername.toLowerCase() &&
            existing.receiverUsername.toLowerCase() === m.receiverUsername.toLowerCase()
        )
        .sort(
          ([, a], [, b]) =>
            Math.abs(new Date(a.createdAt).getTime() - messageTime) -
            Math.abs(new Date(b.createdAt).getTime() - messageTime)
        )[0];
      if (matchingOptimistic) {
        map.delete(matchingOptimistic[0]);
      }
    }
    map.set(m.id, m);
  }
  return Array.from(map.values())
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-MESSAGE_CACHE_LIMIT);
}

function areMessagesEqual(a: MessageItem[], b: MessageItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const mA = a[i];
    const mB = b[i];
    if (
      mA.id !== mB.id ||
      mA.content !== mB.content ||
      mA.type !== mB.type ||
      Boolean(mA.isRead) !== Boolean(mB.isRead) ||
      Boolean(mA.pending) !== Boolean(mB.pending) ||
      mA.progress !== mB.progress ||
      Boolean(mA.failed) !== Boolean(mB.failed) ||
      (mA.reactions?.length || 0) !== (mB.reactions?.length || 0)
    ) {
      return false;
    }
  }
  return true;
}

function formatPreview(msg: MessageItem, myUsername: string): string {
  let preview = msg.content;
  if (msg.type === "love_ping") preview = "💖 Sent a Love Ping!";
  else if (msg.type === "image") preview = "📷 Photo";
  else if (msg.type === "voice") preview = `🎤 Voice note (${msg.audioDuration || 3}s)`;
  else if (msg.type === "sticker") preview = `✨ ${msg.content}`;
  else if (msg.type === "question") preview = `❓ ${msg.content}`;

  return msg.senderUsername.toLowerCase() === myUsername.toLowerCase()
    ? `You: ${preview}`
    : preview;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [themeId, setThemeId] = useState<ChatThemeId>(DEFAULT_THEME_ID);
  const [streamConnected, setStreamConnected] = useState(false);

  const [conversations, setConversations] = useState<UserContact[]>([]);
  const [requests, setRequests] = useState<IncomingRequest[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<UserContact[]>([]);

  const [activePartner, setActivePartner] = useState<UserContact | null>(null);
  const [hubTab, setHubTab] = useState<"chats" | "requests" | "search" | "profile">("chats");
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [heartTrigger, setHeartTrigger] = useState(0);

  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [pingPickerOpen, setPingPickerOpen] = useState(false);
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [activeCall, setActiveCall] = useState<CallSessionData | null>(null);
  const [callSignalEvent, setCallSignalEvent] = useState<CallSignalEvent | null>(null);
  const activeCallRef = useRef<CallSessionData | null>(null);
  activeCallRef.current = activeCall;

  const appStateRef = useRef<string>(AppState.currentState || "active");
  const activePartnerRef = useRef<UserContact | null>(null);
  const handledNotificationIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<MessageItem[]>([]);
  const threadsRef = useRef<Record<string, MessageItem[]>>({});
  const syncedThreadsRef = useRef<Set<string>>(new Set());
  const conversationsRef = useRef<UserContact[]>([]);
  const saveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  activePartnerRef.current = activePartner;
  messagesRef.current = messages;
  conversationsRef.current = conversations;

  useEffect(() => {
    mobileNotifications.setActiveChatPartner(activePartner?.username ?? null);
  }, [activePartner?.username]);

  // Bootstrap persisted profile, theme, and API base URL
  useEffect(() => {
    (async () => {
      await loadApiBaseUrl();
      const [savedProfile, savedTheme] = await Promise.all([
        AsyncStorage.getItem(PROFILE_KEY),
        AsyncStorage.getItem(THEME_KEY),
      ]);
      if (savedProfile) {
        try {
          setProfile(JSON.parse(savedProfile));
        } catch { }
      }
      if (savedTheme === "sunset" || savedTheme === "cyber" || savedTheme === "rose") {
        setThemeId(savedTheme);
      }
      setReady(true);
    })();
  }, []);

  // Restore cached conversations immediately when profile is ready
  useEffect(() => {
    if (!profile?.username) return;
    void AsyncStorage.getItem(getConversationsCacheKey(profile.username))
      .then((cached) => {
        if (!cached) return;
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setConversations((prev) => (prev.length === 0 ? parsed : prev));
        }
      })
      .catch(() => { });
  }, [profile?.username]);

  const refreshHubData = useCallback(async () => {
    if (!profile?.username) return;
    const [convRes, reqRes] = await Promise.all([
      uslyApi.getConversations(profile.username).catch(() => null),
      uslyApi.getRequests(profile.username).catch(() => null),
    ]);
    if (convRes) {
      const activeKey = activePartnerRef.current?.username.toLowerCase();
      const nextConvs = (convRes.conversations || []).map((c) =>
        c.username.toLowerCase() === activeKey ? { ...c, unreadCount: 0 } : c
      );
      setConversations((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(nextConvs)) return prev;
        void AsyncStorage.setItem(
          getConversationsCacheKey(profile.username),
          JSON.stringify(nextConvs)
        ).catch(() => { });
        return nextConvs;
      });
    }
    if (reqRes) {
      const nextReqs = reqRes.incomingPending || [];
      setRequests((prev) =>
        JSON.stringify(prev) === JSON.stringify(nextReqs) ? prev : nextReqs
      );
    }
  }, [profile?.username]);

  const upsertConversationPreview = useCallback(
    (msg: MessageItem, partnerUsername: string, incrementUnread: boolean) => {
      if (!profile?.username) return;
      const key = partnerUsername.toLowerCase();
      const preview = formatPreview(msg, profile.username);
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.username.toLowerCase() === key);
        if (idx === -1) return prev;
        const target = prev[idx];
        const updated: UserContact = {
          ...target,
          lastMessage: preview,
          lastMessageTime: msg.createdAt,
          unreadCount: incrementUnread ? (target.unreadCount || 0) + 1 : 0,
        };
        const next = [updated, ...prev.filter((_, i) => i !== idx)];
        void AsyncStorage.setItem(
          getConversationsCacheKey(profile.username),
          JSON.stringify(next)
        ).catch(() => { });
        return next;
      });
    },
    [profile?.username]
  );

  const upsertThreadMessages = useCallback(
    (partnerUsername: string, incoming: MessageItem[]) => {
      if (!profile?.username || incoming.length === 0) return;
      const partnerKey = partnerUsername.toLowerCase();
      const currentThread = threadsRef.current[partnerKey] || [];
      const merged = mergeMessages(currentThread, incoming);

      if (!areMessagesEqual(currentThread, merged)) {
        threadsRef.current[partnerKey] = merged;
        if (saveTimersRef.current[partnerKey]) {
          clearTimeout(saveTimersRef.current[partnerKey]);
        }
        saveTimersRef.current[partnerKey] = setTimeout(() => {
          void AsyncStorage.setItem(
            getMessageCacheKey(profile.username, partnerKey),
            JSON.stringify(threadsRef.current[partnerKey] || merged)
          ).catch(() => { });
        }, 800);
      }

      if (activePartnerRef.current?.username.toLowerCase() === partnerKey) {
        if (!areMessagesEqual(messagesRef.current, merged)) {
          messagesRef.current = merged;
          setMessages(merged);
        }
      }
    },
    [profile?.username]
  );

  const applyReadReceipt = useCallback(
    (partnerUsername: string, readUpTo?: string | null) => {
      if (!profile?.username || !readUpTo) return;
      const partnerKey = partnerUsername.toLowerCase();
      const readMs = new Date(readUpTo).getTime();
      if (Number.isNaN(readMs)) return;

      const currentThread = threadsRef.current[partnerKey];
      if (!currentThread || currentThread.length === 0) return;

      let changed = false;
      const updated = currentThread.map((m) => {
        if (
          !m.isRead &&
          !m.id.startsWith("opt_") &&
          m.senderUsername.toLowerCase() === profile.username.toLowerCase() &&
          new Date(m.createdAt).getTime() <= readMs
        ) {
          changed = true;
          return { ...m, isRead: true };
        }
        return m;
      });
      if (!changed) return;

      threadsRef.current[partnerKey] = updated;
      void AsyncStorage.setItem(
        getMessageCacheKey(profile.username, partnerKey),
        JSON.stringify(updated)
      ).catch(() => { });

      if (activePartnerRef.current?.username.toLowerCase() === partnerKey) {
        messagesRef.current = updated;
        setMessages(updated);
      }
    },
    [profile?.username]
  );

  const syncThread = useCallback(
    async (partnerUsername: string, incremental = false) => {
      if (!profile?.username) return;
      const partnerKey = partnerUsername.toLowerCase();
      const existingThread = threadsRef.current[partnerKey] || [];

      if (existingThread.length === 0) {
        try {
          const cached = await AsyncStorage.getItem(
            getMessageCacheKey(profile.username, partnerKey)
          );
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              upsertThreadMessages(partnerKey, parsed);
            }
          }
        } catch { }
      }

      try {
        let since: string | undefined;
        if (incremental && existingThread.length > 0) {
          const lastConfirmed = [...existingThread]
            .reverse()
            .find((m) => !m.id.startsWith("opt_"));
          since = lastConfirmed?.createdAt;
        }
        const res = await uslyApi.getMessages(profile.username, partnerUsername, since);
        syncedThreadsRef.current.add(partnerKey);
        const serverMessages = res.messages || [];
        if (serverMessages.length > 0) {
          const existingIds = new Set(existingThread.map((m) => m.id));
          const newPartnerMsgs = serverMessages.filter(
            (m) =>
              !existingIds.has(m.id) &&
              m.senderUsername.toLowerCase() !== profile.username.toLowerCase()
          );
          upsertThreadMessages(partnerKey, serverMessages);
          const latest = serverMessages[serverMessages.length - 1];
          const isOpen = activePartnerRef.current?.username.toLowerCase() === partnerKey;
          if (latest) {
            upsertConversationPreview(latest, partnerKey, !isOpen && newPartnerMsgs.length > 0);
          }
          if (isOpen && newPartnerMsgs.length > 0) {
            void uslyApi.markMessagesRead(profile.username, partnerKey).catch(() => { });
            const newest = newPartnerMsgs[newPartnerMsgs.length - 1];
            if (newest.type === "love_ping") setHeartTrigger((t) => t + 1);
            void mobileNotifications.triggerLoveHaptic();
          }
        }

        if (res.readUpTo) {
          applyReadReceipt(partnerKey, res.readUpTo);
        }

        const staleBefore = Date.now() - PENDING_MESSAGE_TIMEOUT_MS;
        const stalePending = (threadsRef.current[partnerKey] || [])
          .filter((message) => message.id.startsWith("opt_") && message.pending)
          .filter((message) => new Date(message.createdAt).getTime() < staleBefore)
          .map((message) => ({
            ...message,
            pending: false,
            failed: true,
          }));
        if (stalePending.length > 0) {
          upsertThreadMessages(partnerKey, stalePending);
        }
      } catch (err) {
        console.warn("Thread sync error:", err);
      }
    },
    [profile?.username, applyReadReceipt, upsertConversationPreview, upsertThreadMessages]
  );

  // Warm cached threads & initial sync for conversations (incremental if already cached)
  useEffect(() => {
    if (!profile?.username || conversations.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const conv of conversations) {
        if (cancelled) break;
        if (activePartnerRef.current) continue;
        const key = conv.username.toLowerCase();
        if (!syncedThreadsRef.current.has(key)) {
          const hasCached = (threadsRef.current[key]?.length || 0) > 0;
          await syncThread(conv.username, hasCached);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.username, conversations.length, syncThread]);

  // Foreground / background tracking
  useEffect(() => {
    if (!profile?.username) return;
    const subscription = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;
      if (nextState !== "active") return;

      void mobileNotifications.clearBadge();
      void mobileNotifications.initialize(profile.username, false).catch((error) => {
        console.warn("Could not refresh notification registration:", error);
      });
      void refreshHubData();
      const partner = activePartnerRef.current;
      if (partner) void syncThread(partner.username, true);
    });
    return () => subscription.remove();
  }, [profile?.username, refreshHubData, syncThread]);

  // Push notifications registration & response handlers
  useEffect(() => {
    if (!profile?.username) return;
    void mobileNotifications
      .initialize(profile.username)
      .then((token) => {
        if (!token) {
          Alert.alert(
            "Notifications are off",
            "Enable notifications for Usly in Android settings to receive messages on the lock screen.",
            [
              { text: "Later", style: "cancel" },
              { text: "Open settings", onPress: () => void Linking.openSettings() },
            ]
          );
        }
      })
      .catch((error) => {
        console.warn("Could not initialize notifications:", error);
        Alert.alert(
          "Push setup failed",
          error instanceof Error
            ? error.message
            : "Could not register this device for notifications."
        );
      });

    const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
      const notificationId = response.notification.request.identifier;
      if (handledNotificationIdsRef.current.has(notificationId)) return;
      handledNotificationIdsRef.current.add(notificationId);

      const data: any = response.notification.request.content.data || {};

      if (
        response.actionIdentifier === "reply" &&
        "userText" in response &&
        typeof response.userText === "string" &&
        response.userText.trim() &&
        data.senderUsername
      ) {
        const replyText = response.userText.trim();
        void uslyApi
          .sendMessage({
            senderUsername: profile.username,
            senderName: profile.name,
            senderAvatar: profile.avatar,
            receiverUsername: String(data.senderUsername),
            type: "text",
            content: replyText,
          })
          .then((res) => {
            if (res.message) {
              upsertThreadMessages(String(data.senderUsername), [res.message]);
              upsertConversationPreview(res.message, String(data.senderUsername), false);
            }
          })
          .catch(() => { });
        return;
      }

      if ((data.kind === "message" || data.kind === "request_accepted") && data.senderUsername) {
        const contact: UserContact = {
          username: data.senderUsername,
          name: data.senderName || data.senderUsername,
          avatar:
            data.senderAvatar ||
            `https://api.dicebear.com/7.x/big-ears/png?seed=${data.senderUsername}`,
          status: "online",
        };
        const key = contact.username.toLowerCase();
        const existing = threadsRef.current[key] || [];
        activePartnerRef.current = contact;
        setActivePartner(contact);
        messagesRef.current = existing;
        setMessages(existing);
        void syncThread(contact.username, existing.length > 0);
      } else if (data.kind === "incoming_call" && data.callId && !activeCallRef.current) {
        void uslyApi
          .getCallState(String(data.callId))
          .then((res) => {
            const c = res?.call;
            if (c && c.status === "ringing" && !activeCallRef.current) {
              setActiveCall({
                callId: c.callId,
                type: c.type === "audio" ? "audio" : "video",
                status: "ringing",
                direction: "incoming",
                partner: {
                  username: c.callerUsername,
                  name: c.callerName || c.callerUsername,
                  avatar:
                    c.callerAvatar ||
                    `https://api.dicebear.com/7.x/big-ears/png?seed=${c.callerUsername}`,
                  status: "online",
                },
                offer: c.offer,
                callerCandidates: c.callerCandidates || [],
              });
            }
          })
          .catch(() => { });
      } else if (data.kind === "new_request") {
        void refreshHubData();
      }
    };

    const sub = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      const data: any = notification.request.content.data || {};
      if (data.kind !== "message" || !data.senderUsername) return;
      void syncThread(String(data.senderUsername), true);
    });

    void Notifications.getLastNotificationResponseAsync()
      .then(async (response) => {
        if (response) handleNotificationResponse(response);
        await Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => { });

    return () => {
      sub.remove();
      receivedSub.remove();
    };
  }, [profile?.username, profile?.name, profile?.avatar, refreshHubData, syncThread, upsertConversationPreview, upsertThreadMessages]);

  // Real-time SSE stream (cross-instance MongoDB-backed on server)
  useEffect(() => {
    if (!profile?.username) return;
    void refreshHubData();

    const unsub = subscribeToUserStream(
      profile.username,
      (evt) => {
        if (evt.type === "new_message" && evt.message) {
          const msg = evt.message as MessageItem;
          const partnerUname =
            msg.senderUsername.toLowerCase() === profile.username.toLowerCase()
              ? msg.receiverUsername.toLowerCase()
              : msg.senderUsername.toLowerCase();

          const isFromPartner =
            msg.senderUsername.toLowerCase() !== profile.username.toLowerCase();
          const isChatOpen =
            activePartnerRef.current?.username.toLowerCase() === partnerUname;

          upsertThreadMessages(partnerUname, [msg]);
          upsertConversationPreview(msg, partnerUname, isFromPartner && !isChatOpen);

          if (isFromPartner) {
            const isBg = appStateRef.current !== "active";
            mobileNotifications.notifyMessage(
              msg.senderName,
              msg.senderUsername,
              msg.content,
              msg.type,
              isBg,
              msg.id
            );

            if (msg.type === "love_ping") {
              setHeartTrigger((t) => t + 1);
            }

            if (isChatOpen && !isBg) {
              void uslyApi.markMessagesRead(profile.username, partnerUname).catch(() => { });
            } else if (!isBg && !isChatOpen) {
              setToast({
                id: msg.id,
                senderName: msg.senderName,
                senderUsername: msg.senderUsername,
                senderAvatar:
                  msg.senderAvatar ||
                  `https://api.dicebear.com/7.x/big-ears/png?seed=${msg.senderUsername}`,
                content: msg.content,
                type: msg.type === "question" ? "text" : msg.type,
                timestamp: Date.now(),
              });
            }
          }

          if (!conversationsRef.current.some((c) => c.username.toLowerCase() === partnerUname)) {
            void refreshHubData();
          }
        } else if (evt.type === "message_reaction") {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== evt.messageId) return m;
              const nextReactions = [...(m.reactions || [])];
              const idx = nextReactions.findIndex((r) => r.user === evt.user);
              if (idx > -1) {
                if (nextReactions[idx].emoji === evt.emoji) nextReactions.splice(idx, 1);
                else nextReactions[idx].emoji = evt.emoji;
              } else {
                nextReactions.push({ user: evt.user, emoji: evt.emoji });
              }
              return { ...m, reactions: nextReactions };
            })
          );
        } else if (evt.type === "messages_read" && evt.by && evt.readUpTo) {
          applyReadReceipt(String(evt.by), String(evt.readUpTo));
        } else if (evt.type === "call_incoming" && evt.call && !activeCallRef.current) {
          const c = evt.call;
          setActiveCall({
            callId: c.callId,
            type: c.type === "audio" ? "audio" : "video",
            status: "ringing",
            direction: "incoming",
            partner: {
              username: c.callerUsername,
              name: c.callerName || c.callerUsername,
              avatar:
                c.callerAvatar ||
                `https://api.dicebear.com/7.x/big-ears/png?seed=${c.callerUsername}`,
              status: "online",
            },
            offer: c.offer,
            callerCandidates: c.callerCandidates || [],
          });
        } else if (
          (evt.type === "call_answered" ||
            evt.type === "call_ice" ||
            evt.type === "call_ended") &&
          evt.callId
        ) {
          setCallSignalEvent({
            type: evt.type,
            callId: evt.callId,
            answer: evt.answer,
            receiverCandidates: evt.receiverCandidates,
            candidates: evt.candidates,
            status: evt.status,
            ts: Date.now(),
          });
        } else if (evt.type === "new_request" || evt.type === "request_accepted") {
          void refreshHubData();
        }
      },
      setStreamConnected
    );

    return () => unsub();
  }, [profile?.username, applyReadReceipt, refreshHubData, upsertConversationPreview, upsertThreadMessages]);

  // Adaptive incremental sync for the open chat (fast 2s when SSE is down, gentle 7s when SSE is live)
  useEffect(() => {
    if (!profile?.username || !activePartner?.username) return;
    let cancelled = false;
    let inFlight = false;
    const delay = streamConnected ? 7000 : 2000;
    const timer = setInterval(async () => {
      if (cancelled || inFlight || appStateRef.current !== "active") return;
      inFlight = true;
      try {
        await syncThread(activePartner.username, true);
      } finally {
        inFlight = false;
      }
    }, delay);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [profile?.username, activePartner?.username, streamConnected, syncThread]);

  // Periodic hub sync when SSE is disconnected (or gentle 20s reconciliation)
  useEffect(() => {
    if (!profile?.username) return;
    const delay = streamConnected ? 20000 : 6000;
    const timer = setInterval(() => {
      if (appStateRef.current !== "active") return;
      void refreshHubData();
    }, delay);
    return () => clearInterval(timer);
  }, [profile?.username, streamConnected, refreshHubData]);

  // Search users only on Search tab or when typing
  useEffect(() => {
    if (!profile?.username) return;
    if (hubTab !== "search" && !searchQuery.trim()) return;
    const t = setTimeout(async () => {
      const res = await uslyApi
        .searchUsers(searchQuery, profile.username)
        .catch(() => ({ users: [] }));
      setSearchResults(res.users || []);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, profile?.username, hubTab]);

  const handleLoginSuccess = async (newProfile: UserProfile) => {
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(newProfile));
    setProfile(newProfile);
  };

  const handleLogout = async () => {
    await AsyncStorage.removeItem(PROFILE_KEY);
    mobileNotifications.setCurrentUser(null);
    setProfile(null);
    setActivePartner(null);
    threadsRef.current = {};
    syncedThreadsRef.current.clear();
  };

  const handleSaveProfile = async (updated: UserProfile) => {
    setProfile(updated);
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
    await uslyApi.upsertProfile(updated).catch(() => { });
  };

  const handleSelectTheme = async (id: ChatThemeId) => {
    setThemeId(id);
    await AsyncStorage.setItem(THEME_KEY, id);
  };

  const handleOpenChat = async (contact: UserContact) => {
    const key = contact.username.toLowerCase();
    const cached = threadsRef.current[key] || [];
    activePartnerRef.current = contact;
    setActivePartner(contact);
    messagesRef.current = cached;
    setMessages(cached);
    setConversations((prev) =>
      prev.map((c) => (c.username.toLowerCase() === key ? { ...c, unreadCount: 0 } : c))
    );
    void mobileNotifications.clearBadge();
    if (profile?.username) {
      void uslyApi.markMessagesRead(profile.username, key).catch(() => { });
    }
    void syncThread(contact.username, cached.length > 0 && syncedThreadsRef.current.has(key));
  };

  const sendMessageTo = async (
    receiver: UserContact,
    type: MessageItem["type"],
    content: string,
    audioDuration?: number,
    isForwarded = false
  ) => {
    if (!profile) return;
    if (type === "love_ping") {
      setHeartTrigger((t) => t + 1);
      mobileNotifications.triggerLoveHaptic();
    }

    const optId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const isMedia = type === "image" || type === "voice";
    const optimisticMsg: MessageItem = {
      id: optId,
      senderUsername: profile.username.toLowerCase(),
      senderName: profile.name,
      senderAvatar: profile.avatar,
      receiverUsername: receiver.username.toLowerCase(),
      type,
      content,
      audioDuration,
      reactions: [],
      pending: true,
      progress: isMedia ? 1 : undefined,
      isRead: false,
      isForwarded,
      createdAt: new Date().toISOString(),
    };
    upsertThreadMessages(receiver.username, [optimisticMsg]);
    upsertConversationPreview(optimisticMsg, receiver.username, false);

    try {
      const res = await uslyApi.sendMessage(
        {
          senderUsername: profile.username,
          senderName: profile.name,
          senderAvatar: profile.avatar,
          receiverUsername: receiver.username,
          type,
          content,
          audioDuration,
          isForwarded,
        },
        isMedia
          ? (pct) => {
            upsertThreadMessages(receiver.username, [{ ...optimisticMsg, progress: pct }]);
          }
          : undefined
      );
      if (!res.message?.id) {
        throw new Error("The server did not confirm delivery. Please try again.");
      }
      upsertThreadMessages(receiver.username, [
        { ...res.message, pending: false, progress: 100, failed: false },
      ]);
    } catch (error) {
      const key = receiver.username.toLowerCase();
      const markedFailed = (threadsRef.current[key] || []).map((m) =>
        m.id === optId ? { ...m, pending: false, failed: true } : m
      );
      threadsRef.current[key] = markedFailed;
      if (activePartnerRef.current?.username.toLowerCase() === key) {
        messagesRef.current = markedFailed;
        setMessages(markedFailed);
      }
      throw error;
    }
  };

  const handleSendMessage = async (
    type: MessageItem["type"],
    content: string,
    audioDuration?: number
  ) => {
    if (!activePartner) return;
    await sendMessageTo(activePartner, type, content, audioDuration, false);
  };

  const handleForwardMessages = async (message: MessageItem, receivers: UserContact[]) => {
    if (!profile || receivers.length === 0) return;
    const nowIso = new Date().toISOString();
    const optIds = new Map<string, string>();

    const isMedia = message.type === "image" || message.type === "voice";
    const optMsgs = new Map<string, MessageItem>();

    for (const receiver of receivers) {
      const key = receiver.username.toLowerCase();
      const optId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      optIds.set(key, optId);
      const optimisticMsg: MessageItem = {
        id: optId,
        senderUsername: profile.username.toLowerCase(),
        senderName: profile.name,
        senderAvatar: profile.avatar,
        receiverUsername: key,
        type: message.type,
        content: message.content,
        audioDuration: message.audioDuration,
        reactions: [],
        pending: true,
        progress: isMedia ? 1 : undefined,
        isRead: false,
        isForwarded: true,
        createdAt: nowIso,
      };
      optMsgs.set(key, optimisticMsg);
      upsertThreadMessages(receiver.username, [optimisticMsg]);
      upsertConversationPreview(optimisticMsg, receiver.username, false);
    }

    try {
      const res = await uslyApi.sendMessage(
        {
          senderUsername: profile.username,
          senderName: profile.name,
          senderAvatar: profile.avatar,
          receiverUsernames: receivers.map((r) => r.username),
          type: message.type,
          content: message.content,
          audioDuration: message.audioDuration,
          isForwarded: true,
        },
        isMedia
          ? (pct) => {
            for (const receiver of receivers) {
              const m = optMsgs.get(receiver.username.toLowerCase());
              if (m) upsertThreadMessages(receiver.username, [{ ...m, progress: pct }]);
            }
          }
          : undefined
      );
      const created = res.messages || (res.message ? [res.message] : []);
      for (const msg of created) {
        upsertThreadMessages(msg.receiverUsername, [
          { ...msg, pending: false, progress: 100, failed: false },
        ]);
      }
    } catch (error) {
      for (const receiver of receivers) {
        const key = receiver.username.toLowerCase();
        const optId = optIds.get(key);
        const markedFailed = (threadsRef.current[key] || []).map((m) =>
          m.id === optId ? { ...m, pending: false, failed: true } : m
        );
        threadsRef.current[key] = markedFailed;
        if (activePartnerRef.current?.username.toLowerCase() === key) {
          messagesRef.current = markedFailed;
          setMessages(markedFailed);
        }
      }
      throw error;
    }
  };

  const handleStartCall = (type: "audio" | "video") => {
    if (!profile || !activePartner || activeCallRef.current) return;
    const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setActiveCall({
      callId,
      type,
      status: "ringing",
      direction: "outgoing",
      partner: activePartner,
    });
  };

  // Fallback incoming call check every 3s when active and not already in a call
  useEffect(() => {
    if (!profile?.username) return;
    const timer = setInterval(async () => {
      if (appStateRef.current !== "active" || activeCallRef.current) return;
      try {
        const res = await uslyApi.getIncomingCall(profile.username);
        const c = res?.incomingCall;
        if (c && c.callId && !activeCallRef.current) {
          setActiveCall({
            callId: c.callId,
            type: c.type === "audio" ? "audio" : "video",
            status: "ringing",
            direction: "incoming",
            partner: {
              username: c.callerUsername,
              name: c.callerName || c.callerUsername,
              avatar:
                c.callerAvatar ||
                `https://api.dicebear.com/7.x/big-ears/png?seed=${c.callerUsername}`,
              status: "online",
            },
            offer: c.offer,
            callerCandidates: c.callerCandidates || [],
          });
        }
      } catch {}
    }, 3000);
    return () => clearInterval(timer);
  }, [profile?.username]);

  const handleReactMessage = async (messageId: string, emoji: string) => {
    if (!profile) return;
    try {
      await uslyApi.reactToMessage(messageId, profile.username, emoji);
    } catch (error: any) {
      Alert.alert("Reaction not sent", error?.message || "Please try again.");
    }
  };

  const handleSendPing = async (ping: PingOption) => {
    try {
      await handleSendMessage("love_ping", ping.messageContent);
    } catch (error: any) {
      Alert.alert("Ping not sent", error?.message || "Please try again.");
    }
  };

  if (!ready) {
    return <View style={{ flex: 1, backgroundColor: USLY_COLORS.dark }} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: USLY_COLORS.dark }}>
      <StatusBar barStyle="light-content" />

      {!profile ? (
        <LoginScreen onLoginSuccess={handleLoginSuccess} />
      ) : activePartner ? (
        <ChatRoomScreen
          profile={profile}
          partner={activePartner}
          messages={messages}
          themeId={themeId}
          heartTrigger={heartTrigger}
          onBack={() => setActivePartner(null)}
          onOpenThemePicker={() => setThemePickerOpen(true)}
          onOpenPingPicker={() => setPingPickerOpen(true)}
          onStartCall={handleStartCall}
          onSendMessage={handleSendMessage}
          onReactMessage={handleReactMessage}
          forwardTargets={conversations}
          onForwardMessages={handleForwardMessages}
        />
      ) : (
        <ChatHubScreen
          profile={profile}
          streamConnected={streamConnected}
          conversations={conversations}
          requests={requests}
          searchResults={searchResults}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenChat={handleOpenChat}
          onAcceptRequest={async (req) => {
            await uslyApi.respondFriendRequest({
              action: "accept",
              requestId: req.id,
              senderUsername: req.senderUsername,
              receiverUsername: profile.username,
            });
            void refreshHubData();
          }}
          onDeclineRequest={async (req) => {
            await uslyApi.respondFriendRequest({
              action: "decline",
              requestId: req.id,
              senderUsername: req.senderUsername,
              receiverUsername: profile.username,
            });
            void refreshHubData();
          }}
          onSendRequest={async (target) => {
            await uslyApi.sendFriendRequest({
              senderUsername: profile.username,
              senderName: profile.name,
              senderAvatar: profile.avatar,
              receiverUsername: target.username,
            });
          }}
          onRefresh={refreshHubData}
          onOpenProfileEdit={() => setProfileEditOpen(true)}
          onLogout={handleLogout}
          onTabChange={setHubTab}
          onTestNotifications={async () => {
            try {
              const token = await mobileNotifications.initialize(profile.username, true);
              if (!token) {
                Alert.alert("Notifications off", "Please allow notification permission in Android Settings.");
                return;
              }
              const res = await uslyApi.testPushNotification(profile.username);
              if (res.ok) {
                Alert.alert(
                  "Push sent!",
                  "If you don't see it when the app is closed, disable Battery Optimization / enable Autostart for Usly in phone Settings."
                );
              } else {
                Alert.alert("Push failed", res.error || "Server could not send Expo push notification.");
              }
            } catch (err: any) {
              Alert.alert("Push test error", err?.message || "Could not test push notification.");
            }
          }}
        />
      )}

      <NotificationToast
        toast={toast}
        onDismiss={() => setToast(null)}
        onPress={(t) => {
          setToast(null);
          void handleOpenChat({
            username: t.senderUsername,
            name: t.senderName,
            avatar: t.senderAvatar,
            status: "online",
          });
        }}
      />

      <ThemePickerModal
        visible={themePickerOpen}
        currentThemeId={themeId}
        onSelect={handleSelectTheme}
        onClose={() => setThemePickerOpen(false)}
      />

      <PingPickerModal
        visible={pingPickerOpen}
        onSelect={handleSendPing}
        onClose={() => setPingPickerOpen(false)}
      />

      {profile && (
        <ProfileEditModal
          visible={profileEditOpen}
          profile={profile}
          onSave={handleSaveProfile}
          onClose={() => setProfileEditOpen(false)}
        />
      )}

      <Modal
        visible={activeCall !== null}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setActiveCall(null)}
      >
        {profile && activeCall && (
          <CallScreen
            profile={profile}
            session={activeCall}
            signalEvent={callSignalEvent}
            onClose={() => {
              setActiveCall(null);
              setCallSignalEvent(null);
            }}
          />
        )}
      </Modal>
    </View>
  );
}
