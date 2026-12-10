import { Platform, Vibration } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import { uslyApi } from "./api";
import { getPingOptionFromContent } from "../constants/lovePings";

let InCallManagerPkg: any = null;
if (Constants.appOwnership !== "expo") {
  try {
    InCallManagerPkg =
      require("react-native-incall-manager")?.default ??
      require("react-native-incall-manager");
  } catch {}
}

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
  private activeCallNotificationId: string | null = null;
  private ringtoneActive = false;

  async initialize(username?: string, requestPermission = true): Promise<string | null> {
    if (!this.initialized) {
      if (Platform.OS === "android") {
        // High-priority channel for incoming calls (lockscreen + vibration + sound)
        await Notifications.setNotificationChannelAsync("calls", {
          name: "Incoming Calls",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 500, 250, 500, 250, 500],
          lightColor: "#FF4B72",
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          bypassDnd: true,
          sound: "default",
        });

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

      // Interactive Answer / Decline buttons on incoming call notifications
      await Notifications.setNotificationCategoryAsync("incoming_call", [
        {
          identifier: "ANSWER_CALL",
          buttonTitle: "Answer",
          options: { opensAppToForeground: true },
        },
        {
          identifier: "DECLINE_CALL",
          buttonTitle: "Decline",
          options: { isDestructive: true, opensAppToForeground: false },
        },
      ]);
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
      throw error;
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

  async startIncomingCallAlert(
    callId: string,
    callerName: string,
    callerUsername: string,
    callType: "audio" | "video"
  ) {
    if (this.ringtoneActive) return;
    this.ringtoneActive = true;

    try {
      if (InCallManagerPkg?.startRingtone) {
        InCallManagerPkg.startRingtone("_DEFAULT_", [500, 1000], "default", 30);
      } else {
        Vibration.vibrate([0, 500, 300, 500], true);
      }
    } catch {
      Vibration.vibrate([0, 500, 300, 500], true);
    }

    try {
      this.activeCallNotificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: callType === "audio" ? "📞 Incoming Voice Call" : "📹 Incoming HD Video Call",
          body: `${callerName} (@${callerUsername}) is calling you on Usly`,
          sound: "default",
          categoryIdentifier: "incoming_call",
          sticky: true,
          data: {
            kind: "incoming_call",
            callId,
            callerUsername,
            callerName,
            type: callType,
          },
          ...(Platform.OS === "android" ? { channelId: "calls" } : {}),
        },
        trigger: null,
      });
    } catch (error) {
      console.warn("Could not display incoming-call notification:", error);
    }
  }

  async stopIncomingCallAlert() {
    this.ringtoneActive = false;
    try {
      InCallManagerPkg?.stopRingtone?.();
    } catch {}
    try {
      Vibration.cancel();
    } catch {}

    if (this.activeCallNotificationId) {
      await Notifications.dismissNotificationAsync(this.activeCallNotificationId).catch(() => {});
      this.activeCallNotificationId = null;
    }
  }

  async triggerLoveHaptic() {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }
}

export const mobileNotifications = new MobileNotificationService();
