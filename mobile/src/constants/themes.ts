import { ChatThemeId } from "../types";

export interface MobileChatTheme {
  id: ChatThemeId;
  name: string;
  icon: string;
  tagline: string;
  previewColors: [string, string, string];
  accentColor: string;
  sentGradient: [string, string, string];
  partnerBg: string;
  partnerBorder: string;
  chatBg: string;
  glowTop: string;
  glowBottom: string;
}

export const CHAT_THEMES: Record<ChatThemeId, MobileChatTheme> = {
  sunset: {
    id: "sunset",
    name: "Instagram Sunset",
    icon: "🌅",
    tagline: "Classic Instagram purple-to-berry gradient",
    previewColors: ["#8a3ab9", "#e95950", "#bc2a8d"],
    accentColor: "#E1306C",
    sentGradient: ["#7B2CBF", "#C77DFF", "#FF007F"],
    partnerBg: "#262626",
    partnerBorder: "rgba(255, 255, 255, 0.12)",
    chatBg: "#0d0614",
    glowTop: "rgba(255, 0, 127, 0.14)",
    glowBottom: "rgba(123, 44, 191, 0.16)",
  },
  cyber: {
    id: "cyber",
    name: "Neon Cyber",
    icon: "⚡",
    tagline: "Electric cyan, ocean blue & purple glow",
    previewColors: ["#00F0FF", "#7000FF", "#FF007F"],
    accentColor: "#00F0FF",
    sentGradient: ["#00C9FF", "#7000FF", "#FF007F"],
    partnerBg: "#161c28",
    partnerBorder: "rgba(0, 240, 255, 0.25)",
    chatBg: "#050912",
    glowTop: "rgba(0, 240, 255, 0.12)",
    glowBottom: "rgba(112, 0, 255, 0.16)",
  },
  rose: {
    id: "rose",
    name: "Rose Velvet",
    icon: "🌹",
    tagline: "Warm couple romance with ruby & coral tones",
    previewColors: ["#FF0844", "#FF4E50", "#F857A6"],
    accentColor: "#FF2A6D",
    sentGradient: ["#E11D48", "#F43F5E", "#FB7185"],
    partnerBg: "#25131b",
    partnerBorder: "rgba(244, 63, 94, 0.25)",
    chatBg: "#11050a",
    glowTop: "rgba(225, 29, 72, 0.16)",
    glowBottom: "rgba(251, 113, 133, 0.12)",
  },
};

export const DEFAULT_THEME_ID: ChatThemeId = "sunset";
