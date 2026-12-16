export type ChatThemeId = "sunset" | "cyber" | "rose";

export interface UserProfile {
  username: string;
  name: string;
  email?: string;
  avatar: string;
  mood?: string;
  status?: "online" | "offline" | "busy" | "in_call";
}

export interface UserContact {
  username: string;
  name: string;
  avatar: string;
  status: "online" | "offline" | "busy";
  mood?: string;
  lastMessage?: string;
  lastMessageTime?: string;
  unreadCount?: number;
}

export interface IncomingRequest {
  id: string;
  senderUsername: string;
  senderName: string;
  senderAvatar: string;
  createdAt: string;
  status?: string;
}

export interface MessageItem {
  id: string;
  senderUsername: string;
  senderName: string;
  senderAvatar?: string;
  receiverUsername: string;
  type: "text" | "voice" | "image" | "love_ping" | "sticker" | "question";
  content: string;
  audioDuration?: number;
  reactions: Array<{ user: string; emoji: string }>;
  isRead?: boolean;
  isForwarded?: boolean;
  pending?: boolean;
  progress?: number;
  failed?: boolean;
  createdAt: string;
}

export interface ToastNotification {
  id: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  content: string;
  type: "text" | "voice" | "image" | "love_ping" | "sticker";
  timestamp: number;
}

export interface CallSessionData {
  callId: string;
  type: "audio" | "video";
  status: "ringing" | "accepted" | "declined" | "ended" | "missed";
  direction: "outgoing" | "incoming";
  partner: UserContact;
  offer?: any;
  answer?: any;
  callerCandidates?: any[];
  receiverCandidates?: any[];
}
