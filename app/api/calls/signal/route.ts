import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase, getDatabaseUnavailableMessage } from "@/lib/db";
import { CallSession } from "@/lib/models/CallSession";
import { signalingEmitter } from "@/lib/signalingStore";
import { sendMobilePush } from "@/lib/pushNotifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const callId = searchParams.get("callId")?.trim();
  const username = searchParams.get("username")?.toLowerCase().trim();

  const dbRes = await connectToDatabase();
  if (!dbRes.isConnected) {
    return NextResponse.json(
      { error: getDatabaseUnavailableMessage(dbRes.error) },
      { status: 503 }
    );
  }

  if (callId) {
    const call = await CallSession.findOne({ callId }).lean();
    if (!call) {
      return NextResponse.json({ error: "Call not found" }, { status: 404 });
    }
    return NextResponse.json({ call });
  }

  if (username) {
    const cutoff = new Date(Date.now() - 60_000);
    const incoming = await CallSession.findOne({
      receiverUsername: username,
      status: "ringing",
      createdAt: { $gte: cutoff },
    })
      .sort({ createdAt: -1 })
      .lean();
    return NextResponse.json({ incomingCall: incoming || null });
  }

  return NextResponse.json({ error: "callId or username required" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;

    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json(
        { error: getDatabaseUnavailableMessage(dbRes.error) },
        { status: 503 }
      );
    }

    if (action === "initiate") {
      const {
        callId,
        callerUsername,
        callerName,
        callerAvatar,
        receiverUsername,
        receiverName,
        receiverAvatar,
        type,
        offer,
        candidates,
      } = body;

      if (!callId || !callerUsername || !receiverUsername || !offer) {
        return NextResponse.json(
          { error: "callId, callerUsername, receiverUsername, and offer are required" },
          { status: 400 }
        );
      }

      const cUname = String(callerUsername).toLowerCase().trim();
      const rUname = String(receiverUsername).toLowerCase().trim();
      const callType = type === "audio" ? "audio" : "video";

      const created = await CallSession.create({
        callId,
        callerId: cUname,
        callerUsername: cUname,
        callerName: callerName || cUname,
        callerAvatar: callerAvatar || "",
        receiverId: rUname,
        receiverUsername: rUname,
        receiverName: receiverName || rUname,
        receiverAvatar: receiverAvatar || "",
        type: callType,
        status: "ringing",
        offer,
        callerCandidates: Array.isArray(candidates) ? candidates : [],
        receiverCandidates: [],
        startedAt: new Date(),
      });

      const payload = {
        type: "call_incoming",
        call: {
          callId: created.callId,
          type: created.type,
          status: created.status,
          callerUsername: created.callerUsername,
          callerName: created.callerName,
          callerAvatar: created.callerAvatar,
          receiverUsername: created.receiverUsername,
          offer: created.offer,
          callerCandidates: created.callerCandidates,
        },
      };

      signalingEmitter.emit("call_incoming:" + rUname, payload);

      // Fast non-blocking push notification for incoming call
      await Promise.race([
        sendMobilePush({
          toUsername: rUname,
          title: callType === "video" ? `📹 ${callerName || cUname}` : `📞 ${callerName || cUname}`,
          subtitle: callType === "video" ? "Incoming Video Call" : "Incoming Audio Call",
          body: "Tap to answer",
          channelId: "calls",
          priority: "high",
          ttl: 60,
          data: {
            kind: "incoming_call",
            callId: created.callId,
            callType,
            senderUsername: cUname,
            senderName: callerName || cUname,
          },
        }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 200)),
      ]);

      return NextResponse.json({ success: true, call: created });
    }

    if (action === "answer") {
      const { callId, answer, candidates } = body;
      if (!callId || !answer) {
        return NextResponse.json({ error: "callId and answer required" }, { status: 400 });
      }

      const update: any = {
        $set: {
          status: "accepted",
          answer,
          startedAt: new Date(),
        },
      };
      if (Array.isArray(candidates) && candidates.length > 0) {
        update.$push = { receiverCandidates: { $each: candidates } };
      }

      const updated = await CallSession.findOneAndUpdate({ callId }, update, { new: true }).lean();
      if (!updated) {
        return NextResponse.json({ error: "Call not found" }, { status: 404 });
      }

      signalingEmitter.emit("call_answered:" + updated.callerUsername.toLowerCase(), {
        type: "call_answered",
        callId,
        answer,
        receiverCandidates: updated.receiverCandidates || [],
      });

      return NextResponse.json({ success: true, call: updated });
    }

    if (action === "ice") {
      const { callId, role, candidate, candidates } = body;
      if (!callId || !role) {
        return NextResponse.json({ error: "callId and role required" }, { status: 400 });
      }
      const list = Array.isArray(candidates)
        ? candidates
        : candidate
        ? [candidate]
        : [];
      if (list.length === 0) {
        return NextResponse.json({ success: true });
      }

      const field = role === "caller" ? "callerCandidates" : "receiverCandidates";
      const updated = await CallSession.findOneAndUpdate(
        { callId },
        { $push: { [field]: { $each: list } } },
        { new: true }
      ).lean();

      if (updated) {
        const target =
          role === "caller"
            ? updated.receiverUsername.toLowerCase()
            : updated.callerUsername.toLowerCase();
        signalingEmitter.emit("call_ice:" + target, {
          type: "call_ice",
          callId,
          role,
          candidates: list,
        });
      }

      return NextResponse.json({ success: true });
    }

    if (action === "decline" || action === "end" || action === "missed") {
      const { callId, durationSeconds } = body;
      if (!callId) {
        return NextResponse.json({ error: "callId required" }, { status: 400 });
      }

      const updated = await CallSession.findOneAndUpdate(
        { callId },
        {
          $set: {
            status: action === "decline" ? "declined" : action === "missed" ? "missed" : "ended",
            endedAt: new Date(),
            ...(typeof durationSeconds === "number" ? { durationSeconds } : {}),
          },
        },
        { new: true }
      ).lean();

      if (updated) {
        const evt = { type: "call_ended", callId, status: updated.status };
        signalingEmitter.emit("call_ended:" + updated.callerUsername.toLowerCase(), evt);
        signalingEmitter.emit("call_ended:" + updated.receiverUsername.toLowerCase(), evt);
      }

      return NextResponse.json({ success: true, call: updated });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Signal error" }, { status: 500 });
  }
}
