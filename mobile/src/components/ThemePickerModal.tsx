import React from "react";
import { Modal, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Check, X } from "lucide-react-native";
import { CHAT_THEMES } from "../constants/themes";
import { ChatThemeId } from "../types";
import { USLY_COLORS } from "../constants/config";

interface Props {
  visible: boolean;
  currentThemeId: ChatThemeId;
  onSelect: (id: ChatThemeId) => void;
  onClose: () => void;
}

export default function ThemePickerModal({
  visible,
  currentThemeId,
  onSelect,
  onClose,
}: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Chat Theme</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color="#D4D4D8" />
            </TouchableOpacity>
          </View>
          <Text style={styles.subtitle}>
            Match your vibe across mobile & web
          </Text>

          <View style={styles.list}>
            {(Object.keys(CHAT_THEMES) as ChatThemeId[]).map((id) => {
              const theme = CHAT_THEMES[id];
              const active = id === currentThemeId;
              return (
                <TouchableOpacity
                  key={id}
                  onPress={() => {
                    onSelect(id);
                    onClose();
                  }}
                  style={[styles.item, active && styles.itemActive]}
                >
                  <LinearGradient
                    colors={theme.previewColors}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.swatch}
                  >
                    <Text style={styles.swatchIcon}>{theme.icon}</Text>
                  </LinearGradient>
                  <View style={styles.info}>
                    <Text style={styles.name}>{theme.name}</Text>
                    <Text style={styles.tagline}>{theme.tagline}</Text>
                  </View>
                  {active && (
                    <View style={styles.checkBadge}>
                      <Check size={14} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: USLY_COLORS.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 20,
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
    marginBottom: 16,
  },
  closeBtn: {
    padding: 6,
  },
  list: {
    gap: 12,
    marginBottom: 12,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 18,
    backgroundColor: USLY_COLORS.surface,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  itemActive: {
    borderColor: USLY_COLORS.pink,
    backgroundColor: "rgba(255, 75, 114, 0.12)",
  },
  swatch: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  swatchIcon: {
    fontSize: 20,
  },
  info: {
    flex: 1,
  },
  name: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  tagline: {
    color: "#A1A1AA",
    fontSize: 12,
    marginTop: 2,
  },
  checkBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: USLY_COLORS.pink,
    alignItems: "center",
    justifyContent: "center",
  },
});
