import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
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
  Forward,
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
  forwardTargets: UserContact[];
  onForwardMessages: (message: MessageItem, receivers: UserContact[]) => Promise<void>;
}

const STICKERS = ["❤️", "🥰", "😘", "🫂", "💖", "🌹", "✨", "🔥", "🥺", "💋"];
const QUICK_REACTIONS = ["❤️", "🥰", "😂", "🔥", "😘", "🥺"];

function formatMsgTime(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function readUriAsDataUrl(uri: string): Promise<string> {
  return fetch(uri)
    .then((response) => response.blob())
    .then(
      (blob) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") {
              resolve(reader.result);
            } else {
              reject(new Error("Could not prepare the voice note."));
            }
          };
          reader.onerror = () => reject(new Error("Could not read the voice note."));
          reader.readAsDataURL(blob);
        })
    );
}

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
  forwardTargets,
  onForwardMessages,
}: Props) {
  const theme = CHAT_THEMES[themeId];
  const [text, setText] = useState("");
  const [showStickers, setShowStickers] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [forwardMessage, setForwardMessage] = useState<MessageItem | null>(null);
  const [selectedForwardUsernames, setSelectedForwardUsernames] = useState<string[]>([]);
  const [forwardSearch, setForwardSearch] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordStartMs, setRecordStartMs] = useState<number>(0);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const invertedMessages = React.useMemo(() => [...messages].reverse(), [messages]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      setKeyboardHeight(e.endCoordinates?.height || 0);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - recordStartMs) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecording, recordStartMs]);

  useEffect(
    () => () => {
      playerRef.current?.remove();
      playerRef.current = null;
    },
    []
  );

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

  const handleSendText = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    setShowStickers(false);
    void sendMessage("text", trimmed);
  };

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      base64: true,
      quality: 0.25,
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
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (uri) {
          const audioDataUrl = await readUriAsDataUrl(uri);
          await sendMessage("voice", audioDataUrl, durationSec);
        } else {
          Alert.alert("Voice note unavailable", "The recording could not be saved. Please try again.");
        }
      } catch (error) {
        setIsRecording(false);
        Alert.alert(
          "Recording failed",
          error instanceof Error ? error.message : "Please try recording again."
        );
      }
      return;
    }

    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Microphone access needed", "Allow microphone access to record a voice note.");
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setRecordStartMs(Date.now());
      setRecordingSeconds(0);
      setIsRecording(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (error) {
      Alert.alert(
        "Could not start recording",
        error instanceof Error ? error.message : "Please try again."
      );
    }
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
      Alert.alert("Playback failed", "This voice note could not be played.");
    }
  };

  const toggleForwardTarget = (username: string) => {
    const key = username.toLowerCase();
    setSelectedForwardUsernames((prev) =>
      prev.includes(key) ? prev.filter((u) => u !== key) : [...prev, key]
    );
  };

  const handleConfirmForward = async () => {
    if (!forwardMessage || selectedForwardUsernames.length === 0) return;
    const msgToForward = forwardMessage;
    const targets = forwardTargets.filter((t) =>
      selectedForwardUsernames.includes(t.username.toLowerCase())
    );
    setForwardMessage(null);
    setSelectedForwardUsernames([]);
    setForwardSearch("");
    if (targets.length === 0) return;
    try {
      await onForwardMessages(msgToForward, targets);
    } catch (error) {
      Alert.alert(
        "Forward failed",
        error instanceof Error ? error.message : "Please try again."
      );
    }
  };

  const renderMessage = ({ item }: { item: MessageItem }) => {
    const isMe = item.senderUsername?.toLowerCase() === profile.username.toLowerCase();

    return (
      <View style={[styles.msgRow, isMe ? styles.msgRight : styles.msgLeft]}>
        {item.isForwarded && (
          <View style={[styles.forwardedRow, isMe ? styles.msgMetaRight : styles.msgMetaLeft]}>
            <Forward size={11} color="#A1A1AA" />
            <Text style={styles.forwardedLabel}>Forwarded</Text>
          </View>
        )}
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
            <View style={styles.imageWrap}>
              <Image source={{ uri: item.content }} style={styles.imageMsg} />
              {item.pending && typeof item.progress === "number" && item.progress < 100 && (
                <View style={styles.mediaProgressOverlay}>
                  <Text style={styles.mediaProgressText}>{item.progress}%</Text>
                  <View style={styles.mediaProgressTrack}>
                    <View
                      style={[
                        styles.mediaProgressFill,
                        { width: `${item.progress}%` },
                      ]}
                    />
                  </View>
                </View>
              )}
            </View>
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
                  {item.pending && typeof item.progress === "number" && item.progress < 100
                    ? `Sending ${item.progress}%`
                    : `${playingId === item.id ? "Playing..." : "Voice Note"} (${item.audioDuration || 2}s)`}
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

        <View style={[styles.msgMetaRow, isMe ? styles.msgMetaRight : styles.msgMetaLeft]}>
          <Text style={styles.msgTime}>{formatMsgTime(item.createdAt)}</Text>
          {isMe && (
            <Text
              style={[
                styles.msgTick,
                item.failed
                  ? { color: "#EF4444" }
                  : item.isRead
                  ? { color: "#38BDF8" }
                  : { color: "#A1A1AA" },
              ]}
            >
              {item.failed ? "!" : item.pending ? "·" : item.isRead ? "✓✓" : "✓"}
            </Text>
          )}
        </View>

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
            <TouchableOpacity
              onPress={() => {
                setReactingMessageId(null);
                setForwardMessage(item);
              }}
              style={styles.forwardAction}
              accessibilityLabel="Forward message"
            >
              <Forward size={15} color="#FFFFFF" />
              <Text style={styles.forwardActionText}>Forward</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={[
        styles.root,
        { backgroundColor: theme.chatBg },
        Platform.OS === "android" && keyboardHeight > 0
          ? { paddingBottom: keyboardHeight }
          : null,
      ]}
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
          <TouchableOpacity
            onPress={() => onStartCall("audio")}
            style={styles.actionBtn}
            accessibilityLabel="Start audio call"
          >
            <Phone size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onStartCall("video")}
            style={styles.actionBtn}
            accessibilityLabel="Start video call"
          >
            <Video size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity onPress={onOpenThemePicker} style={styles.actionBtn}>
            <Palette size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Messages (WhatsApp-style inverted list: opens at bottom instantly, zero scroll lag) */}
      <FlatList
        inverted
        data={invertedMessages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessage}
        contentContainerStyle={styles.listContent}
        initialNumToRender={16}
        maxToRenderPerBatch={10}
        updateCellsBatchingPeriod={30}
        windowSize={7}
        removeClippedSubviews={Platform.OS === "android"}
        keyboardShouldPersistTaps="handled"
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
          blurOnSubmit={false}
          returnKeyType="send"
          onSubmitEditing={handleSendText}
        />

        {text.trim().length > 0 ? (
          <TouchableOpacity onPress={handleSendText}>
            <LinearGradient colors={theme.sentGradient} style={styles.sendBtn}>
              <Send size={17} color="#FFFFFF" />
            </LinearGradient>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            onPress={toggleRecording}
            style={isRecording ? styles.recordingButton : undefined}
            accessibilityLabel={isRecording ? "Stop and send voice note" : "Record voice note"}
          >
            <View
              style={[
                styles.sendBtn,
                { backgroundColor: isRecording ? "#EF4444" : theme.accentColor },
              ]}
            >
              {isRecording ? <Square size={16} color="#FFFFFF" /> : <Mic size={18} color="#FFFFFF" />}
            </View>
            {isRecording && (
              <Text style={styles.recordingLabel}>
                Recording {recordingSeconds}s · Tap to send
              </Text>
            )}
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={forwardMessage !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setForwardMessage(null);
          setSelectedForwardUsernames([]);
          setForwardSearch("");
        }}
      >
        <View style={styles.forwardBackdrop}>
          <View style={styles.forwardSheet}>
            <View style={styles.forwardHeader}>
              <Text style={styles.forwardTitle}>Forward to</Text>
              <TouchableOpacity
                onPress={() => {
                  setForwardMessage(null);
                  setSelectedForwardUsernames([]);
                  setForwardSearch("");
                }}
                accessibilityLabel="Close forward list"
              >
                <Text style={styles.forwardClose}>×</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              value={forwardSearch}
              onChangeText={setForwardSearch}
              placeholder="Search chats..."
              placeholderTextColor="#71717A"
              style={styles.forwardSearchInput}
              autoCapitalize="none"
            />
            {(() => {
              const q = forwardSearch.trim().toLowerCase();
              const available = forwardTargets.filter((target) => {
                if (target.username.toLowerCase() === partner.username.toLowerCase()) return false;
                if (!q) return true;
                return (
                  target.name.toLowerCase().includes(q) ||
                  target.username.toLowerCase().includes(q)
                );
              });
              if (available.length === 0) {
                return (
                  <Text style={styles.forwardEmpty}>
                    {q ? "No matching chats found." : "Start another chat before forwarding this message."}
                  </Text>
                );
              }
              return (
                <>
                  <FlatList
                    data={available}
                    keyExtractor={(target) => target.username}
                    keyboardShouldPersistTaps="handled"
                    renderItem={({ item: target }) => {
                      const selected = selectedForwardUsernames.includes(
                        target.username.toLowerCase()
                      );
                      return (
                        <TouchableOpacity
                          style={[
                            styles.forwardTarget,
                            selected && styles.forwardTargetSelected,
                          ]}
                          onPress={() => toggleForwardTarget(target.username)}
                        >
                          <Image source={{ uri: target.avatar }} style={styles.forwardAvatar} />
                          <View style={styles.forwardTargetInfo}>
                            <Text style={styles.forwardTargetName} numberOfLines={1}>
                              {target.name}
                            </Text>
                            <Text style={styles.forwardTargetUsername} numberOfLines={1}>
                              @{target.username}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.forwardCheck,
                              selected && {
                                backgroundColor: "#FF4B72",
                                borderColor: "#FF4B72",
                              },
                            ]}
                          >
                            {selected && <Text style={styles.forwardCheckMark}>✓</Text>}
                          </View>
                        </TouchableOpacity>
                      );
                    }}
                  />
                  {selectedForwardUsernames.length > 0 && (
                    <TouchableOpacity
                      onPress={() => void handleConfirmForward()}
                      activeOpacity={0.88}
                      style={{ marginTop: 12 }}
                    >
                      <LinearGradient
                        colors={theme.sentGradient}
                        style={styles.forwardSendBtn}
                      >
                        <Send size={16} color="#FFFFFF" />
                        <Text style={styles.forwardSendText}>
                          Forward to {selectedForwardUsernames.length}{" "}
                          {selectedForwardUsernames.length === 1 ? "chat" : "chats"}
                        </Text>
                      </LinearGradient>
                    </TouchableOpacity>
                  )}
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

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
  imageWrap: {
    position: "relative",
    borderRadius: 18,
    overflow: "hidden",
  },
  mediaProgressOverlay: {
    position: "absolute",
    inset: 0,
    backgroundColor: "rgba(9, 4, 16, 0.58)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    gap: 8,
  },
  mediaProgressText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "900",
  },
  mediaProgressTrack: {
    width: "100%",
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.22)",
    overflow: "hidden",
  },
  mediaProgressFill: {
    height: "100%",
    backgroundColor: "#FF4B72",
    borderRadius: 3,
  },
  imageMsg: {
    width: 210,
    height: 210,
    borderRadius: 18,
  },
  msgMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 3,
    paddingHorizontal: 4,
  },
  msgMetaRight: {
    justifyContent: "flex-end",
  },
  msgMetaLeft: {
    justifyContent: "flex-start",
  },
  msgTime: {
    color: "#71717A",
    fontSize: 10,
    fontWeight: "600",
  },
  msgTick: {
    fontSize: 11,
    fontWeight: "700",
  },
  forwardedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 3,
    paddingHorizontal: 4,
  },
  forwardedLabel: {
    color: "#A1A1AA",
    fontSize: 11,
    fontStyle: "italic",
    fontWeight: "600",
  },
  forwardSearchInput: {
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 12,
    color: "#FFFFFF",
    fontSize: 14,
    marginBottom: 10,
  },
  forwardTargetSelected: {
    backgroundColor: "rgba(255, 75, 114, 0.14)",
    borderRadius: 12,
  },
  forwardCheck: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "#71717A",
    alignItems: "center",
    justifyContent: "center",
  },
  forwardCheckMark: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  forwardSendBtn: {
    height: 44,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  forwardSendText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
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
    flexWrap: "wrap",
    alignItems: "center",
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
  forwardAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 3,
    paddingVertical: 4,
  },
  forwardActionText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  forwardBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  forwardSheet: {
    maxHeight: "70%",
    backgroundColor: "#140A24",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 24,
  },
  forwardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
  },
  forwardTitle: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "800",
  },
  forwardClose: {
    color: "#D4D4D8",
    fontSize: 28,
    lineHeight: 30,
    paddingHorizontal: 6,
  },
  forwardTarget: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  forwardAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    marginRight: 12,
  },
  forwardTargetInfo: {
    flex: 1,
  },
  forwardTargetName: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  forwardTargetUsername: {
    color: "#A1A1AA",
    fontSize: 12,
    marginTop: 2,
  },
  forwardingLabel: {
    color: "#F472B6",
    fontSize: 11,
    fontWeight: "700",
  },
  forwardEmpty: {
    color: "#A1A1AA",
    fontSize: 13,
    paddingVertical: 20,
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
  recordingButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  recordingLabel: {
    color: "#FCA5A5",
    fontSize: 11,
    fontWeight: "700",
  },
});
