import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function callsRemoved() {
  return NextResponse.json({ error: "Calling is no longer available." }, { status: 410 });
}

export async function GET() {
  return callsRemoved();
}

export async function POST() {
  return callsRemoved();
}
