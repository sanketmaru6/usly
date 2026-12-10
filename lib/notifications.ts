// Comprehensive Notification Manager (System Web Notifications, Haptic Vibration, Audio, In-App Banner)
import { soundFX } from "./webrtc";
import { getPingOptionFromContent } from "./lovePings";

export interface ToastNotification {
  id: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  content: string;
  type: "text" | "voice" | "image" | "love_ping" | "sticker";
  timestamp: number;
}

class NotificationService {
  private hasRequestedPermission = false;
  private originalTitle = typeof document !== "undefined" ? document.title : "Usly";
  private titleBlinkInterval: ReturnType<typeof setInterval> | null = null;
  private titleResetTimeout: ReturnType<typeof setTimeout> | null = null;

  // Request browser notification permissions
  async requestPermission(): Promise<boolean> {
    if (typeof window === "undefined" || !("Notification" in window)) return false;

    if (Notification.permission === "granted") return true;

    if (Notification.permission !== "denied" && !this.hasRequestedPermission) {
      this.hasRequestedPermission = true;
      try {
        const res = await Notification.requestPermission();
        return res === "granted";
      } catch {
        return false;
      }
    }
    return false;
  }

  // Show Message Notification
  notifyMessage(
    senderName: string,
    senderUsername: string,
    senderAvatar: string,
    content: string,
    type: "text" | "voice" | "image" | "love_ping" | "sticker" = "text",
    onClick?: () => void
  ) {
    // 1. Play chosen audio chime (or silent if muted)
    soundFX.playChatSound();

    // 2. Mobile Haptic Vibration (WhatsApp-like single buzz)
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      try {
        navigator.vibrate([80, 40, 80]);
      } catch {}
    }

    // 3. Tab title flash (only when page hidden)
    if (typeof document !== "undefined" && document.hidden) {
      this.flashTitle(`💬 ${senderName}: ${content.slice(0, 30)}`);
    }

    // 4. System Browser Notification (works in background / minimized tabs)
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      try {
        let displayBody = content;
        if (type === "love_ping") {
          const ping = getPingOptionFromContent(content);
          displayBody = `${ping.icon} Sent you a ${ping.title} Ping!`;
        }
        else if (type === "image") displayBody = "📷 Sent you a photo";
        else if (type === "voice") displayBody = "🎤 Sent you a voice message";
        else if (type === "sticker") displayBody = `✨ Sent a sticker: ${content}`;

        const notif = new Notification(`💬 ${senderName}`, {
          body: displayBody,
          icon: senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${senderUsername}`,
          badge: "/favicon.ico",
          tag: `msg_${senderUsername}`, // Groups messages from same person
          renotify: true,
          silent: false,
        } as any);

        notif.onclick = () => {
          window.focus();
          if (onClick) onClick();
          notif.close();
        };

        setTimeout(() => notif.close(), 5000);
      } catch (e) {
        console.warn("Browser notification display error:", e);
      }
    }
  }

  private flashTitle(message: string) {
    if (typeof document === "undefined") return;
    this.resetTitle();

    let toggle = false;
    this.titleBlinkInterval = setInterval(() => {
      document.title = toggle ? message : this.originalTitle;
      toggle = !toggle;
    }, 900);
    this.titleResetTimeout = setTimeout(() => this.resetTitle(), 5000);
  }

  private resetTitle() {
    if (this.titleBlinkInterval) {
      clearInterval(this.titleBlinkInterval);
      this.titleBlinkInterval = null;
    }
    if (this.titleResetTimeout) {
      clearTimeout(this.titleResetTimeout);
      this.titleResetTimeout = null;
    }
    if (typeof document !== "undefined") {
      document.title = this.originalTitle;
    }
  }
}

export const notificationService = new NotificationService();
