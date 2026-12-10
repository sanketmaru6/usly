import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, AppStateStatus, StatusBar, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { loadApiBaseUrl, USLY_COLORS } from "./src/constants/config";
import { DEFAULT_THEME_ID } from "./src/constants/themes";
import { PingOption } from "./src/constants/lovePings";
import { subscribeToUserStream, uslyApi } from "./src/services/api";
import { mobileNotifications } from "./src/services/notifications";
import {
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
import NotificationToast from "./src/components/NotificationToast";
import ThemePickerModal from "./src/components/ThemePickerModal";
import PingPickerModal from "./src/components/PingPickerModal";
import ProfileEditModal from "./src/components/ProfileEditModal";

const PROFILE_KEY = "usly_mobile_profile";
const THEME_KEY = "usly_mobile_theme";
const MESSAGE_CACHE_LIMIT = 100;

function getMessageCacheKey(username: string, partnerUsername: string) {
  return `usly_mobile_messages_${username.toLowerCase()}_${partnerUsername.toLowerCase()}`;
}

function getConversationsCacheKey(username: string) {
  return `usly_mobile_conversations_${username.toLowerCase()}`;
}

function mergeMessages(current: MessageItem[], incoming: MessageItem[]) {
  const merged = new Map<string, MessageItem>();
  for (const message of current) merged.set(message.id, message);
  for (const message of incoming) {
    // Replace matching optimistic placeholder when authoritative server message arrives
    if (!message.id.startsWith("opt_")) {
      for (const [key, val] of merged.entries()) {
        if (
          key.startsWith("opt_") &&
          val.content === message.content &&
          val.senderUsername.toLowerCase() === message.senderUsername.toLowerCase()
        ) {
          merged.delete(key);
        }
      }
    }
    merged.set(message.id, message);
  }
  return Array.from(merged.values())
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-MESSAGE_CACHE_LIMIT);
}

function formatPreviewForMessage(msg: MessageItem, myUsername: string): string {
  let preview = msg.content;
  if (msg.type === "love_ping") {
    preview = "💖 Sent a Love Ping!";
  } else if (msg.type === "image") {
    preview = "📷 Photo";
  } else if (msg.type === "voice") {
    preview = `🎤 Voice note (${msg.audioDuration || 3}s)`;
  } else if (msg.type === "sticker") {
    preview = `✨ ${msg.content}`;
  }
  return msg.senderUsername.toLowerCase() === myUsername.toLowerCase()
    ? `You: ${preview}`
    : preview;
}

function areMessagesEqual(a: MessageItem[], b: MessageItem[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const mA = a[i];
    const mB = b[i];
    if (
      mA.id !== mB.id ||
      mA.content !== mB.content ||
      mA.type !== mB.type ||
      (mA.reactions?.length || 0) !== (mB.reactions?.length || 0)
    ) {
      return false;
    }
  }
  return true;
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

  const appStateRef = useRef<string>(AppState.currentState || "active");
  const activePartnerRef = useRef<UserContact | null>(null);
  const handledNotificationIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<MessageItem[]>([]);
  const threadsRef = useRef<Record<string, MessageItem[]>>({});
  const syncedThreadsRef = useRef<Set<string>>(new Set());
  const conversationsRef = useRef<UserContact[]>([]);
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
        } catch {}
      }
      if (savedTheme === "sunset" || savedTheme === "cyber" || savedTheme === "rose") {
        setThemeId(savedTheme);
      }
      setReady(true);
    })();
  }, []);

  // Track foreground vs background
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      appStateRef.current = next;
    });
    return () => sub.remove();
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
      .catch(() => {});
  }, [profile?.username]);

  const refreshHubData = useCallback(async () => {
    if (!profile?.username) return;
    const [convRes, reqRes] = await Promise.all([
      uslyApi.getConversations(profile.username).catch((error) => {
        console.warn("Could not refresh conversations:", error);
        return null;
      }),
      uslyApi.getRequests(profile.username).catch((error) => {
        console.warn("Could not refresh requests:", error);
        return null;
      }),
    ]);
    if (convRes) {
      const nextConvs = convRes.conversations || [];
      setConversations((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(nextConvs)) return prev;
        void AsyncStorage.setItem(
          getConversationsCacheKey(profile.username),
          JSON.stringify(nextConvs)
        ).catch(() => {});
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

  const updateConversationPreview = useCallback(
    (msg: MessageItem, partnerUsername: string) => {
      if (!profile?.username) return;
      const key = partnerUsername.toLowerCase();
      const preview = formatPreviewForMessage(msg, profile.username);
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.username.toLowerCase() === key);
        if (idx === -1) return prev;
        const target = prev[idx];
        const updated: UserContact = {
          ...target,
          lastMessage: preview,
          lastMessageTime: msg.createdAt,
        };
        const rest = prev.filter((_, i) => i !== idx);
        return [updated, ...rest];
      });
    },
    [profile?.username]
  );

  const updateCurrentThreadMessages = useCallback(
    (partnerUsername: string, incoming: MessageItem[]) => {
      if (!profile?.username) return;
      const partnerKey = partnerUsername.toLowerCase();
      const currentThread = threadsRef.current[partnerKey] || [];
      const merged = mergeMessages(currentThread, incoming);

      if (!areMessagesEqual(currentThread, merged)) {
        threadsRef.current[partnerKey] = merged;
        void AsyncStorage.setItem(
          getMessageCacheKey(profile.username, partnerKey),
          JSON.stringify(merged)
        ).catch((error) => {
          console.warn("Could not cache chat messages:", error);
        });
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

  const loadMessages = useCallback(
    async (partnerUsername: string, incremental = false) => {
      if (!profile?.username) return;
      const partnerKey = partnerUsername.toLowerCase();
      const existingThread = threadsRef.current[partnerKey] || [];

      let serverRefreshSucceeded = false;
      if (existingThread.length === 0) {
        const cacheKey = getMessageCacheKey(profile.username, partnerKey);
        void AsyncStorage.getItem(cacheKey)
          .then((cached) => {
            if (!cached || serverRefreshSucceeded) return;
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed)) {
              updateCurrentThreadMessages(partnerKey, parsed);
            }
          })
          .catch((error) => {
            console.warn("Could not restore cached chat messages:", error);
          });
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
        serverRefreshSucceeded = true;
        syncedThreadsRef.current.add(partnerKey);
        if (res.messages && res.messages.length > 0) {
          const existingIds = new Set(existingThread.map((m) => m.id));
          const newPartnerMsgs = res.messages.filter(
            (m) =>
              !existingIds.has(m.id) &&
              m.senderUsername.toLowerCase() !== profile.username.toLowerCase()
          );
          updateCurrentThreadMessages(partnerKey, res.messages);
          const latest = res.messages[res.messages.length - 1];
          if (latest) updateConversationPreview(latest, partnerKey);
          if (incremental && newPartnerMsgs.length > 0 && activePartnerRef.current?.username.toLowerCase() === partnerKey) {
            const newest = newPartnerMsgs[newPartnerMsgs.length - 1];
            if (newest.type === "love_ping") {
              setHeartTrigger((t) => t + 1);
            }
            void mobileNotifications.triggerLoveHaptic();
          }
        }
      } catch (error) {
        console.warn("Could not refresh messages:", error);
      }
    },
    [profile?.username, updateCurrentThreadMessages]
  );

  // Preload cached threads and warm unsynced conversations in background (WhatsApp-style)
  useEffect(() => {
    if (!profile?.username || conversations.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const conv of conversations) {
        if (cancelled) break;
        const key = conv.username.toLowerCase();
        if (!threadsRef.current[key]) {
          try {
            const cached = await AsyncStorage.getItem(
              getMessageCacheKey(profile.username, key)
            );
            if (cached) {
              const parsed = JSON.parse(cached);
              if (Array.isArray(parsed)) {
                threadsRef.current[key] = parsed;
              }
            }
          } catch {}
        }
        if (!syncedThreadsRef.current.has(key)) {
          await loadMessages(conv.username);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.username, conversations.length, loadMessages]);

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
      if (partner) void loadMessages(partner.username);
    });

    return () => subscription.remove();
  }, [profile?.username, refreshHubData, loadMessages]);

  // Register push notifications + listen for notification taps / Answer & Decline actions
  useEffect(() => {
    if (!profile?.username) return;
    void mobileNotifications
      .initialize(profile.username)
      .then((token) => {
        if (!token) {
          Alert.alert(
            "Notifications are off",
            "Allow notifications for Usly so you can receive messages when the app is closed."
          );
        }
      })
      .catch((error) => {
        console.warn("Could not initialize notifications:", error);
        Alert.alert(
          "Notifications unavailable",
          error instanceof Error ? error.message : "Could not register push notifications."
        );
      });

    const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
      const notificationId = response.notification.request.identifier;
      if (handledNotificationIdsRef.current.has(notificationId)) return;
      handledNotificationIdsRef.current.add(notificationId);

      const data: any = response.notification.request.content.data || {};

      // Handle inline Quick Reply from notification shade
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
              updateCurrentThreadMessages(String(data.senderUsername), [res.message]);
            }
            void refreshHubData();
          })
          .catch((err) => {
            console.warn("Quick reply failed:", err);
          });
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
        activePartnerRef.current = contact;
        setActivePartner(contact);
        messagesRef.current = [];
        setMessages([]);

        if (typeof data.messagePreview === "string") {
          try {
            const preview = JSON.parse(data.messagePreview);
            if (
              preview?.id &&
              preview?.content !== undefined &&
              preview?.type &&
              preview?.createdAt
            ) {
              const message: MessageItem = {
                id: preview.id,
                senderUsername: contact.username,
                senderName: contact.name,
                senderAvatar: contact.avatar,
                receiverUsername: profile.username,
                type: preview.type,
                content: preview.content,
                audioDuration: preview.audioDuration,
                reactions: [],
                createdAt: preview.createdAt,
              };
              updateCurrentThreadMessages(contact.username, [message]);
            }
          } catch (error) {
            console.warn("Could not read the message notification preview:", error);
          }
        }

        void loadMessages(contact.username);
      } else if (data.kind === "new_request") {
        void refreshHubData();
      }
    };

    const sub = Notifications.addNotificationResponseReceivedListener(
      handleNotificationResponse
    );
    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      const data: any = notification.request.content.data || {};
      if (data.kind !== "message" || !data.senderUsername) return;

      void refreshHubData();
      if (
        activePartnerRef.current?.username.toLowerCase() ===
        String(data.senderUsername).toLowerCase()
      ) {
        void loadMessages(activePartnerRef.current.username);
      }
    });
    void Notifications.getLastNotificationResponseAsync()
      .then(async (response) => {
        if (response) handleNotificationResponse(response);
        await Notifications.clearLastNotificationResponseAsync();
      })
      .catch((error) => {
        console.warn("Could not restore notification response:", error);
      });

    return () => {
      sub.remove();
      receivedSub.remove();
    };
  }, [
    profile?.username,
    loadMessages,
    refreshHubData,
    updateCurrentThreadMessages,
  ]);

  // Initial load + SSE real-time stream
  useEffect(() => {
    if (!profile?.username) return;
    refreshHubData();

    const unsub = subscribeToUserStream(
      profile.username,
      (evt) => {
        if (evt.type === "new_message" && evt.message) {
          const msg = evt.message as MessageItem;
          const partnerUname =
            msg.senderUsername.toLowerCase() === profile.username.toLowerCase()
              ? msg.receiverUsername.toLowerCase()
              : msg.senderUsername.toLowerCase();

          updateCurrentThreadMessages(partnerUname, [msg]);
          updateConversationPreview(msg, partnerUname);

          if (msg.senderUsername.toLowerCase() !== profile.username.toLowerCase()) {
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

            if (
              !isBg &&
              activePartnerRef.current?.username.toLowerCase() !==
                msg.senderUsername.toLowerCase()
            ) {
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
            refreshHubData();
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
        } else if (evt.type === "new_request" || evt.type === "request_accepted") {
          refreshHubData();
        }
      },
      setStreamConnected
    );

    return () => unsub();
  }, [profile?.username, refreshHubData, updateCurrentThreadMessages]);

  // Silent incremental live sync for the open conversation (works across Vercel serverless instances)
  useEffect(() => {
    if (!profile?.username || !activePartner?.username) return;
    let cancelled = false;
    let requestInFlight = false;

    const syncOpenConversation = async () => {
      if (cancelled || requestInFlight || appStateRef.current !== "active") return;
      requestInFlight = true;
      try {
        await loadMessages(activePartner.username, true);
      } finally {
        requestInFlight = false;
      }
    };

    const timer = setInterval(syncOpenConversation, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [profile?.username, activePartner?.username, loadMessages]);

  // Silent hub reconciliation for new chats, previews, and requests
  useEffect(() => {
    if (!profile?.username) return;
    const timer = setInterval(() => {
      if (appStateRef.current !== "active") return;
      void refreshHubData();
    }, 5000);
    return () => clearInterval(timer);
  }, [profile?.username, refreshHubData]);

  // Search users only when the Search tab is active or a query is entered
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
    setProfile(null);
    setActivePartner(null);
  };

  const handleSaveProfile = async (updated: UserProfile) => {
    setProfile(updated);
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
    await uslyApi.upsertProfile(updated).catch(() => {});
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
    void mobileNotifications.clearBadge();
    if (!syncedThreadsRef.current.has(key) || cached.length === 0) {
      void loadMessages(contact.username);
    }
  };

  const handleSendMessage = async (
    type: MessageItem["type"],
    content: string,
    audioDuration?: number
  ) => {
    if (!profile || !activePartner) return;
    if (type === "love_ping") {
      setHeartTrigger((t) => t + 1);
      mobileNotifications.triggerLoveHaptic();
    }

    const optId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const optimisticMsg: MessageItem = {
      id: optId,
      senderUsername: profile.username.toLowerCase(),
      senderName: profile.name,
      senderAvatar: profile.avatar,
      receiverUsername: activePartner.username.toLowerCase(),
      type,
      content,
      audioDuration,
      reactions: [],
      createdAt: new Date().toISOString(),
    };
    updateCurrentThreadMessages(activePartner.username, [optimisticMsg]);
    updateConversationPreview(optimisticMsg, activePartner.username);

    try {
      const res = await uslyApi.sendMessage({
        senderUsername: profile.username,
        senderName: profile.name,
        senderAvatar: profile.avatar,
        receiverUsername: activePartner.username,
        type,
        content,
        audioDuration,
      });
      if (res.message) {
        updateCurrentThreadMessages(activePartner.username, [res.message]);
      }
    } catch (error) {
      const key = activePartner.username.toLowerCase();
      const withoutOpt = (threadsRef.current[key] || []).filter((m) => m.id !== optId);
      threadsRef.current[key] = withoutOpt;
      if (activePartnerRef.current?.username.toLowerCase() === key) {
        messagesRef.current = withoutOpt;
        setMessages(withoutOpt);
      }
      throw error;
    }
  };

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
          onSendMessage={handleSendMessage}
          onReactMessage={handleReactMessage}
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
            refreshHubData();
          }}
          onDeclineRequest={async (req) => {
            await uslyApi.respondFriendRequest({
              action: "decline",
              requestId: req.id,
              senderUsername: req.senderUsername,
              receiverUsername: profile.username,
            });
            refreshHubData();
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
          handleOpenChat({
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

    </View>
  );
}
