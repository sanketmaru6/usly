import React, { useEffect, useRef } from "react";
import { Animated, Image, Modal, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Phone, PhoneOff, Video } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { CallSignalData } from "../types";
import { USLY_COLORS } from "../constants/config";

interface Props {
  incomingCall: CallSignalData | null;
  onAccept: (call: CallSignalData) => void;
  onDecline: (call: CallSignalData) => void;
}

export default function IncomingCallModal({ incomingCall, onAccept, onDecline }: Props) {
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!incomingCall) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.18, duration: 700, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [incomingCall, pulseAnim]);

  if (!incomingCall) return null;

  const isVideo = incomingCall.type === "video";
  const avatarUrl =
    incomingCall.callerAvatar ||
    `https://api.dicebear.com/7.x/big-ears/png?seed=${incomingCall.callerUsername}`;

  return (
    <Modal visible={!!incomingCall} animationType="fade" statusBarTranslucent>
      <LinearGradient colors={["#130520", "#090410", "#1E092C"]} style={styles.container}>
        <View style={styles.topBadge}>
          {isVideo ? <Video size={16} color={USLY_COLORS.pink} /> : <Phone size={16} color={USLY_COLORS.pink} />}
          <Text style={styles.badgeText}>
            {isVideo ? "Incoming HD Video Call" : "Incoming Voice Call"}
          </Text>
        </View>

        <View style={styles.center}>
          <Animated.View style={[styles.pulseRing, { transform: [{ scale: pulseAnim }] }]} />
          <Image source={{ uri: avatarUrl }} style={styles.avatar} />
          <Text style={styles.name}>{incomingCall.callerName}</Text>
          <Text style={styles.username}>@{incomingCall.callerUsername}</Text>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            onPress={() => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
              onDecline(incomingCall);
            }}
            style={styles.actionWrap}
          >
            <View style={[styles.circleBtn, styles.declineBtn]}>
              <PhoneOff size={28} color="#FFFFFF" />
            </View>
            <Text style={styles.actionLabel}>Decline</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              onAccept(incomingCall);
            }}
            style={styles.actionWrap}
          >
            <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.circleBtn}>
              {isVideo ? <Video size={28} color="#FFFFFF" /> : <Phone size={28} color="#FFFFFF" />}
            </LinearGradient>
            <Text style={styles.actionLabel}>Accept</Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 72,
    paddingHorizontal: 24,
  },
  topBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "rgba(255, 75, 114, 0.14)",
    borderWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  badgeText: {
    color: "#FBCFE8",
    fontSize: 13,
    fontWeight: "700",
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
  },
  pulseRing: {
    position: "absolute",
    width: 170,
    height: 170,
    borderRadius: 85,
    borderWidth: 2,
    borderColor: "rgba(255, 75, 114, 0.45)",
    backgroundColor: "rgba(255, 75, 114, 0.08)",
  },
  avatar: {
    width: 130,
    height: 130,
    borderRadius: 65,
    borderWidth: 3,
    borderColor: USLY_COLORS.pink,
    backgroundColor: "#1D0F33",
  },
  name: {
    color: "#FFFFFF",
    fontSize: 28,
    fontWeight: "800",
    marginTop: 24,
  },
  username: {
    color: "#A1A1AA",
    fontSize: 15,
    marginTop: 4,
  },
  actions: {
    flexDirection: "row",
    width: "100%",
    justifyContent: "space-around",
    alignItems: "center",
  },
  actionWrap: {
    alignItems: "center",
    gap: 10,
  },
  circleBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#FF4B72",
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  declineBtn: {
    backgroundColor: "#EF4444",
    shadowColor: "#EF4444",
  },
  actionLabel: {
    color: "#E4E4E7",
    fontSize: 14,
    fontWeight: "700",
  },
});
