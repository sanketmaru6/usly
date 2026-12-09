import React, { useEffect, useRef } from "react";
import { Animated, Image, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { X } from "lucide-react-native";
import { ToastNotification } from "../types";
import { USLY_COLORS } from "../constants/config";

interface Props {
  toast: ToastNotification | null;
  onDismiss: () => void;
  onPress: (toast: ToastNotification) => void;
}

export default function NotificationToast({ toast, onDismiss, onPress }: Props) {
  const translateY = useRef(new Animated.Value(-120)).current;

  useEffect(() => {
    if (toast) {
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        tension: 60,
        friction: 10,
      }).start();
      const timer = setTimeout(() => {
        onDismiss();
      }, 4200);
      return () => clearTimeout(timer);
    } else {
      Animated.timing(translateY, {
        toValue: -120,
        duration: 200,
        useNativeDriver: true,
      }).start();
    }
  }, [toast, translateY, onDismiss]);

  if (!toast) return null;

  return (
    <Animated.View style={[styles.container, { transform: [{ translateY }] }]}>
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => onPress(toast)}
        style={styles.card}
      >
        <Image source={{ uri: toast.senderAvatar }} style={styles.avatar} />
        <View style={styles.content}>
          <Text style={styles.sender} numberOfLines={1}>
            {toast.senderName}
          </Text>
          <Text style={styles.message} numberOfLines={1}>
            {toast.type === "voice"
              ? "🎤 Sent a voice message"
              : toast.type === "image"
              ? "📷 Sent a photo"
              : toast.content}
          </Text>
        </View>
        <TouchableOpacity onPress={onDismiss} style={styles.closeBtn}>
          <X size={16} color="#A1A1AA" />
        </TouchableOpacity>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 48,
    left: 14,
    right: 14,
    zIndex: 100,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1B0D2E",
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: USLY_COLORS.border,
    shadowColor: "#FF4B72",
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 10,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginRight: 12,
    backgroundColor: "#2A1545",
  },
  content: {
    flex: 1,
  },
  sender: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  message: {
    color: "#D4D4D8",
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
});
