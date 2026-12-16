import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import { uslyApi } from "./api";
import { getPingOptionFromContent } from "../constants/lovePings";

let activeChatPartnerUsername: string | null = null;
export const MESSAGE_NOTIFICATION_CHANNEL = "usly_messages_v2";
export const LOVE_PING_NOTIFICATION_CHANNEL = "usly_love_pings_v2";

// Show notifications when app is in foreground unless user is already in that exact chat
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data: any = notification.request.content.data || {};
    const senderUsername =
      typeof data.senderUsername === "string" ? data.senderUsername.toLowerCase() : null;
    const isViewingSameChat =
      Boolean(activeChatPartnerUsername) &&
      Boolean(senderUsername) &&
      activeChatPartnerUsername === senderUsername;

    return {
      shouldShowAlert: !isViewingSameChat,
      shouldPlaySound: !isViewingSameChat,
      shouldSetBadge: !isViewingSameChat,
      shouldShowBanner: !isViewingSameChat,
      shouldShowList: !isViewingSameChat,
    };
  },
});

class MobileNotificationService {
  private initialized = false;
  private tokenListenerSub: Notifications.EventSubscription | null = null;
  private currentUsername: string | null = null;

  setActiveChatPartner(username: string | null) {
    activeChatPartnerUsername = username ? username.toLowerCase().trim() : null;
  }

  setCurrentUser(username: string | null) {
    this.currentUsername = username ? username.toLowerCase().trim() : null;
  }

  async clearBadge() {
    await Notifications.setBadgeCountAsync(0).catch(() => {});
  }

  async initialize(username?: string, requestPermission = true): Promise<string | null> {
    if (username) {
      this.setCurrentUser(username);
    }

    if (!this.initialized) {
      if (Platform.OS === "android") {
        // MAX importance ensures heads-up banners & lockscreen notifications even when app is closed
        await Notifications.setNotificationChannelAsync(MESSAGE_NOTIFICATION_CHANNEL, {
          name: "Messages & Requests",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 100, 60, 100],
          enableVibrate: true,
          showBadge: true,
          lightColor: "#FF4B72",
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          sound: "default",
        });

        await Notifications.setNotificationChannelAsync(LOVE_PING_NOTIFICATION_CHANNEL, {
          name: "Love Pings",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 140, 80, 200, 80, 140],
          enableVibrate: true,
          showBadge: true,
          lightColor: "#FF2E63",
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          sound: "default",
        });

        await Notifications.setNotificationChannelAsync("calls", {
          name: "Voice & Video Calls",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 400, 250, 400, 250, 400],
          enableVibrate: true,
          showBadge: true,
          lightColor: "#FF4B72",
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          sound: "default",
        });
      }

      // Quick Reply action from notification shade
      await Notifications.setNotificationCategoryAsync("message", [
        {
          identifier: "reply",
          buttonTitle: "Reply",
          textInput: {
            submitButtonTitle: "Send",
            placeholder: "Type a reply...",
          },
          options: {
            opensAppToForeground: false,
          },
        },
      ]).catch(() => {});

      this.initialized = true;
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted" && requestPermission) {
      const { status } = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
      });
      finalStatus = status;
    }
    if (finalStatus !== "granted") {
      console.warn("Notification permission was not granted.");
      return null;
    }

    if (!Device.isDevice) return null;

    if (this.currentUsername && !this.tokenListenerSub) {
      this.tokenListenerSub = Notifications.addPushTokenListener(() => {
        const currentUsername = this.currentUsername;
        if (currentUsername) {
          void this.initialize(currentUsername, false).catch((error) => {
            console.warn("Could not refresh notification token:", error);
          });
        }
      });
    }

    try {
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId;
      const tokenRes = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined
      );
      const token = tokenRes.data;
      if (token && this.currentUsername) {
        await uslyApi.savePushToken(this.currentUsername, token);
      }
      return token;
    } catch (error) {
      console.warn("Push token registration failed:", error);
      const message = error instanceof Error ? error.message : String(error);
      if (/Firebase Messaging|Default FirebaseApp|googleServicesFile/i.test(message)) {
        throw new Error(
          "Push notifications need Firebase Android setup for com.usly.app. Add the Firebase google-services.json file and rebuild the APK. Messages will still sync when you open the app."
        );
      }
      throw new Error(
        "Could not register push notifications. Check your internet connection and notification permission, then try again."
      );
    }
  }

  async notifyMessage(
    senderName: string,
    senderUsername: string,
    content: string,
    type: "text" | "voice" | "image" | "love_ping" | "sticker" | "question" = "text",
    isAppBackgrounded: boolean = false,
    messageId?: string
  ) {
    // Tactile haptic feedback (heartbeat double-tap for love pings)
    if (type === "love_ping") {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setTimeout(() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
      }, 140);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

    if (!isAppBackgrounded) return;

    let displayBody = content;
    if (type === "love_ping") {
      const ping = getPingOptionFromContent(content);
      displayBody = `${ping.icon} Sent you a ${ping.title} Ping!`;
    } else if (type === "image") {
      displayBody = "📷 Sent you a photo";
    } else if (type === "voice") {
      displayBody = "🎤 Sent you a voice message";
    } else if (type === "sticker") {
      displayBody = `✨ Sent a sticker: ${content}`;
    } else if (type === "question") {
      displayBody = `❓ ${content}`;
    }

    await Notifications.scheduleNotificationAsync({
      ...(messageId ? { identifier: `msg_${messageId}` } : {}),
      content: {
        title: type === "love_ping" ? `💖 ${senderName}` : `💬 ${senderName}`,
        subtitle: type === "love_ping" ? "Love Ping" : `@${senderUsername}`,
        body: displayBody,
        sound: "default",
        categoryIdentifier: "message",
        data: { kind: "message", senderUsername, senderName, messageId },
        ...(Platform.OS === "android"
          ? {
              channelId:
                type === "love_ping"
                  ? LOVE_PING_NOTIFICATION_CHANNEL
                  : MESSAGE_NOTIFICATION_CHANNEL,
            }
          : {}),
      },
      trigger: null,
    }).catch((error) => {
      console.warn("Could not display message notification:", error);
    });
  }

  async triggerLoveHaptic() {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }
}

export const mobileNotifications = new MobileNotificationService();
