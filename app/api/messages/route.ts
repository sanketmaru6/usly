import { NextResponse, NextRequest } from "next/server";
import { connectToDatabase, getDatabaseUnavailableMessage } from "@/lib/db";
import { Message } from "@/lib/models/Message";
import { signalingEmitter, signalingStore } from "@/lib/signalingStore";
import { sendMobilePush } from "@/lib/pushNotifications";
import { getPingOptionFromContent } from "@/lib/lovePings";

export const dynamic = "force-dynamic";

function safeAvatar(avatar?: string): string | undefined {
  if (!avatar) return undefined;
  if (avatar.startsWith("data:") && avatar.length > 500) return undefined;
  return avatar;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const myUsername = searchParams.get("myUsername")?.toLowerCase().trim();
  const partnerUsername = searchParams.get("partnerUsername")?.toLowerCase().trim();
  const sinceRaw = searchParams.get("since");
  const sinceDate = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw) : null;

  if (!myUsername || !partnerUsername) {
    return NextResponse.json({ messages: [] });
  }

  const allMessagesMap = new Map<string, any>();
  let readUpTo: string | null = null;

  // ── PRIMARY SOURCE: Indexed MongoDB Query (exact lowercase, no $regex scan) ──
  try {
    const dbRes = await connectToDatabase();
    if (dbRes.isConnected) {
      const query: any = {
        $or: [
          { senderUsername: myUsername, receiverUsername: partnerUsername },
          { senderUsername: partnerUsername, receiverUsername: myUsername },
        ],
      };
      if (sinceDate) {
        query.createdAt = { $gt: sinceDate };
      }

      const [messages, latestRead] = await Promise.all([
        Message.find(query)
          .sort({ createdAt: -1 })
          .limit(sinceDate ? 200 : 40)
          .select("senderUsername senderName senderAvatar receiverUsername receiverId type content audioDuration reactions isRead isForwarded createdAt")
          .lean(),
        Message.findOne({
          senderUsername: myUsername,
          receiverUsername: partnerUsername,
          isRead: true,
        })
          .sort({ createdAt: -1 })
          .select("createdAt")
          .lean(),
      ]);

      if (latestRead?.createdAt) {
        readUpTo = new Date(latestRead.createdAt).toISOString();
      }

      for (const m of messages) {
        const id = m._id.toString();
        allMessagesMap.set(id, {
          id,
          senderUsername: (m.senderUsername || "").toLowerCase(),
          senderName: m.senderName || m.senderUsername,
          senderAvatar: safeAvatar(m.senderAvatar),
          receiverUsername: (m.receiverUsername || (m as any).receiverId || "").toLowerCase(),
          type: m.type,
          content: m.content,
          audioDuration: m.audioDuration,
          reactions: m.reactions || [],
          isRead: Boolean(m.isRead),
          isForwarded: Boolean((m as any).isForwarded),
          createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
        });
      }
    }
  } catch (err: any) {
    console.error("Messages GET DB error:", err.message);
  }

  // ── SECONDARY: In-memory live messages ──
  const memMessages = signalingStore.getMessagesBetween(myUsername, partnerUsername) || [];
  for (const m of memMessages) {
    if (m && m.id && !allMessagesMap.has(m.id)) {
      const mTime = m.createdAt ? new Date(m.createdAt).getTime() : 0;
      if (sinceDate && mTime <= sinceDate.getTime()) continue;
      allMessagesMap.set(m.id, {
        id: m.id,
        senderUsername: (m.senderUsername || "").toLowerCase(),
        senderName: m.senderName || m.senderUsername,
        senderAvatar: safeAvatar((m as any).senderAvatar),
        receiverUsername: (m.receiverUsername || "").toLowerCase(),
        type: m.type,
        content: m.content,
        audioDuration: m.audioDuration,
        reactions: m.reactions || [],
        isRead: Boolean((m as any).isRead),
        createdAt: m.createdAt || new Date().toISOString(),
      });
    }
  }

  const sortedList = Array.from(allMessagesMap.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  return NextResponse.json({ messages: sortedList, readUpTo });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      senderUsername,
      senderName,
      senderAvatar,
      receiverUsername,
      receiverUsernames,
      type,
      content,
      audioDuration,
      isForwarded,
    } = body;

    const targets: string[] =
      Array.isArray(receiverUsernames) && receiverUsernames.length > 0
        ? Array.from(
            new Set(
              receiverUsernames
                .map((u: string) => String(u).toLowerCase().trim())
                .filter(Boolean)
            )
          )
        : receiverUsername
        ? [String(receiverUsername).toLowerCase().trim()]
        : [];

    if (!senderUsername || targets.length === 0 || !content) {
      return NextResponse.json(
        { error: "Sender, receiver and content are required" },
        { status: 400 }
      );
    }

    const sUname = senderUsername.toLowerCase().trim();
    const avatarVal =
      senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`;

    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json(
        { error: getDatabaseUnavailableMessage(dbRes.error) },
        { status: 503 }
      );
    }

    const docsToCreate = targets.map((rUname) => ({
      senderId: sUname,
      senderUsername: sUname,
      senderName: senderName || sUname,
      senderAvatar: avatarVal,
      receiverUsername: rUname,
      receiverId: rUname,
      type: type || "text",
      content,
      audioDuration: audioDuration || 0,
      reactions: [],
      isRead: false,
      isForwarded: Boolean(isForwarded),
    }));

    const savedDocs = await Message.insertMany(docsToCreate);
    const createdMessages = savedDocs.map((saved) => ({
      id: saved._id.toString(),
      senderId: `usr_${sUname}`,
      senderUsername: sUname,
      senderName: senderName || sUname,
      senderAvatar:
        safeAvatar(senderAvatar) ||
        `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`,
      receiverUsername: saved.receiverUsername,
      type: saved.type,
      content: saved.content,
      audioDuration: saved.audioDuration || 0,
      reactions: [],
      isRead: false,
      isForwarded: Boolean((saved as any).isForwarded),
      createdAt: saved.createdAt
        ? new Date(saved.createdAt).toISOString()
        : new Date().toISOString(),
    }));

    for (const msg of createdMessages) {
      signalingStore.addMessage(msg as any);
    }

    const newMessage = createdMessages[0];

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

    // Fast non-blocking push dispatch (max 400ms race so sending/forwarding is instant)
    await Promise.race([
      Promise.all(
        createdMessages.map((msg) =>
          sendMobilePush({
            toUsername: msg.receiverUsername,
            title: type === "love_ping" ? `💖 ${senderName || sUname}` : `💬 ${senderName || sUname}`,
            subtitle: type === "love_ping" ? "Love Ping" : `@${sUname}`,
            body: pushBody,
            channelId:
              type === "love_ping" ? "usly_love_pings_v2" : "usly_messages_v2",
            categoryId: "message",
            priority: "high",
            data: {
              kind: "message",
              senderUsername: sUname,
              senderName: senderName || sUname,
              senderAvatar: msg.senderAvatar,
              messageId: msg.id,
              type: type || "text",
              ...(messagePreview ? { messagePreview } : {}),
            },
          }).catch(() => {})
        )
      ),
      new Promise((resolve) => setTimeout(resolve, 100)),
    ]);

    return NextResponse.json({
      success: true,
      message: newMessage,
      messages: createdMessages,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// Mark incoming messages as read (✓✓ Read Receipts)
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const myUsername = body?.myUsername?.toLowerCase()?.trim();
    const partnerUsername = body?.partnerUsername?.toLowerCase()?.trim();

    if (!myUsername || !partnerUsername) {
      return NextResponse.json({ error: "myUsername and partnerUsername required" }, { status: 400 });
    }

    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json({ updated: 0 });
    }

    const result = await Message.updateMany(
      {
        senderUsername: partnerUsername,
        receiverUsername: myUsername,
        isRead: false,
      },
      { $set: { isRead: true } }
    );

    const readUpTo = new Date().toISOString();
    signalingEmitter.emit("messages_read:" + partnerUsername, {
      type: "messages_read",
      by: myUsername,
      readUpTo,
    });

    return NextResponse.json({ success: true, updated: result.modifiedCount || 0, readUpTo });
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
