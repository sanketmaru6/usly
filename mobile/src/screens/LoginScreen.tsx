import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as WebBrowser from "expo-web-browser";
import * as AuthSession from "expo-auth-session";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, { Path } from "react-native-svg";
import { ArrowRight, Heart, Server, Sparkles } from "lucide-react-native";
import {
  QUICK_AVATARS,
  USLY_COLORS,
  getApiBaseUrl,
  setApiBaseUrl,
} from "../constants/config";
import { uslyApi } from "../services/api";
import { UserProfile } from "../types";

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_AUTH_STATE_KEY = "usly_mobile_google_auth_state";

interface Props {
  onLoginSuccess: (profile: UserProfile) => void | Promise<void>;
}

export default function LoginScreen({ onLoginSuccess }: Props) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [selectedAvatar, setSelectedAvatar] = useState(QUICK_AVATARS[0].url);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrl, setServerUrl] = useState(getApiBaseUrl());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const handledGoogleStatesRef = useRef(new Set<string>());

  const completeLogin = async (
    loginEmail: string,
    loginName: string,
    avatarUrl?: string
  ) => {
    const cleanEmail = loginEmail.toLowerCase().trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }

    setError("");
    setLoading(true);
    try {
      await setApiBaseUrl(serverUrl);
      const displayName = loginName.trim() || cleanEmail.split("@")[0];
      const cleanUsername =
        cleanEmail.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "") ||
        cleanEmail.replace(/[^a-zA-Z0-9_]/g, "") ||
        "user";
      const finalAvatar = avatarUrl || selectedAvatar;

      const profile: UserProfile = {
        username: cleanUsername,
        name: displayName,
        email: cleanEmail,
        avatar: finalAvatar,
        mood: "In love 🥰",
        status: "online",
      };
      await onLoginSuccess(profile);
      void uslyApi
        .upsertProfile(profile)
        .then((result) => {
          if (result.dbConnected === false) {
            Alert.alert(
              "Account not synced",
              "You are signed in on this device, but chat and requests may not reach other devices until the shared database is available."
            );
          }
        })
        .catch((syncError: any) => {
          Alert.alert(
            "Account sync failed",
            syncError?.message || "Could not sync your account with the shared server."
          );
        });
    } catch (err: any) {
      setError(err?.message || "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleRedirectUrl = async (url: string) => {
    let callback: URL;
    try {
      callback = new URL(url);
    } catch {
      return false;
    }

    if (
      callback.protocol !== "usly:" ||
      (callback.hostname !== "auth" && callback.pathname !== "/auth")
    ) {
      return false;
    }

    const state = callback.searchParams.get("state");
    const pendingState = await AsyncStorage.getItem(GOOGLE_AUTH_STATE_KEY);
    if (
      !state ||
      state !== pendingState ||
      handledGoogleStatesRef.current.has(state)
    ) {
      return false;
    }

    const gEmail = callback.searchParams.get("email");
    if (!gEmail) return false;

    handledGoogleStatesRef.current.add(state);
    await AsyncStorage.removeItem(GOOGLE_AUTH_STATE_KEY);
    await completeLogin(
      gEmail,
      callback.searchParams.get("name") || "",
      callback.searchParams.get("picture") || undefined
    );
    return true;
  };

  const googleRedirectHandlerRef = useRef(handleGoogleRedirectUrl);
  googleRedirectHandlerRef.current = handleGoogleRedirectUrl;

  React.useEffect(() => {
    const handleRedirect = (url: string) => {
      void googleRedirectHandlerRef.current(url).catch((redirectError: any) => {
        setError(redirectError?.message || "Could not finish Google sign-in.");
      });
    };
    const subscription = Linking.addEventListener("url", ({ url }) => {
      handleRedirect(url);
    });

    void Linking.getInitialURL().then((url) => {
      if (url) handleRedirect(url);
    }).catch((redirectError: any) => {
      console.warn("Could not read the Google sign-in redirect:", redirectError);
    });

    return () => subscription.remove();
  }, []);

  // Uses the shared Next.js /mobile-auth page so the Web Google OAuth Client ID
  // works in both Expo Go (exp://...) and standalone APK (usly://...) without custom scheme errors.
  const handleGoogleSignIn = async () => {
    setError("");
    setLoading(true);
    let state: string | null = null;
    try {
      const baseUrl = await setApiBaseUrl(serverUrl);
      state = Crypto.randomUUID();
      const redirect = new URL(
        AuthSession.makeRedirectUri({ scheme: "usly", path: "auth" })
      );
      redirect.searchParams.set("state", state);
      const returnUrl = redirect.toString();
      await AsyncStorage.setItem(GOOGLE_AUTH_STATE_KEY, state);
      const authUrl = `${baseUrl}/mobile-auth?redirect=${encodeURIComponent(returnUrl)}`;

      const result = await WebBrowser.openAuthSessionAsync(authUrl, returnUrl);
      if (result.type === "success" && result.url) {
        const handled = await handleGoogleRedirectUrl(result.url);
        if (handled || handledGoogleStatesRef.current.has(state)) return;
      }
      if (!handledGoogleStatesRef.current.has(state)) {
        setError("Google Sign-In was cancelled or failed. You can use email sign-in below.");
      }
    } catch (err: any) {
      setError(
        err?.message ||
          "Could not open Google Sign-In. Check your Shared Backend URL below."
      );
    } finally {
      if (state && !handledGoogleStatesRef.current.has(state)) {
        await AsyncStorage.removeItem(GOOGLE_AUTH_STATE_KEY);
      }
      setLoading(false);
    }
  };

  const handleEmailLogin = () => {
    completeLogin(email, name);
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.logoRow}>
          <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.logoOuter}>
            <View style={styles.logoInner}>
              <Heart size={22} color={USLY_COLORS.pink} fill={USLY_COLORS.pink} />
            </View>
          </LinearGradient>
          <Text style={styles.brand}>Usly</Text>
        </View>

        <View style={styles.pill}>
          <Sparkles size={13} color={USLY_COLORS.pink} />
          <Text style={styles.pillText}>Private 1-on-1 Chat & HD Video Calling</Text>
        </View>

        <Text style={styles.heading}>
          Sign In to Usly{"\n"}
          <Text style={styles.headingAccent}>In Real-Time HD.</Text>
        </Text>

        <View style={styles.card}>
          {/* 1. Continue with Google (same as Web) */}
          <TouchableOpacity
            onPress={handleGoogleSignIn}
            disabled={loading}
            activeOpacity={0.88}
            style={styles.googleBtn}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24">
              <Path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <Path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <Path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <Path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </Svg>
            <Text style={styles.googleBtnText}>Continue with Google</Text>
          </TouchableOpacity>

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or with email</Text>
            <View style={styles.dividerLine} />
          </View>

          {/* 2. Email + Avatar Login (same as Web) */}
          <Text style={styles.label}>Choose Cute Avatar</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.avatarRow}
          >
            {QUICK_AVATARS.map((item) => {
              const active = selectedAvatar === item.url;
              return (
                <TouchableOpacity
                  key={item.name}
                  onPress={() => setSelectedAvatar(item.url)}
                  style={[styles.avatarWrap, active && styles.avatarActive]}
                >
                  <Image source={{ uri: item.url }} style={styles.avatar} />
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={styles.label}>Email Address</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor="#71717A"
            keyboardType="email-address"
            autoCapitalize="none"
            style={styles.input}
          />

          <Text style={styles.label}>Display Name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Your name"
            placeholderTextColor="#71717A"
            style={styles.input}
          />

          <TouchableOpacity
            onPress={() => setShowServerConfig((v) => !v)}
            style={styles.serverToggle}
          >
            <Server size={14} color="#A1A1AA" />
            <Text style={styles.serverToggleText}>
              {showServerConfig ? "Hide Backend URL" : "Configure Shared Backend URL"}
            </Text>
          </TouchableOpacity>

          {showServerConfig && (
            <TextInput
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="https://your-usly-app.vercel.app"
              placeholderTextColor="#71717A"
              autoCapitalize="none"
              style={styles.input}
            />
          )}

          {!!error && <Text style={styles.error}>{error}</Text>}

          <TouchableOpacity onPress={handleEmailLogin} disabled={loading} activeOpacity={0.88}>
            <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.cta}>
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Text style={styles.ctaText}>Start Chatting</Text>
                  <ArrowRight size={18} color="#FFFFFF" />
                </>
              )}
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: USLY_COLORS.dark,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 20,
    paddingTop: 48,
  },
  logoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 14,
  },
  logoOuter: {
    width: 44,
    height: 44,
    borderRadius: 15,
    padding: 2,
  },
  logoInner: {
    flex: 1,
    backgroundColor: USLY_COLORS.dark,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  brand: {
    color: "#FFFFFF",
    fontSize: 26,
    fontWeight: "900",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "rgba(255, 75, 114, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(255, 75, 114, 0.38)",
    marginBottom: 10,
  },
  pillText: {
    color: "#FBCFE8",
    fontSize: 11,
    fontWeight: "700",
  },
  heading: {
    color: "#FFFFFF",
    fontSize: 28,
    fontWeight: "900",
    lineHeight: 34,
    marginBottom: 18,
  },
  headingAccent: {
    color: USLY_COLORS.pink,
  },
  card: {
    backgroundColor: USLY_COLORS.card,
    borderRadius: 26,
    padding: 18,
    borderWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  googleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  googleBtnText: {
    color: "#18181B",
    fontSize: 14,
    fontWeight: "800",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginVertical: 14,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  dividerText: {
    color: "#A1A1AA",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  label: {
    color: "#D4D4D8",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 10,
    marginBottom: 6,
  },
  avatarRow: {
    flexDirection: "row",
    marginBottom: 4,
  },
  avatarWrap: {
    padding: 3,
    borderRadius: 28,
    marginRight: 10,
    borderWidth: 2,
    borderColor: "transparent",
  },
  avatarActive: {
    borderColor: USLY_COLORS.pink,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  input: {
    backgroundColor: USLY_COLORS.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "#FFFFFF",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  serverToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 12,
    marginBottom: 4,
  },
  serverToggleText: {
    color: "#A1A1AA",
    fontSize: 12,
    fontWeight: "600",
  },
  error: {
    color: "#FB7185",
    fontSize: 12,
    marginTop: 10,
    fontWeight: "600",
  },
  cta: {
    marginTop: 16,
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  ctaText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
});
