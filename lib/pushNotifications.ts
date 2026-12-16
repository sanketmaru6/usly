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
  if (!uname || !pushToken) {
    throw new Error("Username and push token are required.");
  }

  try {
    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      throw new Error(dbRes.error || "Database is unavailable; push token was not saved.");
    }

    await User.findOneAndUpdate(
      { username: new RegExp(`^${uname}$`, "i") },
      {
        $set: { pushToken },
        $setOnInsert: { username: uname, name: uname },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
    global.mobilePushTokens.set(uname, pushToken);
  } catch (err) {
    console.error("Failed to persist push token:", err);
    throw err;
  }
}

export async function getPushToken(username: string): Promise<string | null> {
  const uname = username.toLowerCase().trim();
  if (!uname) return null;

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
      return null;
    } else {
      console.warn("Could not retrieve push token because the database is unavailable.");
    }
  } catch (error) {
    console.warn("Failed to retrieve push token:", error);
  }

  return global.mobilePushTokens.get(uname) || null;
}

export async function clearPushToken(username: string) {
  const uname = username.toLowerCase().trim();
  if (!uname) return;
  global.mobilePushTokens.delete(uname);
  try {
    const dbRes = await connectToDatabase();
    if (dbRes.isConnected) {
      await User.updateOne(
        { username: new RegExp(`^${uname}$`, "i") },
        { $set: { pushToken: "" } }
      );
    }
  } catch (error) {
    console.warn("Failed to clear stale push token:", error);
  }
}

export interface ExpoPushPayload {
  toUsername: string;
  title: string;
  subtitle?: string;
  body: string;
  channelId: "calls" | "usly_messages_v2" | "usly_love_pings_v2";
  priority?: "default" | "normal" | "high";
  ttl?: number;
  categoryId?: string;
  badge?: number;
  data?: Record<string, any>;
}

function sanitizePushData(data?: Record<string, any>): Record<string, any> {
  if (!data) return {};
  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    // FCM/Expo push data has a strict 4KB limit; never send base64 data URIs in push payloads.
    if (
      key === "senderAvatar" &&
      typeof value === "string" &&
      (value.startsWith("data:") || value.length > 500)
    ) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

export async function sendMobilePush(
  payload: ExpoPushPayload
): Promise<{ ok: boolean; error?: string; ticket?: any }> {
  try {
    const token = await getPushToken(payload.toUsername);
    if (
      !token ||
      (!token.startsWith("ExponentPushToken[") &&
        !token.startsWith("ExpoPushToken["))
    ) {
      const msg = `No valid Expo push token registered for ${payload.toUsername}.`;
      console.warn(msg);
      return { ok: false, error: msg };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Accept-encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: token,
          title: payload.title,
          ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
          body: payload.body,
          sound: "default",
          priority: payload.priority || "high",
          ttl: payload.ttl ?? (payload.channelId === "calls" ? 60 : 86400),
          channelId: payload.channelId,
          categoryId: payload.categoryId,
          badge: payload.badge ?? 1,
          mutableContent: true,
          data: sanitizePushData(payload.data),
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const result = await response.json().catch(() => ({}));
    const tickets = Array.isArray(result?.data) ? result.data : [result?.data];
    const rejectedTicket = tickets.find((ticket: any) => ticket?.status === "error");
    if (!response.ok || rejectedTicket) {
      const errMsg = rejectedTicket?.message || `HTTP ${response.status}`;
      console.warn("Expo push notification was rejected:", errMsg);
      if (rejectedTicket?.details?.error === "DeviceNotRegistered") {
        await clearPushToken(payload.toUsername);
      }
      return { ok: false, error: errMsg, ticket: rejectedTicket || result };
    }
    return { ok: true, ticket: tickets[0] || result };
  } catch (err: any) {
    console.warn("Expo push send error:", err);
    return { ok: false, error: err?.message || "Expo push send error" };
  }
}
