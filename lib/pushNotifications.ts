import { connectToDatabase } from "@/lib/db";
import { User } from "@/lib/models/User";

// In-memory fallback map so push tokens work even without MongoDB
declare global {
  var mobilePushTokens: Map<string, string>;
}

if (!global.mobilePushTokens) {
  global.mobilePushTokens = new Map();
}

export async function savePushToken(username: string, pushToken: string) {
  const uname = username.toLowerCase().trim();
  if (!uname || !pushToken) return;

  global.mobilePushTokens.set(uname, pushToken);

  try {
    const dbRes = await connectToDatabase();
    if (dbRes.isConnected) {
      await User.findOneAndUpdate(
        { username: new RegExp(`^${uname}$`, "i") },
        { $set: { pushToken } }
      );
    }
  } catch (err) {
    console.warn("Failed to persist pushToken to DB:", err);
  }
}

export async function getPushToken(username: string): Promise<string | null> {
  const uname = username.toLowerCase().trim();
  if (!uname) return null;

  const cached = global.mobilePushTokens.get(uname);
  if (cached) return cached;

  try {
    const dbRes = await connectToDatabase();
    if (dbRes.isConnected) {
      const user = await User.findOne({ username: new RegExp(`^${uname}$`, "i") })
        .select("pushToken")
        .lean();
      if (user?.pushToken) {
        global.mobilePushTokens.set(uname, user.pushToken);
        return user.pushToken;
      }
    }
  } catch {}

  return null;
}

export interface ExpoPushPayload {
  toUsername: string;
  title: string;
  body: string;
  channelId: "calls" | "messages";
  priority?: "default" | "normal" | "high";
  categoryId?: string;
  data?: Record<string, any>;
}

export async function sendMobilePush(payload: ExpoPushPayload) {
  try {
    const token = await getPushToken(payload.toUsername);
    if (!token || !token.startsWith("ExponentPushToken")) return;

    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: token,
        title: payload.title,
        body: payload.body,
        sound: "default",
        priority: payload.priority || "high",
        channelId: payload.channelId,
        categoryId: payload.categoryId,
        data: payload.data || {},
      }),
    });
  } catch (err) {
    console.warn("Expo push send error:", err);
  }
}
