export interface PingOption {
  id: "love_you" | "miss_you" | "kiss" | "hug" | "thinking_of_you" | "nudge";
  title: string;
  subtitle: string;
  icon: string;
  previewText: string;
  messageContent: string;
  gradientColors: [string, string];
  borderColor: string;
  textColor: string;
  emojis: string[];
}

export const PING_OPTIONS: PingOption[] = [
  {
    id: "love_you",
    title: "Love You",
    subtitle: "I love you forever & always",
    icon: "💖",
    previewText: "💖 Sent a Love You Ping!",
    messageContent: "💖 Sent a Love You Ping! • I love you forever & always! 💕",
    gradientColors: ["#EC4899", "#E11D48"],
    borderColor: "rgba(236, 72, 153, 0.45)",
    textColor: "#FBCFE8",
    emojis: ["💖", "❤️", "💕", "💘", "🥰", "💓", "✨"],
  },
  {
    id: "miss_you",
    title: "Miss You",
    subtitle: "Missing you so much right now",
    icon: "🥺",
    previewText: "🥺 Sent a Miss You Ping!",
    messageContent: "🥺 Sent a Miss You Ping! • Missing you like crazy! 💭",
    gradientColors: ["#6366F1", "#9333EA"],
    borderColor: "rgba(129, 140, 248, 0.45)",
    textColor: "#C7D2FE",
    emojis: ["🥺", "💭", "🌧️", "💜", "✨", "💌", "🫂"],
  },
  {
    id: "kiss",
    title: "Sweet Kiss",
    subtitle: "Muah! Sending a warm sweet kiss",
    icon: "💋",
    previewText: "💋 Sent a Sweet Kiss Ping!",
    messageContent: "💋 Sent a Sweet Kiss Ping! • Muah! Sending a sweet kiss 💋",
    gradientColors: ["#F43F5E", "#DC2626"],
    borderColor: "rgba(251, 113, 133, 0.45)",
    textColor: "#FECDD3",
    emojis: ["💋", "💄", "😘", "❤️", "🌹", "✨"],
  },
  {
    id: "hug",
    title: "Warm Hug",
    subtitle: "Sending the biggest warmest hug",
    icon: "🫂",
    previewText: "🫂 Sent a Warm Hug Ping!",
    messageContent: "🫂 Sent a Warm Hug Ping! • Sending you a big warm hug! 🫂✨",
    gradientColors: ["#F59E0B", "#EA580C"],
    borderColor: "rgba(251, 191, 36, 0.45)",
    textColor: "#FDE68A",
    emojis: ["🫂", "🧸", "🧡", "✨", "🌸", "☀️"],
  },
  {
    id: "thinking_of_you",
    title: "Thinking of You",
    subtitle: "Can't get you out of my mind",
    icon: "💭",
    previewText: "💭 Sent a Thinking of You Ping!",
    messageContent: "💭 Sent a Thinking of You Ping! • Always on my mind & in my heart ✨",
    gradientColors: ["#8B5CF6", "#C026D3"],
    borderColor: "rgba(167, 139, 250, 0.45)",
    textColor: "#DDD6FE",
    emojis: ["💭", "✨", "🌙", "⭐", "💜", "🌸"],
  },
  {
    id: "nudge",
    title: "Wake Up / Nudge",
    subtitle: "Hey sleeping beauty, wake up!",
    icon: "⚡",
    previewText: "⚡ Sent a Wake Up / Nudge Ping!",
    messageContent: "⚡ Sent a Nudge Ping! • Hey! Wake up & check your phone ⚡🔔",
    gradientColors: ["#FACC15", "#F59E0B"],
    borderColor: "rgba(250, 204, 21, 0.45)",
    textColor: "#FEF08A",
    emojis: ["⚡", "🔔", "☀️", "⏰", "✨", "💥"],
  },
];

export function getPingOptionFromContent(content: string): PingOption {
  const lower = (content || "").toLowerCase();
  if (lower.includes("miss you")) return PING_OPTIONS[1];
  if (lower.includes("kiss")) return PING_OPTIONS[2];
  if (lower.includes("hug")) return PING_OPTIONS[3];
  if (lower.includes("thinking of you")) return PING_OPTIONS[4];
  if (lower.includes("nudge") || lower.includes("wake up")) return PING_OPTIONS[5];
  return PING_OPTIONS[0];
}
