import React, { useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import * as Haptics from "expo-haptics";
import {
  ArrowLeft,
  Heart,
  Image as ImageIcon,
  Mic,
  Palette,
  Phone,
  Play,
  Send,
  Smile,
  Square,
  Video,
} from "lucide-react-native";
import { CHAT_THEMES } from "../constants/themes";
import { getPingOptionFromContent, PingOption } from "../constants/lovePings";
import { ChatThemeId, MessageItem, UserContact, UserProfile } from "../types";
import HeartEffect from "../components/HeartEffect";

interface Props {
  profile: UserProfile;
  partner: UserContact;
  messages: MessageItem[];
  themeId: ChatThemeId;
  heartTrigger: number;
  onBack: () => void;
  onOpenThemePicker: () => void;
  onOpenPingPicker: () => void;
  onStartCall: (type: "audio" | "video") => void;
  onSendMessage: (
    type: MessageItem["type"],
    content: string,
    audioDuration?: number
  ) => Promise<void>;
  onReactMessage: (messageId: string, emoji: string) => void;
}

const STICKERS = ["❤️", "🥰", "😘", "🫂", "💖", "🌹", "✨", "🔥", "🥺", "💋"];
const QUICK_REACTIONS = ["❤️", "🥰", "😂", "🔥", "😘", "🥺"];

export default function ChatRoomScreen({
  profile,
  partner,
  messages,
  themeId,
  heartTrigger,
  onBack,
  onOpenThemePicker,
  onOpenPingPicker,
  onStartCall,
  onSendMessage,
  onReactMessage,
}: Props) {
  const theme = CHAT_THEMES[themeId];
  const [text, setText] = useState("");
  const [showStickers, setShowStickers] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordStartMs, setRecordStartMs] = useState<number>(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const listRef = useRef<FlatList>(null);

  const sendMessage = async (
    type: MessageItem["type"],
    content: string,
    audioDuration?: number
  ) => {
    try {
      await onSendMessage(type, content, audioDuration);
      return true;
    } catch (error: any) {
      Alert.alert("Message not sent", error?.message || "Please try again.");
      return false;
    }
  };

  const handleSendText = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (await sendMessage("text", trimmed)) {
      setText("");
      setShowStickers(false);
    }
  };

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      base64: true,
      quality: 0.45,
    });

    if (!result.canceled && result.assets[0]?.base64) {
      const mime = result.assets[0].mimeType || "image/jpeg";
      await sendMessage("image", `data:${mime};base64,${result.assets[0].base64}`);
    }
  };

  const toggleRecording = async () => {
    if (isRecording) {
      try {
        await audioRecorder.stop();
        const uri = audioRecorder.uri;
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartMs) / 1000));
        setIsRecording(false);
        if (uri) {
          const resp = await fetch(uri);
          const blob = await resp.blob();
          const reader = new FileReader();
          reader.onloadend = async () => {
            if (typeof reader.result === "string") {
              await sendMessage("voice", reader.result, durationSec);
            }
          };
          reader.readAsDataURL(blob);
        }
      } catch {
        setIsRecording(false);
      }
      return;
    }

    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) return;
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setRecordStartMs(Date.now());
      setIsRecording(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch {}
  };

  const playVoice = async (msg: MessageItem) => {
    try {
      if (playerRef.current) {
        playerRef.current.remove();
        playerRef.current = null;
      }
      if (playingId === msg.id) {
        setPlayingId(null);
        return;
      }
      setPlayingId(msg.id);
      const player = createAudioPlayer(msg.content);
      playerRef.current = player;
      player.addListener("playbackStatusUpdate", (st) => {
        if (st.didJustFinish) {
          setPlayingId(null);
        }
      });
      player.play();
    } catch {
      setPlayingId(null);
    }
  };

  const renderMessage = ({ item }: { item: MessageItem }) => {
    const isMe = item.senderUsername?.toLowerCase() === profile.username.toLowerCase();

    return (
      <View style={[styles.msgRow, isMe ? styles.msgRight : styles.msgLeft]}>
        <TouchableOpacity
          activeOpacity={0.9}
          onLongPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            setReactingMessageId((prev) => (prev === item.id ? null : item.id));
          }}
        >
          {item.type === "love_ping" ? (
            (() => {
              const ping: PingOption = getPingOptionFromContent(item.content);
              return (
                <LinearGradient
                  colors={ping.gradientColors}
                  style={styles.pingBubble}
                >
                  <Text style={styles.pingTitle}>
                    {ping.icon} {ping.title} Ping
                  </Text>
                  <Text style={styles.pingBody}>{item.content}</Text>
                </LinearGradient>
              );
            })()
          ) : item.type === "sticker" ? (
            <Text style={styles.stickerMsg}>{item.content}</Text>
          ) : item.type === "image" ? (
            <Image source={{ uri: item.content }} style={styles.imageMsg} />
          ) : item.type === "voice" ? (
            <TouchableOpacity onPress={() => playVoice(item)}>
              <LinearGradient
                colors={isMe ? theme.sentGradient : [theme.partnerBg, theme.partnerBg]}
                style={[
                  styles.bubble,
                  styles.voiceBubble,
                  !isMe && { borderWidth: 1, borderColor: theme.partnerBorder },
                ]}
              >
                <Play size={16} color="#FFFFFF" />
                <Text style={styles.msgText}>
                  {playingId === item.id ? "Playing..." : "Voice Note"} (
                  {item.audioDuration || 2}s)
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          ) : isMe ? (
            <LinearGradient
              colors={theme.sentGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.bubble}
            >
              <Text style={styles.msgText}>{item.content}</Text>
            </LinearGradient>
          ) : (
            <View
              style={[
                styles.bubble,
                {
                  backgroundColor: theme.partnerBg,
                  borderWidth: 1,
                  borderColor: theme.partnerBorder,
                },
              ]}
            >
              <Text style={styles.msgText}>{item.content}</Text>
            </View>
          )}
        </TouchableOpacity>

        {item.reactions && item.reactions.length > 0 && (
          <View style={styles.reactionsRow}>
            {item.reactions.map((r, idx) => (
              <Text key={`${r.user}-${idx}`} style={styles.reactionChip}>
                {r.emoji}
              </Text>
            ))}
          </View>
        )}

        {reactingMessageId === item.id && (
          <View style={styles.reactionPicker}>
            {QUICK_REACTIONS.map((emoji) => (
              <TouchableOpacity
                key={emoji}
                onPress={() => {
                  onReactMessage(item.id, emoji);
                  setReactingMessageId(null);
                }}
              >
                <Text style={styles.reactionOption}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.chatBg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Top Bar */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={20} color="#FFFFFF" />
        </TouchableOpacity>

        <Image source={{ uri: partner.avatar }} style={styles.partnerAvatar} />
        <View style={styles.partnerMeta}>
          <Text style={styles.partnerName} numberOfLines={1}>
            {partner.name}
          </Text>
          <Text style={styles.partnerSub} numberOfLines={1}>
            @{partner.username} • {partner.mood || "Online"}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity onPress={() => onStartCall("audio")} style={styles.actionBtn}>
            <Phone size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onStartCall("video")}
            style={[styles.actionBtn, { backgroundColor: theme.accentColor }]}
          >
            <Video size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity onPress={onOpenThemePicker} style={styles.actionBtn}>
            <Palette size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Messages */}
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessage}
        contentContainerStyle={styles.listContent}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
      />

      {/* Sticker Tray */}
      {showStickers && (
        <View style={styles.stickerTray}>
          {STICKERS.map((s) => (
            <TouchableOpacity
              key={s}
              onPress={() => {
                setShowStickers(false);
                void sendMessage("sticker", s);
              }}
              style={styles.stickerItem}
            >
              <Text style={styles.stickerEmoji}>{s}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Input Bar */}
      <View style={styles.inputBar}>
        <TouchableOpacity onPress={onOpenPingPicker} style={styles.toolBtn}>
          <Heart size={19} color="#FF4B72" fill="#FF4B72" />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setShowStickers((v) => !v)}
          style={styles.toolBtn}
        >
          <Smile size={19} color="#D4D4D8" />
        </TouchableOpacity>
        <TouchableOpacity onPress={handlePickImage} style={styles.toolBtn}>
          <ImageIcon size={19} color="#D4D4D8" />
        </TouchableOpacity>

        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Message..."
          placeholderTextColor="#71717A"
          style={styles.input}
          onSubmitEditing={handleSendText}
        />

        {text.trim().length > 0 ? (
          <TouchableOpacity onPress={handleSendText}>
            <LinearGradient colors={theme.sentGradient} style={styles.sendBtn}>
              <Send size={17} color="#FFFFFF" />
            </LinearGradient>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={toggleRecording}>
            <View
              style={[
                styles.sendBtn,
                { backgroundColor: isRecording ? "#EF4444" : theme.accentColor },
              ]}
            >
              {isRecording ? (
                <Square size={16} color="#FFFFFF" />
              ) : (
                <Mic size={18} color="#FFFFFF" />
              )}
            </View>
          </TouchableOpacity>
        )}
      </View>

      <HeartEffect trigger={heartTrigger} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingTop: 44,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  backBtn: {
    padding: 8,
    marginRight: 4,
  },
  partnerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    marginRight: 10,
  },
  partnerMeta: {
    flex: 1,
  },
  partnerName: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
  partnerSub: {
    color: "#A1A1AA",
    fontSize: 11,
  },
  headerActions: {
    flexDirection: "row",
    gap: 8,
  },
  actionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 10,
  },
  msgRow: {
    maxWidth: "80%",
  },
  msgLeft: {
    alignSelf: "flex-start",
  },
  msgRight: {
    alignSelf: "flex-end",
    alignItems: "flex-end",
  },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
  },
  voiceBubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  msgText: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 19,
  },
  pingBubble: {
    padding: 14,
    borderRadius: 20,
  },
  pingTitle: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 4,
  },
  pingBody: {
    color: "#FDF2F8",
    fontSize: 13,
  },
  stickerMsg: {
    fontSize: 48,
  },
  imageMsg: {
    width: 210,
    height: 210,
    borderRadius: 18,
  },
  reactionsRow: {
    flexDirection: "row",
    gap: 4,
    marginTop: 4,
    backgroundColor: "rgba(20, 10, 36, 0.9)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  reactionChip: {
    fontSize: 13,
  },
  reactionPicker: {
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
    backgroundColor: "#1D0F33",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  reactionOption: {
    fontSize: 18,
  },
  stickerTray: {
    flexDirection: "row",
    flexWrap: "wrap",
    padding: 10,
    gap: 10,
    backgroundColor: "#140A24",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  stickerItem: {
    padding: 6,
  },
  stickerEmoji: {
    fontSize: 28,
  },
  inputBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    paddingBottom: Platform.OS === "ios" ? 26 : 12,
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(9, 4, 16, 0.92)",
  },
  toolBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    backgroundColor: "#1D0F33",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    color: "#FFFFFF",
    fontSize: 14,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
});
