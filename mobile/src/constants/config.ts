import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const LOCAL_API_URL =
  Platform.OS === "android" ? "http://10.0.2.2:3000" : "http://localhost:3000";
const PRODUCTION_API_URL = "https://usly-phi.vercel.app";

export const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, "") ||
  (__DEV__ ? LOCAL_API_URL : PRODUCTION_API_URL);

const API_URL_STORAGE_KEY = "usly_api_base_url";
const LEGACY_LOCAL_API_URLS = new Set([
  "http://10.0.2.2:3000",
  "http://localhost:3000",
]);

let cachedBaseUrl = DEFAULT_API_URL;

export async function loadApiBaseUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
    if (saved && saved.trim()) {
      const savedUrl = saved.trim().replace(/\/+$/, "");
      if (__DEV__ || !LEGACY_LOCAL_API_URLS.has(savedUrl)) {
        cachedBaseUrl = savedUrl;
      } else {
        cachedBaseUrl = DEFAULT_API_URL;
        await AsyncStorage.setItem(API_URL_STORAGE_KEY, cachedBaseUrl);
      }
    }
  } catch {}
  return cachedBaseUrl;
}

export async function setApiBaseUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, "") || DEFAULT_API_URL;
  cachedBaseUrl = cleaned;
  try {
    await AsyncStorage.setItem(API_URL_STORAGE_KEY, cleaned);
  } catch {}
  return cleaned;
}

export function getApiBaseUrl(): string {
  return cachedBaseUrl;
}

export const USLY_COLORS = {
  pink: "#FF4B72",
  rose: "#FF6584",
  crimson: "#FF2E63",
  coral: "#FB7185",
  purple: "#9333EA",
  violet: "#7C3AED",
  lavender: "#C084FC",
  gold: "#F59E0B",
  dark: "#090410",
  card: "#140A24",
  surface: "#1D0F33",
  border: "rgba(255, 75, 114, 0.18)",
  loveGradient: ["#FF4B72", "#9333EA"] as const,
};

export const QUICK_AVATARS = [
  { name: "Bunny", url: "https://api.dicebear.com/7.x/big-ears/png?seed=Lily" },
  { name: "Sweetheart", url: "https://api.dicebear.com/7.x/big-ears/png?seed=Chloe" },
  { name: "Sakura", url: "https://api.dicebear.com/7.x/lorelei/png?seed=Sakura" },
  { name: "Haruto", url: "https://api.dicebear.com/7.x/lorelei/png?seed=Haruto" },
  { name: "Princess", url: "https://api.dicebear.com/7.x/adventurer/png?seed=Princess" },
  { name: "Prince", url: "https://api.dicebear.com/7.x/adventurer/png?seed=Knight" },
  { name: "Love Eyes", url: "https://api.dicebear.com/7.x/fun-emoji/png?seed=Heart" },
  { name: "Kitten", url: "https://api.dicebear.com/7.x/big-ears/png?seed=Mimi" },
];
