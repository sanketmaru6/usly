import { NextResponse, NextRequest } from "next/server";
import { connectToDatabase, getDatabaseUnavailableMessage } from "@/lib/db";
import { Message } from "@/lib/models/Message";
import { signalingEmitter, signalingStore } from "@/lib/signalingStore";
import { sendMobilePush } from "@/lib/pushNotifications";
import { getPingOptionFromContent } from "@/lib/lovePings";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const myUsername = searchParams.get("myUsername")?.toLowerCase().trim();
  const partnerUsername = searchParams.get("partnerUsername")?.toLowerCase().trim();
  const sinceRaw = searchParams.get("since");
  const sinceDate = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw) : null;

  if (!myUsername || !partnerUsername) {
    return NextResponse.json({ messages: [] });
  }

  // ── PRIMARY SOURCE: MongoDB (works on ALL devices, all sessions) ──
  const allMessagesMap = new Map<string, any>();

  try {
    const dbRes = await connectToDatabase();
    if (dbRes.isConnected) {
      const myRegex = new RegExp(`^${myUsername}$`, "i");
      const partnerRegex = new RegExp(`^${partnerUsername}$`, "i");

      const query: any = {
        $or: [
          { senderUsername: myRegex, receiverUsername: partnerRegex },
          { senderUsername: partnerRegex, receiverUsername: myRegex },
        ],
      };
      if (sinceDate) {
        query.createdAt = { $gt: sinceDate };
      }

      const messages = await Message.find(query)
        .sort({ createdAt: -1 })
        .limit(sinceDate ? 200 : 150)
        .lean();

      if (messages && messages.length > 0) {
        for (const m of messages) {
          const item = {
            id: m._id.toString(),
            senderUsername: (m.senderUsername || "").toLowerCase(),
            senderName: m.senderName || m.senderUsername,
            senderAvatar: m.senderAvatar,
            receiverUsername: (m.receiverUsername || (m as any).receiverId || "").toLowerCase(),
            type: m.type,
            content: m.content,
            audioDuration: m.audioDuration,
            reactions: m.reactions || [],
            createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
          };
          allMessagesMap.set(item.id, item);
        }
      }
    }
  } catch (err: any) {
    console.error("Messages GET DB error:", err.message);
  }

  // ── SECONDARY: In-memory live messages (reconciles instant in-flight / recent messages) ──
  const memMessages = signalingStore.getMessagesBetween(myUsername, partnerUsername) || [];
  for (const m of memMessages) {
    if (m && m.id && !allMessagesMap.has(m.id)) {
      const mTime = m.createdAt ? new Date(m.createdAt).getTime() : 0;
      if (sinceDate && mTime <= sinceDate.getTime()) continue;
      allMessagesMap.set(m.id, {
        id: m.id,
        senderUsername: (m.senderUsername || "").toLowerCase(),
        senderName: m.senderName || m.senderUsername,
        senderAvatar: (m as any).senderAvatar,
        receiverUsername: (m.receiverUsername || "").toLowerCase(),
        type: m.type,
        content: m.content,
        audioDuration: m.audioDuration,
        reactions: m.reactions || [],
        createdAt: m.createdAt || new Date().toISOString(),
      });
    }
  }

  const sortedList = Array.from(allMessagesMap.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  return NextResponse.json({ messages: sortedList });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      senderUsername,
      senderName,
      senderAvatar,
      receiverUsername,
      type,
      content,
      audioDuration,
    } = body;

    if (!senderUsername || !receiverUsername || !content) {
      return NextResponse.json(
        { error: "Sender, receiver and content are required" },
        { status: 400 }
      );
    }

    const sUname = senderUsername.toLowerCase().trim();
    const rUname = receiverUsername.toLowerCase().trim();

    // Messages must be durable to reach users on other app/server instances.
    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json(
        { error: getDatabaseUnavailableMessage(dbRes.error) },
        { status: 503 }
      );
    }

    const saved = await Message.create({
      senderId: sUname,
      senderUsername: sUname,
      senderName: senderName || sUname,
      senderAvatar: senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`,
      receiverUsername: rUname,
      receiverId: rUname,
      type: type || "text",
      content,
      audioDuration: audioDuration || 0,
      reactions: [],
    });

    const newMessage = {
      id: saved._id.toString(),
      senderId: `usr_${sUname}`,
      senderUsername: sUname,
      senderName: senderName || sUname,
      senderAvatar: senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`,
      receiverUsername: rUname,
      type: type || "text",
      content,
      audioDuration: audioDuration || 0,
      reactions: [],
      createdAt: saved.createdAt ? new Date(saved.createdAt).toISOString() : new Date().toISOString(),
    };

    // ── STEP 2: Store in-memory for real-time SSE broadcast ──
    signalingStore.addMessage(newMessage as any);

    // ── STEP 3: Dispatch mobile push notification before the serverless response ends ──
    const pushBody =
      type === "voice"
        ? "🎤 Sent you a voice message"
        : type === "image"
        ? "📷 Sent you a photo"
        : type === "sticker"
        ? `✨ Sent a sticker: ${content}`
        : type === "love_ping"
        ? getPingOptionFromContent(content).previewText
        : type === "question"
        ? `❓ ${content.slice(0, 130)}`
        : content.slice(0, 140);
    const messagePreview =
      ["text", "question", "love_ping", "sticker"].includes(newMessage.type) &&
      content.length <= 500
        ? JSON.stringify({
            id: newMessage.id,
            type: newMessage.type,
            content,
            createdAt: newMessage.createdAt,
          })
        : undefined;

    await Promise.race([
      sendMobilePush({
        toUsername: rUname,
        title: type === "love_ping" ? `💖 ${senderName || sUname}` : `💬 ${senderName || sUname}`,
        subtitle: type === "love_ping" ? "Love Ping" : `@${sUname}`,
        body: pushBody,
        channelId: type === "love_ping" ? "love_pings" : "messages",
        categoryId: "message",
        priority: "high",
        data: {
          kind: "message",
          senderUsername: sUname,
          senderName: senderName || sUname,
          senderAvatar: newMessage.senderAvatar,
          messageId: newMessage.id,
          type: type || "text",
          ...(messagePreview ? { messagePreview } : {}),
        },
      }),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);

    return NextResponse.json({ success: true, message: newMessage });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const { messageId, user, emoji } = body;

    if (!messageId || !user || !emoji) {
      return NextResponse.json(
        { error: "MessageId, user, and emoji required" },
        { status: 400 }
      );
    }

    if (!/^[a-f\d]{24}$/i.test(messageId)) {
      return NextResponse.json({ error: "Invalid message id." }, { status: 400 });
    }

    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json(
        { error: getDatabaseUnavailableMessage(dbRes.error) },
        { status: 503 }
      );
    }

    const msg = await Message.findById(messageId);
    if (!msg) {
      return NextResponse.json({ error: "Message not found." }, { status: 404 });
    }
    const idx = msg.reactions.findIndex((r) => r.user === user);
    if (idx > -1) {
      if (msg.reactions[idx].emoji === emoji) {
        msg.reactions.splice(idx, 1);
      } else {
        msg.reactions[idx].emoji = emoji;
      }
    } else {
      msg.reactions.push({ user, emoji });
    }
    await msg.save();

    signalingStore.addReaction(messageId, user, emoji);
    const reactionEvent = { type: "message_reaction", messageId, user, emoji };
    signalingEmitter.emit(
      "message_reaction:" + msg.senderUsername.toLowerCase(),
      reactionEvent
    );
    signalingEmitter.emit(
      "message_reaction:" + msg.receiverUsername.toLowerCase(),
      reactionEvent
    );

    return NextResponse.json({ success: true, messageId, emoji });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
