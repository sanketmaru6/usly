import { NextRequest, NextResponse } from "next/server";
import { getPushToken, savePushToken, sendMobilePush } from "@/lib/pushNotifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username")?.toLowerCase().trim();
  if (!username) {
    return NextResponse.json({ error: "username is required" }, { status: 400 });
  }
  const token = await getPushToken(username);
  return NextResponse.json({
    registered: Boolean(token),
    tokenPreview: token ? `${token.slice(0, 22)}...${token.slice(-6)}` : null,
  });
}

export async function POST(req: NextRequest) {
  try {
    const { username, pushToken } = await req.json();
    if (!username || !pushToken) {
      return NextResponse.json({ error: "username and pushToken are required" }, { status: 400 });
    }

    await savePushToken(username, pushToken);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to save push token" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { username } = await req.json();
    if (!username) {
      return NextResponse.json({ error: "username is required" }, { status: 400 });
    }
    const result = await sendMobilePush({
      toUsername: username,
      title: "💖 Usly Test Notification",
      subtitle: "Push check",
      body: "Closed-app notifications are working!",
      channelId: "usly_messages_v2",
      categoryId: "message",
      priority: "high",
      data: { kind: "test" },
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "Failed to send test push" }, { status: 500 });
  }
}
