import { NextResponse } from "next/server";
import { NextRequest } from "next/server";
import { signalingStore, signalingEmitter } from "@/lib/signalingStore";
import { connectToDatabase, getDatabaseUnavailableMessage } from "@/lib/db";
import { CallSession } from "@/lib/models/CallSession";
import { sendMobilePush } from "@/lib/pushNotifications";

export const dynamic = "force-dynamic";

// WebRTC Signaling API (Cross-Instance Serverless Support)
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;

    // 1. INITIATE A CALL
    if (action === "initiate") {
      const {
        callId: providedCallId,
        callerId,
        callerName,
        callerUsername,
        callerAvatar,
        receiverId,
        receiverUsername,
        type,
        offer,
      } = body;

      const callId =
        providedCallId ||
        "call_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);

      const callerU = (callerUsername || "").toLowerCase().trim();
      const receiverU = (receiverUsername || "").toLowerCase().trim();

      const newCallData = {
        callId,
        callerId: callerId || `usr_${callerU}`,
        callerName: callerName || callerU,
        callerUsername: callerU,
        callerAvatar: callerAvatar || "",
        receiverId: receiverId || `usr_${receiverU}`,
        receiverName: receiverU,
        receiverUsername: receiverU,
        type: (type as "audio" | "video") || "video",
        status: "ringing" as const,
        offer: offer || null,
        callerCandidates: [],
        receiverCandidates: [],
        durationSeconds: 0,
        updatedAt: Date.now(),
      };

      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      await CallSession.findOneAndUpdate(
        { callId },
        {
          $setOnInsert: {
            callId,
            callerId: callerId || `usr_${callerU}`,
            callerName: callerName || callerU,
            callerUsername: callerU,
            callerAvatar: callerAvatar || "",
            receiverId: receiverId || `usr_${receiverU}`,
            receiverName: receiverU,
            receiverUsername: receiverU,
            type: type || "video",
            status: "ringing",
            callerCandidates: [],
            receiverCandidates: [],
            startedAt: new Date(),
          },
          $set: {
            ...(offer ? { offer } : {}),
            updatedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );

      signalingStore.createCall(newCallData);
      await sendMobilePush({
        toUsername: receiverU,
        title: type === "audio" ? "📞 Incoming Voice Call" : "📹 Incoming HD Video Call",
        body: `${callerName || callerU} (@${callerU}) is calling you on Usly`,
        channelId: "calls",
        priority: "high",
        ttl: 60,
        categoryId: "incoming_call",
        data: {
          kind: "incoming_call",
          callId,
          callerUsername: callerU,
          callerName: callerName || callerU,
          callerAvatar: callerAvatar || "",
          type: (type as "audio" | "video") || "video",
        },
      });

      return NextResponse.json({ success: true, callId, call: newCallData });
    }

    // 2. SET OR UPDATE OFFER (Guaranteed MongoDB persistence + instant SSE broadcast)
    if (action === "set_offer") {
      const { callId, offer } = body;
      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        { $set: { offer, updatedAt: new Date() } },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });

      const updated = signalingStore.updateCall(callId, { offer });
      if (updated) {
        signalingEmitter.emit("call_update:" + callId, updated);
      }

      return NextResponse.json({ success: true });
    }

    // 3. ACCEPT A CALL (Receiver clicks Accept before WebRTC peer connection finishes setup)
    if (action === "accept") {
      const { callId } = body;
      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        { $set: { status: "accepted", updatedAt: new Date() } },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });
      const updated = signalingStore.updateCall(callId, { status: "accepted" });

      return NextResponse.json({ success: true, call: updated || saved });
    }

    // 3b. ANSWER A CALL (With SDP answer payload from WebRTC)
    if (action === "answer") {
      const { callId, answer } = body;
      const updateData: any = { status: "accepted" };
      if (answer) updateData.answer = answer;
      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        { $set: { ...updateData, updatedAt: new Date() } },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });
      const updated = signalingStore.updateCall(callId, updateData);

      return NextResponse.json({ success: true, call: updated || saved });
    }

    // 4. DECLINE OR END A CALL
    if (action === "end" || action === "decline") {
      const { callId, durationSeconds } = body;
      const finalStatus = action === "decline" ? "declined" : "ended";
      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        {
          $set: {
            status: finalStatus,
            durationSeconds: durationSeconds || 0,
            endedAt: new Date(),
            updatedAt: new Date(),
          },
        },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });

      const updated = signalingStore.updateCall(callId, {
        status: finalStatus,
        durationSeconds: durationSeconds || 0,
      });
      const endedCall = updated || saved;
      signalingEmitter.emit("call:" + endedCall.callerUsername.toLowerCase().trim(), {
        type: "call_ended",
        call: endedCall,
      });
      signalingEmitter.emit("call:" + endedCall.receiverUsername.toLowerCase().trim(), {
        type: "call_ended",
        call: endedCall,
      });
      signalingEmitter.emit("call_update:" + callId, endedCall);

      return NextResponse.json({ success: true, call: endedCall });
    }

    // 5. ADD ICE CANDIDATE
    if (action === "candidate") {
      const { callId, candidate, isCaller } = body;
      if (!callId || !candidate || typeof isCaller !== "boolean") {
        return NextResponse.json(
          { error: "Call id, candidate, and caller role are required." },
          { status: 400 }
        );
      }

      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const updateField = isCaller ? "callerCandidates" : "receiverCandidates";
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        {
          $push: {
            [updateField]: { $each: [candidate], $slice: -50 },
          },
          $set: { updatedAt: new Date() },
        },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });
      signalingStore.addCandidate(callId, candidate, isCaller);
      return NextResponse.json({ success: true });
    }

    // 6. SEND LIVE CALL REACTION (Floating heart burst during video call)
    if (action === "reaction") {
      const { callId, emoji } = body;
      if (!callId || !emoji) {
        return NextResponse.json({ error: "Call id and emoji are required." }, { status: 400 });
      }
      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }
      const reaction = { emoji, timestamp: Date.now() };
      const saved = await CallSession.findOneAndUpdate(
        { callId },
        { $set: { lastReaction: reaction, updatedAt: new Date() } },
        { new: true }
      );
      if (!saved) return NextResponse.json({ error: "Call not found." }, { status: 404 });

      const call = signalingStore.getCall(callId);
      if (call) call.lastReaction = reaction;
      const event = { type: "call_reaction", callId, emoji };
      signalingEmitter.emit("call:" + saved.callerUsername.toLowerCase(), event);
      signalingEmitter.emit("call:" + saved.receiverUsername.toLowerCase(), event);
      return NextResponse.json({ success: true, callId, emoji });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// Check for incoming calls or active call state
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username")?.toLowerCase().trim();
  const callId = searchParams.get("callId");

  // 1. Specific Call Query
  if (callId) {
    let callObj = signalingStore.getCall(callId);

    // Sync with MongoDB if call not in memory, or if peer is waiting for offer/answer, or during active call
    const needsSync =
      !callObj ||
      !callObj.offer ||
      !callObj.answer ||
      callObj.status === "ringing" ||
      callObj.status === "accepted";

    if (needsSync) {
      try {
        const dbRes = await connectToDatabase();
        if (dbRes.isConnected) {
          const dbCall = await CallSession.findOne({ callId });
          if (dbCall) {
            const mergedCall = {
              callId: dbCall.callId,
              callerId: dbCall.callerId,
              callerName: dbCall.callerName,
              callerUsername: dbCall.callerUsername,
              callerAvatar: dbCall.callerAvatar,
              receiverId: dbCall.receiverId,
              receiverName: dbCall.receiverName,
              receiverUsername: dbCall.receiverUsername,
              receiverAvatar: dbCall.receiverAvatar,
              type: dbCall.type,
              status: dbCall.status,
              durationSeconds: dbCall.durationSeconds,
              offer: dbCall.offer || callObj?.offer,
              answer: dbCall.answer || callObj?.answer,
              callerCandidates: Array.from(new Set([
                ...(callObj?.callerCandidates || []).map((c: any) => typeof c === "string" ? c : JSON.stringify(c)),
                ...(dbCall.callerCandidates || []).map((c: any) => typeof c === "string" ? c : JSON.stringify(c)),
              ])).map((s: string) => {
                try { return JSON.parse(s); } catch { return s; }
              }),
              receiverCandidates: Array.from(new Set([
                ...(callObj?.receiverCandidates || []).map((c: any) => typeof c === "string" ? c : JSON.stringify(c)),
                ...(dbCall.receiverCandidates || []).map((c: any) => typeof c === "string" ? c : JSON.stringify(c)),
              ])).map((s: string) => {
                try { return JSON.parse(s); } catch { return s; }
              }),
              lastReaction: dbCall.lastReaction || callObj?.lastReaction,
              updatedAt: dbCall.updatedAt ? new Date(dbCall.updatedAt).getTime() : Date.now(),
            };
            signalingStore.setCallQuietly(callId, mergedCall as any);
            callObj = mergedCall as any;
          }
        }
      } catch (err: any) {
        console.error("GET callId DB sync error:", err.message);
      }
    }

    if (callObj) {
      return NextResponse.json({ call: callObj });
    }

    return NextResponse.json({ error: "Call not found" }, { status: 404 });
  }

  // 2. Active Call Query by Username
  if (username) {
    // Check in-memory first for instant ringing detection
    const memActive = signalingStore.findActiveCallForUser(username);
    if (memActive) {
      if (memActive.status === "ended" || memActive.status === "declined" || memActive.status === "missed") {
        return NextResponse.json({ activeCall: null });
      }
      return NextResponse.json({ activeCall: memActive });
    }

    // Check MongoDB fallback
    try {
      const dbRes = await connectToDatabase();
      if (dbRes.isConnected) {
        const now = Date.now();
        const safeRegex = new RegExp(`^${username.trim()}$`, "i");
        const activeDbCall = await CallSession.findOne({
          $or: [{ receiverUsername: safeRegex }, { callerUsername: safeRegex }],
          status: { $in: ["ringing", "accepted"] },
        }).sort({ updatedAt: -1 });

        if (activeDbCall) {
          const callUpdatedTime = activeDbCall.updatedAt ? new Date(activeDbCall.updatedAt).getTime() : now;
          // Check if memory has this call marked ended/declined/missed
          const memCall = signalingStore.getCall(activeDbCall.callId);
          if (memCall && (memCall.status === "ended" || memCall.status === "declined" || memCall.status === "missed")) {
            return NextResponse.json({ activeCall: null });
          }

          if (activeDbCall.status === "ringing" && now - callUpdatedTime > 60000) {
            await CallSession.updateOne({ callId: activeDbCall.callId }, { status: "missed" });
            return NextResponse.json({ activeCall: null });
          } else {
            return NextResponse.json({
              activeCall: {
                callId: activeDbCall.callId,
                callerId: activeDbCall.callerId,
                callerName: activeDbCall.callerName,
                callerUsername: activeDbCall.callerUsername,
                callerAvatar: activeDbCall.callerAvatar,
                receiverId: activeDbCall.receiverId,
                receiverName: activeDbCall.receiverName,
                receiverUsername: activeDbCall.receiverUsername,
                receiverAvatar: activeDbCall.receiverAvatar,
                type: activeDbCall.type,
                status: activeDbCall.status,
                durationSeconds: activeDbCall.durationSeconds,
                offer: activeDbCall.offer,
                answer: activeDbCall.answer,
                callerCandidates: activeDbCall.callerCandidates || [],
                receiverCandidates: activeDbCall.receiverCandidates || [],
                lastReaction: activeDbCall.lastReaction,
                updatedAt: callUpdatedTime,
              },
            });
          }
        }
      }
    } catch (err: any) {
      console.error("GET activeCall DB error:", err.message);
    }

    return NextResponse.json({ activeCall: null });
  }

  return NextResponse.json({ error: "Username or callId required" }, { status: 400 });
}
