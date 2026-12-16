import { NextResponse, NextRequest } from "next/server";
import { connectToDatabase, getDatabaseUnavailableMessage } from "@/lib/db";
import { FriendRequest } from "@/lib/models/FriendRequest";
import { User } from "@/lib/models/User";
import { signalingStore } from "@/lib/signalingStore";
import { sendMobilePush } from "@/lib/pushNotifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username")?.toLowerCase().trim();

  if (!username) {
    return NextResponse.json({ error: "Username required" }, { status: 400 });
  }

  const memoryData = signalingStore.getRequestsForUser(username);

  const incomingMap = new Map<string, any>();
  const outgoingMap = new Map<string, any>();
  const acceptedMap = new Map<string, any>();

  // 1. Seed with in-memory requests
  for (const r of memoryData.incomingPending) {
    const key = r.senderUsername.toLowerCase() + "_" + r.receiverUsername.toLowerCase();
    incomingMap.set(key, r);
  }
  for (const r of memoryData.outgoingPending) {
    const key = r.senderUsername.toLowerCase() + "_" + r.receiverUsername.toLowerCase();
    outgoingMap.set(key, r);
  }
  for (const r of memoryData.acceptedConnections) {
    const pairKey = [r.senderUsername.toLowerCase(), r.receiverUsername.toLowerCase()].sort().join("_");
    acceptedMap.set(pairKey, r);
  }

  // 2. Fetch and merge from MongoDB with case-insensitive matching
  try {
    const dbRes = await connectToDatabase();
    if (!dbRes.isConnected) {
      return NextResponse.json(
        { error: getDatabaseUnavailableMessage(dbRes.error) },
        { status: 503 }
      );
    }
    const userRegex = new RegExp(`^${username}$`, "i");
      // 7-day window so pending requests do not prematurely vanish
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

      const dbIncoming = await FriendRequest.find({
        receiverUsername: userRegex,
        status: "pending",
        createdAt: { $gte: cutoff },
      }).sort({ createdAt: -1 });

      const dbOutgoing = await FriendRequest.find({
        senderUsername: userRegex,
        status: "pending",
        createdAt: { $gte: cutoff },
      }).sort({ createdAt: -1 });

      const dbAccepted = await FriendRequest.find({
        $or: [{ receiverUsername: userRegex }, { senderUsername: userRegex }],
        status: "accepted",
      }).sort({ updatedAt: -1 });

      for (const r of dbIncoming) {
        const item = {
          id: r._id.toString(),
          senderUsername: r.senderUsername,
          senderName: r.senderName || r.senderUsername,
          senderAvatar: r.senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.senderUsername}`,
          receiverUsername: r.receiverUsername,
          status: r.status,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
        };
        const key = r.senderUsername.toLowerCase() + "_" + r.receiverUsername.toLowerCase();
        incomingMap.set(key, item);
      }

      for (const r of dbOutgoing) {
        const item = {
          id: r._id.toString(),
          senderUsername: r.senderUsername,
          senderName: r.senderName || r.senderUsername,
          senderAvatar: r.senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.senderUsername}`,
          receiverUsername: r.receiverUsername,
          status: r.status,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
        };
        const key = r.senderUsername.toLowerCase() + "_" + r.receiverUsername.toLowerCase();
        outgoingMap.set(key, item);
      }

      for (const r of dbAccepted) {
        const item = {
          id: r._id.toString(),
          senderUsername: r.senderUsername,
          senderName: r.senderName || r.senderUsername,
          senderAvatar: r.senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.senderUsername}`,
          receiverUsername: r.receiverUsername,
          status: r.status,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
        };
        const pairKey = [r.senderUsername.toLowerCase(), r.receiverUsername.toLowerCase()].sort().join("_");
        acceptedMap.set(pairKey, item);
      }

      // Enrich user names and avatars from User collection
      const allUsernames = new Set<string>();
      for (const r of [...incomingMap.values(), ...outgoingMap.values(), ...acceptedMap.values()]) {
        if (r.senderUsername) allUsernames.add(r.senderUsername.toLowerCase());
        if (r.receiverUsername) allUsernames.add(r.receiverUsername.toLowerCase());
      }
      if (allUsernames.size > 0) {
        const uList = await User.find({ username: { $in: Array.from(allUsernames) } }).select("username name avatar").lean();
        const userMap = new Map<string, any>();
        for (const u of uList) {
          userMap.set(u.username.toLowerCase(), u);
        }
        for (const r of incomingMap.values()) {
          const u = userMap.get(r.senderUsername.toLowerCase());
          if (u) {
            r.senderName = u.name || r.senderName;
            if (u.avatar) r.senderAvatar = u.avatar;
          }
        }
        for (const r of outgoingMap.values()) {
          const u = userMap.get(r.senderUsername.toLowerCase());
          if (u) {
            r.senderName = u.name || r.senderName;
            if (u.avatar) r.senderAvatar = u.avatar;
          }
        }
        for (const r of acceptedMap.values()) {
          const u = userMap.get(r.senderUsername.toLowerCase());
          if (u) {
            r.senderName = u.name || r.senderName;
            if (u.avatar) r.senderAvatar = u.avatar;
          }
        }
      }
  } catch (err: any) {
    console.error("Requests GET error:", err.message);
    return NextResponse.json({ error: "Could not load requests." }, { status: 500 });
  }

  // Filter out any pending that have already been accepted
  const finalIncoming: any[] = [];
  for (const [key, r] of incomingMap.entries()) {
    const pairKey = [r.senderUsername.toLowerCase(), r.receiverUsername.toLowerCase()].sort().join("_");
    if (!acceptedMap.has(pairKey)) {
      finalIncoming.push(r);
    }
  }

  finalIncoming.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  const finalOutgoing = Array.from(outgoingMap.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  return NextResponse.json({
    incomingPending: finalIncoming,
    outgoingPending: finalOutgoing,
    acceptedConnections: Array.from(acceptedMap.values()),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, senderUsername, senderName, senderAvatar, receiverUsername, requestId } = body;

    // 1. SEND CONNECTION REQUEST
    if (action === "send") {
      if (!senderUsername || !receiverUsername) {
        return NextResponse.json({ error: "Sender and receiver required" }, { status: 400 });
      }

      const sUname = senderUsername.toLowerCase().trim();
      const rUname = receiverUsername.toLowerCase().trim();

      if (sUname === rUname) {
        return NextResponse.json({ error: "You cannot send a request to yourself." }, { status: 400 });
      }

      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }

      const saved = await FriendRequest.findOneAndUpdate(
        {
          $or: [
            { senderUsername: new RegExp(`^${sUname}$`, "i"), receiverUsername: new RegExp(`^${rUname}$`, "i") },
            { senderUsername: new RegExp(`^${rUname}$`, "i"), receiverUsername: new RegExp(`^${sUname}$`, "i") },
          ],
        },
        {
          $set: {
            senderUsername: sUname,
            senderName: senderName || sUname,
            senderAvatar: senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`,
            receiverUsername: rUname,
            status: "pending",
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );
      const reqObj = signalingStore.sendRequest(
        sUname,
        senderName || sUname,
        senderAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sUname}`,
        rUname
      );
      reqObj.id = saved._id.toString();
      await sendMobilePush({
        toUsername: rUname,
        title: "💌 New Usly connection request",
        body: `${senderName || sUname} wants to connect with you.`,
        channelId: "usly_messages_v2",
        data: {
          kind: "new_request",
          senderUsername: sUname,
          senderName: senderName || sUname,
          senderAvatar: senderAvatar || "",
        },
      });
      return NextResponse.json({ success: true, request: reqObj });
    }

    // 2. ACCEPT REQUEST
    if (action === "accept") {
      if (!requestId && !senderUsername && !receiverUsername) {
        return NextResponse.json({ error: "RequestId or users required" }, { status: 400 });
      }

      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }

      const conditions: any[] = [];
      if (requestId && requestId.length === 24) conditions.push({ _id: requestId });
      if (senderUsername && receiverUsername) {
        const sU = senderUsername.toLowerCase().trim();
        const rU = receiverUsername.toLowerCase().trim();
        conditions.push({ senderUsername: new RegExp(`^${sU}$`, "i"), receiverUsername: new RegExp(`^${rU}$`, "i") });
        conditions.push({ senderUsername: new RegExp(`^${rU}$`, "i"), receiverUsername: new RegExp(`^${sU}$`, "i") });
      }
      const result = await FriendRequest.updateMany({ $or: conditions }, { status: "accepted" });
      if (result.matchedCount === 0) {
        return NextResponse.json({ error: "Request not found." }, { status: 404 });
      }
      const accepted = signalingStore.acceptRequest(requestId, senderUsername, receiverUsername);
      if (senderUsername && receiverUsername) {
        const sU = senderUsername.toLowerCase().trim();
        const rU = receiverUsername.toLowerCase().trim();
        await sendMobilePush({
          toUsername: sU,
          title: "💞 Request Accepted!",
          body: `${rU} accepted your Usly connection request. Tap to chat!`,
          channelId: "usly_messages_v2",
          priority: "high",
          data: {
            kind: "request_accepted",
            senderUsername: rU,
            senderName: rU,
          },
        });
      }
      return NextResponse.json({ success: true, request: accepted });
    }

    // 3. DECLINE REQUEST
    if (action === "decline") {
      if (!requestId && !senderUsername && !receiverUsername) {
        return NextResponse.json({ error: "RequestId or users required" }, { status: 400 });
      }

      const dbRes = await connectToDatabase();
      if (!dbRes.isConnected) {
        return NextResponse.json(
          { error: getDatabaseUnavailableMessage(dbRes.error) },
          { status: 503 }
        );
      }

      const conditions: any[] = [];
      if (requestId && requestId.length === 24) conditions.push({ _id: requestId });
      if (senderUsername && receiverUsername) {
        const sU = senderUsername.toLowerCase().trim();
        const rU = receiverUsername.toLowerCase().trim();
        conditions.push({ senderUsername: new RegExp(`^${sU}$`, "i"), receiverUsername: new RegExp(`^${rU}$`, "i") });
        conditions.push({ senderUsername: new RegExp(`^${rU}$`, "i"), receiverUsername: new RegExp(`^${sU}$`, "i") });
      }
      const result = await FriendRequest.updateMany({ $or: conditions }, { status: "declined" });
      if (result.matchedCount === 0) {
        return NextResponse.json({ error: "Request not found." }, { status: 404 });
      }
      const declined = signalingStore.declineRequest(requestId, senderUsername, receiverUsername);
      return NextResponse.json({ success: true, request: declined });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
