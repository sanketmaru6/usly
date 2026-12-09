import React, { useState } from "react";
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { X } from "lucide-react-native";
import { QUICK_AVATARS, USLY_COLORS, getApiBaseUrl, setApiBaseUrl } from "../constants/config";
import { UserProfile } from "../types";

interface Props {
  visible: boolean;
  profile: UserProfile;
  onSave: (updated: UserProfile) => Promise<void>;
  onClose: () => void;
}

export default function ProfileEditModal({ visible, profile, onSave, onClose }: Props) {
  const [name, setName] = useState(profile.name);
  const [mood, setMood] = useState(profile.mood || "In love 🥰");
  const [avatar, setAvatar] = useState(profile.avatar);
  const [serverUrl, setServerUrl] = useState(getApiBaseUrl());
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await setApiBaseUrl(serverUrl);
      await onSave({
        ...profile,
        name: name.trim() || profile.name,
        mood: mood.trim() || "In love 🥰",
        avatar,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Edit Profile & Server</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color="#D4D4D8" />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={styles.label}>Display Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              placeholderTextColor="#71717A"
              style={styles.input}
            />

            <Text style={styles.label}>Mood Status</Text>
            <TextInput
              value={mood}
              onChangeText={setMood}
              placeholder="e.g. Missing you ❤️"
              placeholderTextColor="#71717A"
              style={styles.input}
            />

            <Text style={styles.label}>Choose Avatar</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.avatarRow}>
              {QUICK_AVATARS.map((item) => {
                const selected = avatar === item.url;
                return (
                  <TouchableOpacity
                    key={item.name}
                    onPress={() => setAvatar(item.url)}
                    style={[styles.avatarWrap, selected && styles.avatarSelected]}
                  >
                    <Image source={{ uri: item.url }} style={styles.avatarImg} />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <Text style={styles.label}>Backend Server URL (Shared with Web)</Text>
            <TextInput
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://10.0.2.2:3000"
              placeholderTextColor="#71717A"
              autoCapitalize="none"
              style={styles.input}
            />

            <TouchableOpacity onPress={handleSave} disabled={saving} activeOpacity={0.85}>
              <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.saveBtn}>
                <Text style={styles.saveText}>{saving ? "Saving..." : "Save Changes"}</Text>
              </LinearGradient>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.76)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: USLY_COLORS.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 20,
    maxHeight: "82%",
    borderTopWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "800",
  },
  closeBtn: {
    padding: 6,
  },
  label: {
    color: "#D4D4D8",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 12,
    marginBottom: 6,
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
  avatarRow: {
    flexDirection: "row",
    marginVertical: 6,
  },
  avatarWrap: {
    padding: 4,
    borderRadius: 28,
    marginRight: 10,
    borderWidth: 2,
    borderColor: "transparent",
  },
  avatarSelected: {
    borderColor: USLY_COLORS.pink,
  },
  avatarImg: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  saveBtn: {
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 20,
    marginBottom: 10,
  },
  saveText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
});
