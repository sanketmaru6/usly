import { createHmac } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { ICE_SERVERS } from "@/lib/webrtc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const fallbackServers = ICE_SERVERS.iceServers || [];
  const customServers: any[] = [];

  // Option A: Static TURN credentials (TURN_URL or TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL)
  const staticUrls = (process.env.TURN_URLS || process.env.TURN_URL)
    ?.split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  if (staticUrls?.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    customServers.push({
      urls: staticUrls,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }

  // Option B: Time-limited HMAC TURN credentials (TURN_URLS + TURN_SHARED_SECRET)
  const sharedSecret = process.env.TURN_SHARED_SECRET;
  const username = req.nextUrl.searchParams.get("username")?.trim();
  if (staticUrls?.length && sharedSecret && username) {
    const expiresAt = Math.floor(Date.now() / 1000) + 10 * 60;
    const turnUsername = `${expiresAt}:${username.slice(0, 64)}`;
    const credential = createHmac("sha1", sharedSecret)
      .update(turnUsername)
      .digest("base64");
    customServers.push({ urls: staticUrls, username: turnUsername, credential });
  }

  return NextResponse.json(
    {
      iceServers: [...customServers, ...fallbackServers],
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
