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
  CallHistoryItem,
  CallSignalData,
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
import CallModal from "./src/components/CallModal";
import IncomingCallModal from "./src/components/IncomingCallModal";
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

function mergeMessages(current: MessageItem[], incoming: MessageItem[]) {
  const merged = new Map<string, MessageItem>();
  for (const message of current) merged.set(message.id, message);
  for (const message of incoming) merged.set(message.id, message);
  return Array.from(merged.values())
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-MESSAGE_CACHE_LIMIT);
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [themeId, setThemeId] = useState<ChatThemeId>(DEFAULT_THEME_ID);
  const [streamConnected, setStreamConnected] = useState(false);

  const [conversations, setConversations] = useState<UserContact[]>([]);
  const [requests, setRequests] = useState<IncomingRequest[]>([]);
  const [callHistory, setCallHistory] = useState<CallHistoryItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<UserContact[]>([]);

  const [activePartner, setActivePartner] = useState<UserContact | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [heartTrigger, setHeartTrigger] = useState(0);

  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [pingPickerOpen, setPingPickerOpen] = useState(false);
  const [profileEditOpen, setProfileEditOpen] = useState(false);

  const [incomingCall, setIncomingCall] = useState<CallSignalData | null>(null);
  const [activeCall, setActiveCall] = useState<{
    isCaller: boolean;
    type: "audio" | "video";
    partner: { username: string; name: string; avatar: string };
    initialCall?: CallSignalData | null;
  } | null>(null);
  const [latestCallSignal, setLatestCallSignal] = useState<CallSignalData | null>(null);
  const [latestCallReaction, setLatestCallReaction] = useState<{
    callId: string;
    emoji: string;
    ts: number;
  } | null>(null);

  const appStateRef = useRef<string>(AppState.currentState || "active");
  const activePartnerRef = useRef<UserContact | null>(null);
  const handledNotificationIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<MessageItem[]>([]);
  activePartnerRef.current = activePartner;
  messagesRef.current = messages;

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

  const refreshHubData = useCallback(async () => {
    if (!profile?.username) return;
    const [convRes, reqRes, histRes] = await Promise.all([
      uslyApi.getConversations(profile.username).catch((error) => {
        console.warn("Could not refresh conversations:", error);
        return null;
      }),
      uslyApi.getRequests(profile.username).catch((error) => {
        console.warn("Could not refresh requests:", error);
        return null;
      }),
      uslyApi.getCallHistory(profile.username).catch((error) => {
        console.warn("Could not refresh call history:", error);
        return null;
      }),
    ]);
    if (convRes) setConversations(convRes.conversations || []);
    if (reqRes) setRequests(reqRes.incomingPending || []);
    if (histRes) setCallHistory(histRes.history || []);
  }, [profile?.username]);

  const updateCurrentThreadMessages = useCallback(
    (partnerUsername: string, incoming: MessageItem[]) => {
      if (
        !profile?.username ||
        activePartnerRef.current?.username.toLowerCase() !==
          partnerUsername.toLowerCase()
      ) {
        return;
      }

      const currentThread = messagesRef.current.filter(
        (message) =>
          (message.senderUsername.toLowerCase() === profile.username.toLowerCase() &&
            message.receiverUsername.toLowerCase() === partnerUsername.toLowerCase()) ||
          (message.senderUsername.toLowerCase() === partnerUsername.toLowerCase() &&
            message.receiverUsername.toLowerCase() === profile.username.toLowerCase())
      );
      const merged = mergeMessages(currentThread, incoming);
      messagesRef.current = merged;
      setMessages(merged);
      void AsyncStorage.setItem(
        getMessageCacheKey(profile.username, partnerUsername),
        JSON.stringify(merged)
      ).catch((error) => {
        console.warn("Could not cache chat messages:", error);
      });
    },
    [profile?.username]
  );

  const loadMessages = useCallback(
    async (partnerUsername: string) => {
      if (!profile?.username) return;

      let serverRefreshSucceeded = false;
      const cacheKey = getMessageCacheKey(profile.username, partnerUsername);
      void AsyncStorage.getItem(cacheKey)
        .then((cached) => {
          if (!cached || serverRefreshSucceeded) return;
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            updateCurrentThreadMessages(partnerUsername, parsed);
          }
        })
        .catch((error) => {
          console.warn("Could not restore cached chat messages:", error);
        });

      try {
        const res = await uslyApi.getMessages(profile.username, partnerUsername);
        serverRefreshSucceeded = true;
        updateCurrentThreadMessages(partnerUsername, res.messages || []);
      } catch (error) {
        console.warn("Could not refresh messages:", error);
      }
    },
    [profile?.username, updateCurrentThreadMessages]
  );

  useEffect(() => {
    if (!profile?.username) return;
    const subscription = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;
      if (nextState !== "active") return;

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
            "Allow notifications for Usly so you can receive messages and calls when the app is closed."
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
      const actionId = response.actionIdentifier;

      if (data.kind === "incoming_call" && data.callId) {
        mobileNotifications.stopIncomingCallAlert();
        if (actionId === "DECLINE_CALL") {
          uslyApi.sendCallSignal({ action: "decline", callId: data.callId }).catch(() => {});
          setIncomingCall(null);
          return;
        }
        // Default tap or ANSWER_CALL
        setIncomingCall(null);
        setActiveCall({
          isCaller: false,
          type: data.type || "video",
          partner: {
            username: data.callerUsername,
            name: data.callerName || data.callerUsername,
            avatar:
              data.callerAvatar ||
              `https://api.dicebear.com/7.x/big-ears/png?seed=${data.callerUsername}`,
          },
          initialCall: {
            callId: data.callId,
            callerName: data.callerName || data.callerUsername,
            callerUsername: data.callerUsername,
            callerAvatar: data.callerAvatar,
            receiverUsername: profile.username,
            type: data.type || "video",
            status: "ringing",
          },
        });
      } else if (data.kind === "message" && data.senderUsername) {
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

          if (msg.senderUsername.toLowerCase() !== profile.username.toLowerCase()) {
            const isBg = appStateRef.current !== "active";
            mobileNotifications.notifyMessage(
              msg.senderName,
              msg.senderUsername,
              msg.content,
              msg.type,
              isBg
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
          refreshHubData();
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
        } else if (evt.type === "call_signal" && evt.call) {
          const call = evt.call as CallSignalData;
          setLatestCallSignal(call);

          if (
            call.status === "ringing" &&
            call.receiverUsername?.toLowerCase() === profile.username.toLowerCase()
          ) {
            setIncomingCall(call);
            mobileNotifications.startIncomingCallAlert(
              call.callId,
              call.callerName,
              call.callerUsername,
              call.type
            );
          } else if (
            call.status === "ended" ||
            call.status === "declined" ||
            call.status === "missed"
          ) {
            setIncomingCall((curr) => (curr?.callId === call.callId ? null : curr));
            mobileNotifications.stopIncomingCallAlert();
            refreshHubData();
          }
        } else if (evt.type === "call_reaction") {
          setLatestCallReaction({
            callId: evt.callId,
            emoji: evt.emoji,
            ts: Date.now(),
          });
        }
      },
      setStreamConnected
    );

    return () => unsub();
  }, [profile?.username, refreshHubData, updateCurrentThreadMessages]);

  // Poll persisted call state because serverless SSE connections can be interrupted.
  useEffect(() => {
    if (!profile?.username || incomingCall || activeCall) return;
    let cancelled = false;
    let requestInFlight = false;

    const checkForIncomingCall = async () => {
      if (cancelled || requestInFlight || appStateRef.current !== "active") return;
      requestInFlight = true;
      try {
        const { activeCall: call } = await uslyApi.getCallState({
          username: profile.username,
        });
        if (
          !cancelled &&
          call?.status === "ringing" &&
          call.receiverUsername.toLowerCase() === profile.username.toLowerCase()
        ) {
          setLatestCallSignal(call);
          setIncomingCall(call);
          void mobileNotifications.startIncomingCallAlert(
            call.callId,
            call.callerName,
            call.callerUsername,
            call.type
          );
        }
      } catch (error) {
        console.warn("Could not check for incoming calls:", error);
      } finally {
        requestInFlight = false;
      }
    };

    void checkForIncomingCall();
    const timer = setInterval(checkForIncomingCall, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [profile?.username, incomingCall, activeCall]);

  // Reconcile database-backed state when SSE is unavailable or handled by another server instance.
  useEffect(() => {
    if (!profile?.username) return;
    const timer = setInterval(() => {
      if (appStateRef.current !== "active") return;
      void refreshHubData();
      if (activePartnerRef.current) {
        void loadMessages(activePartnerRef.current.username);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [profile?.username, refreshHubData, loadMessages]);

  // Search users live
  useEffect(() => {
    if (!profile?.username) return;
    const t = setTimeout(async () => {
      const res = await uslyApi
        .searchUsers(searchQuery, profile.username)
        .catch(() => ({ users: [] }));
      setSearchResults(res.users || []);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, profile?.username]);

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
    activePartnerRef.current = contact;
    setActivePartner(contact);
    messagesRef.current = [];
    setMessages([]);
    await loadMessages(contact.username);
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

  const handleStartCall = (contact: UserContact, type: "audio" | "video") => {
    setActiveCall({
      isCaller: true,
      type,
      partner: {
        username: contact.username,
        name: contact.name,
        avatar: contact.avatar,
      },
    });
  };

  const handleAcceptIncomingCall = (call: CallSignalData) => {
    mobileNotifications.stopIncomingCallAlert();
    setIncomingCall(null);
    setActiveCall({
      isCaller: false,
      type: call.type,
      partner: {
        username: call.callerUsername,
        name: call.callerName,
        avatar:
          call.callerAvatar ||
          `https://api.dicebear.com/7.x/big-ears/png?seed=${call.callerUsername}`,
      },
      initialCall: call,
    });
  };

  const handleDeclineIncomingCall = (call: CallSignalData) => {
    mobileNotifications.stopIncomingCallAlert();
    setIncomingCall(null);
    uslyApi.sendCallSignal({ action: "decline", callId: call.callId }).catch(() => {});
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
          onStartCall={(type) => handleStartCall(activePartner, type)}
          onSendMessage={handleSendMessage}
          onReactMessage={handleReactMessage}
        />
      ) : (
        <ChatHubScreen
          profile={profile}
          streamConnected={streamConnected}
          conversations={conversations}
          requests={requests}
          callHistory={callHistory}
          searchResults={searchResults}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenChat={handleOpenChat}
          onStartCall={handleStartCall}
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

      <IncomingCallModal
        incomingCall={incomingCall}
        onAccept={handleAcceptIncomingCall}
        onDecline={handleDeclineIncomingCall}
      />

      {profile && activeCall && (
        <CallModal
          visible={!!activeCall}
          isCaller={activeCall.isCaller}
          callType={activeCall.type}
          currentUser={profile}
          partner={activeCall.partner}
          initialCall={activeCall.initialCall}
          latestSignal={latestCallSignal}
          latestReaction={latestCallReaction}
          onClose={() => {
            setActiveCall(null);
            refreshHubData();
          }}
        />
      )}
    </View>
  );
}
