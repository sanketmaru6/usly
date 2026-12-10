import { createHmac } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { ICE_SERVERS } from "@/lib/webrtc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const fallbackServers = ICE_SERVERS.iceServers || [];
  const urls = process.env.TURN_URLS
    ?.split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  const sharedSecret = process.env.TURN_SHARED_SECRET;
  const username = req.nextUrl.searchParams.get("username")?.trim();

  if (!urls?.length || !sharedSecret || !username) {
    return NextResponse.json(
      { iceServers: fallbackServers },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const expiresAt = Math.floor(Date.now() / 1000) + 10 * 60;
  const turnUsername = `${expiresAt}:${username.slice(0, 64)}`;
  const credential = createHmac("sha1", sharedSecret)
    .update(turnUsername)
    .digest("base64");

  return NextResponse.json(
    {
      iceServers: [
        ...fallbackServers,
        { urls, username: turnUsername, credential },
      ],
      expiresAt,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
