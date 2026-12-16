import { NextRequest } from "next/server";
import { signalingEmitter, signalingStore } from "@/lib/signalingStore";
import { connectToDatabase } from "@/lib/db";
import { Message } from "@/lib/models/Message";
import { CallSession } from "@/lib/models/CallSession";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username")?.toLowerCase().trim();

  const encoder = new TextEncoder();


  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const seenMessageIds = new Set<string>();
      const seenCallIds = new Set<string>();
      let lastDbCursor = new Date(Date.now() - 2000);


      const sendEvent = (event: string, data: any) => {
        if (closed) return;
        try {
          const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          closed = true;
        }
      };

      sendEvent("ping", { time: Date.now() });

      if (username) {
        signalingStore.registerUser({
          username,
          name: username.charAt(0).toUpperCase() + username.slice(1),
          status: "online",
        });
      }

      
      const emitMessageOnce = (msg: any) => {
        if (!msg?.id || seenMessageIds.has(msg.id)) return;
        seenMessageIds.add(msg.id);
        if (seenMessageIds.size > 500) {
          const first = seenMessageIds.values().next().value;
          if (first) seenMessageIds.delete(first);
        }
        sendEvent("message", msg);
      };

      const onMessage = (msg: any) => emitMessageOnce(msg);
      const onMessageReaction = (reaction: any) => sendEvent("message_reaction", reaction);
      const onMessagesRead = (payload: any) => sendEvent("messages_read", payload);
      const onCallIncoming = (payload: any) => {
        if (payload?.call?.callId) seenCallIds.add(payload.call.callId);
        sendEvent("call_incoming", payload);
      };
      const onCallAnswered = (payload: any) => sendEvent("call_answered", payload);
      const onCallIce = (payload: any) => sendEvent("call_ice", payload);
      const onCallEnded = (payload: any) => sendEvent("call_ended", payload);
      const onRequest = (reqData: any) => sendEvent("request", reqData);

      if (username) {
        signalingEmitter.on("message:" + username, onMessage);
        signalingEmitter.on("message_sent:" + username, onMessage);
        signalingEmitter.on("message_reaction:" + username, onMessageReaction);
        signalingEmitter.on("messages_read:" + username, onMessagesRead);
        signalingEmitter.on("call_incoming:" + username, onCallIncoming);
        signalingEmitter.on("call_answered:" + username, onCallAnswered);
        signalingEmitter.on("call_ice:" + username, onCallIce);
        signalingEmitter.on("call_ended:" + username, onCallEnded);
        signalingEmitter.on("request:" + username, onRequest);
        signalingEmitter.on("request_update:" + username, onRequest);
      }

      // Cross-instance MongoDB cursor watcher (makes SSE live even across Vercel serverless instances)
      let dbPollInFlight = false;
      const dbPoller = username
        ? setInterval(async () => {
          if (closed || dbPollInFlight) return;
          dbPollInFlight = true;
          try {
            const dbRes = await connectToDatabase();
            if (!dbRes.isConnected) return;
            const fresh = await Message.find({
              receiverUsername: username,
              createdAt: { $gt: lastDbCursor },
            })
              .sort({ createdAt: 1 })
              .limit(20)
              .select("senderUsername senderName receiverUsername type content audioDuration reactions isRead isForwarded createdAt")
              .lean();

            for (const m of fresh) {
              const createdAtIso = m.createdAt
                ? new Date(m.createdAt).toISOString()
                : new Date().toISOString();
              if (m.createdAt && new Date(m.createdAt) > lastDbCursor) {
                lastDbCursor = new Date(m.createdAt);
              }
              emitMessageOnce({
                id: m._id.toString(),
                senderUsername: (m.senderUsername || "").toLowerCase(),
                senderName: m.senderName || m.senderUsername,
                receiverUsername: (m.receiverUsername || "").toLowerCase(),
                type: m.type,
                content: m.content,
                audioDuration: m.audioDuration,
                reactions: m.reactions || [],
                isRead: Boolean(m.isRead),
                isForwarded: Boolean((m as any).isForwarded),
                createdAt: createdAtIso,
              });
            }

            // Watch for incoming ringing calls across serverless instances
            const ringingCall = await CallSession.findOne({
              receiverUsername: username,
              status: "ringing",
              createdAt: { $gte: new Date(Date.now() - 45_000) },
            })
              .sort({ createdAt: -1 })
              .lean();
            if (ringingCall && !seenCallIds.has(ringingCall.callId)) {
              seenCallIds.add(ringingCall.callId);
              sendEvent("call_incoming", {
                type: "call_incoming",
                call: {
                  callId: ringingCall.callId,
                  type: ringingCall.type,
                  status: ringingCall.status,
                  callerUsername: ringingCall.callerUsername,
                  callerName: ringingCall.callerName,
                  callerAvatar: ringingCall.callerAvatar,
                  receiverUsername: ringingCall.receiverUsername,
                  offer: ringingCall.offer,
                  callerCandidates: ringingCall.callerCandidates || [],
                },
              });
            }
          } catch {
            // Ignore transient DB poll errors in stream
          } finally {
            dbPollInFlight = false;
          }
        }, 900)
        : null;

      const heartbeat = setInterval(() => {
        sendEvent("ping", { time: Date.now() });
      }, 15000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(heartbeat);
        if (dbPoller) clearInterval(dbPoller);
        if (username) {
          signalingEmitter.off("message:" + username, onMessage);
          signalingEmitter.off("message_sent:" + username, onMessage);
          signalingEmitter.off("message_reaction:" + username, onMessageReaction);
          signalingEmitter.off("messages_read:" + username, onMessagesRead);
          signalingEmitter.off("call_incoming:" + username, onCallIncoming);
          signalingEmitter.off("call_answered:" + username, onCallAnswered);
          signalingEmitter.off("call_ice:" + username, onCallIce);
          signalingEmitter.off("call_ended:" + username, onCallEnded);
          signalingEmitter.off("request:" + username, onRequest);
          signalingEmitter.off("request_update:" + username, onRequest);
        }
        try {
          controller.close();
        } catch { }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
