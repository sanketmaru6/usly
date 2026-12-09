import { NextRequest, NextResponse } from "next/server";
import { savePushToken } from "@/lib/pushNotifications";

export const dynamic = "force-dynamic";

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
