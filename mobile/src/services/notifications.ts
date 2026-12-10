import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import { uslyApi } from "./api";
import { getPingOptionFromContent } from "../constants/lovePings";

// Show notifications even when app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

class MobileNotificationService {
  private initialized = false;

  async initialize(username?: string, requestPermission = true): Promise<string | null> {
    if (!this.initialized) {
      if (Platform.OS === "android") {
        // High-priority channel for chat messages & love pings
        await Notifications.setNotificationChannelAsync("messages", {
          name: "Messages & Love Pings",
          importance: Notifications.AndroidImportance.HIGH,
          vibrationPattern: [0, 90, 50, 90],
          lightColor: "#9333EA",
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          sound: "default",
        });
      }

      this.initialized = true;
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted" && requestPermission) {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== "granted") {
      console.warn("Notification permission was not granted.");
      return null;
    }

    if (!Device.isDevice) return null;

    try {
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId;
      const tokenRes = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined
      );
      const token = tokenRes.data;
      if (token && username) {
        await uslyApi.savePushToken(username, token);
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
    isAppBackgrounded: boolean = false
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
    }

    await Notifications.scheduleNotificationAsync({
      content: {
        title: `💬 ${senderName}`,
        body: displayBody,
        sound: "default",
        data: { kind: "message", senderUsername, senderName },
        ...(Platform.OS === "android" ? { channelId: "messages" } : {}),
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
