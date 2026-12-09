import React from "react";
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { X } from "lucide-react-native";
import { PING_OPTIONS, PingOption } from "../constants/lovePings";
import { USLY_COLORS } from "../constants/config";

interface Props {
  visible: boolean;
  onSelect: (ping: PingOption) => void;
  onClose: () => void;
}

export default function PingPickerModal({ visible, onSelect, onClose }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Send a Love Ping 💖</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color="#D4D4D8" />
            </TouchableOpacity>
          </View>
          <Text style={styles.subtitle}>
            Triggers instant haptic heartbeat & romantic alert
          </Text>

          <ScrollView contentContainerStyle={styles.grid}>
            {PING_OPTIONS.map((ping) => (
              <TouchableOpacity
                key={ping.id}
                activeOpacity={0.85}
                onPress={() => {
                  onSelect(ping);
                  onClose();
                }}
                style={[styles.card, { borderColor: ping.borderColor }]}
              >
                <LinearGradient
                  colors={ping.gradientColors}
                  style={styles.iconCircle}
                >
                  <Text style={styles.icon}>{ping.icon}</Text>
                </LinearGradient>
                <Text style={styles.cardTitle}>{ping.title}</Text>
                <Text style={styles.cardSub} numberOfLines={2}>
                  {ping.subtitle}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: USLY_COLORS.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 20,
    maxHeight: "75%",
    borderTopWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "800",
  },
  subtitle: {
    color: "#A1A1AA",
    fontSize: 12,
    marginTop: 4,
    marginBottom: 14,
  },
  closeBtn: {
    padding: 6,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 12,
    paddingBottom: 16,
  },
  card: {
    width: "48%",
    backgroundColor: USLY_COLORS.surface,
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  icon: {
    fontSize: 20,
  },
  cardTitle: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  cardSub: {
    color: "#A1A1AA",
    fontSize: 11,
    marginTop: 3,
  },
});
