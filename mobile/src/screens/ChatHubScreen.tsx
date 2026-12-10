import React, { useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  Check,
  Clock,
  Heart,
  LogOut,
  MessageCircle,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  Settings,
  User,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react-native";
import { USLY_COLORS } from "../constants/config";
import {
  CallHistoryItem,
  IncomingRequest,
  UserContact,
  UserProfile,
} from "../types";

type HubTab = "chats" | "requests" | "calls" | "search" | "profile";

interface Props {
  profile: UserProfile;
  streamConnected: boolean;
  conversations: UserContact[];
  requests: IncomingRequest[];
  callHistory: CallHistoryItem[];
  searchResults: UserContact[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenChat: (contact: UserContact) => void;
  onStartCall: (contact: UserContact, type: "audio" | "video") => void;
  onAcceptRequest: (req: IncomingRequest) => void;
  onDeclineRequest: (req: IncomingRequest) => void;
  onSendRequest: (target: UserContact) => void;
  onRefresh: () => Promise<void>;
  onOpenProfileEdit: () => void;
  onLogout: () => void;
}

function getRemainingTime48h(createdAt?: string) {
  if (!createdAt) return { text: "48h left", percent: 100 };
  const created = new Date(createdAt).getTime();
  const totalMs = 48 * 60 * 60 * 1000;
  const remainingMs = totalMs - (Date.now() - created);
  if (remainingMs <= 0) return { text: "Recent", percent: 12 };
  const hours = Math.floor(remainingMs / (1000 * 60 * 60));
  const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
  const percent = Math.max(8, Math.min(100, Math.round((remainingMs / totalMs) * 100)));
  return {
    text: hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`,
    percent,
  };
}

export default function ChatHubScreen({
  profile,
  streamConnected,
  conversations,
  requests,
  callHistory,
  searchResults,
  searchQuery,
  onSearchChange,
  onOpenChat,
  onStartCall,
  onAcceptRequest,
  onDeclineRequest,
  onSendRequest,
  onRefresh,
  onOpenProfileEdit,
  onLogout,
}: Props) {
  const [activeTab, setActiveTab] = useState<HubTab>("chats");
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const runRequestAction = async (
    action: () => void | Promise<void>,
    successMessage?: string
  ) => {
    try {
      await action();
      if (successMessage) Alert.alert("Usly", successMessage);
    } catch (error: any) {
      Alert.alert("Request failed", error?.message || "Please try again.");
    }
  };

  return (
    <View style={styles.root}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.profileRow}>
          <Image source={{ uri: profile.avatar }} style={styles.myAvatar} />
          <View>
            <View style={styles.nameRow}>
              <Text style={styles.myName}>{profile.name}</Text>
              <View
                style={[
                  styles.liveDot,
                  { backgroundColor: streamConnected ? "#22C55E" : "#F59E0B" },
                ]}
              />
            </View>
            <Text style={styles.myMood} numberOfLines={1}>
              @{profile.username} • {profile.mood || "In love 🥰"}
            </Text>
          </View>
        </View>
      </View>

      {/* Tab Content */}
      {activeTab === "chats" && (
        <FlatList
          data={conversations}
          keyExtractor={(item) => item.username}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={USLY_COLORS.pink} />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Heart size={36} color={USLY_COLORS.pink} />
              <Text style={styles.emptyTitle}>No Chats Yet</Text>
              <Text style={styles.emptySub}>
                Tap Search to find your partner and send a connection request!
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => onOpenChat(item)}
              style={styles.contactCard}
              activeOpacity={0.85}
            >
              <Image source={{ uri: item.avatar }} style={styles.contactAvatar} />
              <View style={styles.contactInfo}>
                <Text style={styles.contactName}>{item.name}</Text>
                <Text style={styles.contactLast} numberOfLines={1}>
                  {item.lastMessage || `@${item.username} • Tap to chat`}
                </Text>
              </View>
              <View style={styles.contactBtns}>
                <TouchableOpacity
                  onPress={() => onStartCall(item, "audio")}
                  style={styles.miniCallBtn}
                >
                  <Phone size={16} color="#E4E4E7" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => onStartCall(item, "video")}
                  style={styles.miniVideoBtn}
                >
                  <Video size={16} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          )}
        />
      )}

      {activeTab === "requests" && (
        <FlatList
          data={requests}
          keyExtractor={(item) => item.id || item.senderUsername}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={USLY_COLORS.pink} />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Users size={34} color="#A1A1AA" />
              <Text style={styles.emptyTitle}>No Pending Requests</Text>
              <Text style={styles.emptySub}>
                Incoming friend & couple requests appear here.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const timer = getRemainingTime48h(item.createdAt);
            return (
              <View style={styles.reqCard}>
                <View style={styles.reqTop}>
                  <Image source={{ uri: item.senderAvatar }} style={styles.contactAvatar} />
                  <View style={styles.contactInfo}>
                    <Text style={styles.contactName}>{item.senderName}</Text>
                    <Text style={styles.contactLast}>@{item.senderUsername}</Text>
                  </View>
                  <View style={styles.reqActions}>
                    <TouchableOpacity
                      onPress={() => runRequestAction(() => onDeclineRequest(item))}
                      style={styles.declineBtn}
                    >
                      <X size={16} color="#FB7185" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() =>
                        runRequestAction(() => onAcceptRequest(item), "You are connected.")
                      }
                    >
                      <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.acceptBtn}>
                        <Check size={16} color="#FFFFFF" />
                      </LinearGradient>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.timerRow}>
                  <Clock size={12} color="#A1A1AA" />
                  <Text style={styles.timerText}>{timer.text}</Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${timer.percent}%` }]} />
                  </View>
                </View>
              </View>
            );
          }}
        />
      )}

      {activeTab === "calls" && (
        <FlatList
          data={callHistory}
          keyExtractor={(item, idx) => item.callId || String(idx)}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={USLY_COLORS.pink} />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Phone size={34} color="#A1A1AA" />
              <Text style={styles.emptyTitle}>No Call History</Text>
              <Text style={styles.emptySub}>
                Your HD video and voice calls will show up here.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isOutgoing = item.callerUsername?.toLowerCase() === profile.username;
            const partnerUname = isOutgoing ? item.receiverUsername : item.callerUsername;
            const partnerName = isOutgoing
              ? item.receiverName || partnerUname
              : item.callerName || partnerUname;
            const isMissed = item.status === "missed" || item.status === "declined";
            return (
              <View style={styles.contactCard}>
                <View style={styles.callIconWrap}>
                  {isMissed ? (
                    <PhoneMissed size={18} color="#FB7185" />
                  ) : isOutgoing ? (
                    <PhoneOutgoing size={18} color="#22C55E" />
                  ) : (
                    <PhoneIncoming size={18} color="#38BDF8" />
                  )}
                </View>
                <View style={styles.contactInfo}>
                  <Text style={styles.contactName}>{partnerName}</Text>
                  <Text style={styles.contactLast}>
                    {item.type === "video" ? "HD Video" : "Voice"} • {item.status}
                    {item.durationSeconds ? ` • ${item.durationSeconds}s` : ""}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() =>
                    onStartCall(
                      {
                        username: partnerUname,
                        name: partnerName,
                        avatar: `https://api.dicebear.com/7.x/big-ears/png?seed=${partnerUname}`,
                        status: "online",
                      },
                      item.type
                    )
                  }
                  style={styles.miniVideoBtn}
                >
                  {item.type === "video" ? (
                    <Video size={16} color="#FFFFFF" />
                  ) : (
                    <Phone size={16} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
              </View>
            );
          }}
        />
      )}

      {activeTab === "search" && (
        <View style={styles.searchWrap}>
          <View style={styles.searchBox}>
            <Search size={18} color="#A1A1AA" />
            <TextInput
              value={searchQuery}
              onChangeText={onSearchChange}
              placeholder="Search username or name..."
              placeholderTextColor="#71717A"
              autoCapitalize="none"
              style={styles.searchInput}
            />
          </View>

          <FlatList
            data={searchResults}
            keyExtractor={(item) => item.username}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Search size={32} color="#A1A1AA" />
                <Text style={styles.emptyTitle}>Find People on Usly</Text>
                <Text style={styles.emptySub}>
                  Type a handle or name to connect across mobile & web.
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <View style={styles.contactCard}>
                <Image source={{ uri: item.avatar }} style={styles.contactAvatar} />
                <View style={styles.contactInfo}>
                  <Text style={styles.contactName}>{item.name}</Text>
                  <Text style={styles.contactLast}>
                    @{item.username} • {item.mood || "Available"}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() =>
                    runRequestAction(() => onSendRequest(item), "Connection request sent.")
                  }
                >
                  <LinearGradient colors={USLY_COLORS.loveGradient} style={styles.addBtn}>
                    <UserPlus size={15} color="#FFFFFF" />
                    <Text style={styles.addBtnText}>Connect</Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            )}
          />
        </View>
      )}

      {activeTab === "profile" && (
        <View style={styles.profileContent}>
          <Image source={{ uri: profile.avatar }} style={styles.profileAvatar} />
          <Text style={styles.profileName}>{profile.name}</Text>
          <Text style={styles.profileUsername}>@{profile.username}</Text>
          {!!profile.email && <Text style={styles.profileEmail}>{profile.email}</Text>}
          <Text style={styles.profileMood}>{profile.mood || "In love 🥰"}</Text>
          <TouchableOpacity onPress={onOpenProfileEdit} style={styles.profileAction}>
            <Settings size={18} color="#FFFFFF" />
            <Text style={styles.profileActionText}>Edit profile</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onLogout} style={styles.profileLogout}>
            <LogOut size={18} color="#FB7185" />
            <Text style={styles.profileLogoutText}>Log out</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.tabBar}>
        <TouchableOpacity
          onPress={() => setActiveTab("chats")}
          style={[styles.tab, activeTab === "chats" && styles.tabActive]}
        >
          <MessageCircle
            size={18}
            color={activeTab === "chats" ? USLY_COLORS.pink : "#A1A1AA"}
          />
          <Text style={[styles.tabText, activeTab === "chats" && styles.tabTextActive]}>
            Chats
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setActiveTab("requests")}
          style={[styles.tab, activeTab === "requests" && styles.tabActive]}
        >
          <Users
            size={18}
            color={activeTab === "requests" ? USLY_COLORS.pink : "#A1A1AA"}
          />
          <Text style={[styles.tabText, activeTab === "requests" && styles.tabTextActive]}>
            Requests{requests.length > 0 ? ` (${requests.length})` : ""}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setActiveTab("calls")}
          style={[styles.tab, activeTab === "calls" && styles.tabActive]}
        >
          <Phone
            size={18}
            color={activeTab === "calls" ? USLY_COLORS.pink : "#A1A1AA"}
          />
          <Text style={[styles.tabText, activeTab === "calls" && styles.tabTextActive]}>
            Calls
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setActiveTab("search")}
          style={[styles.tab, activeTab === "search" && styles.tabActive]}
        >
          <Search
            size={18}
            color={activeTab === "search" ? USLY_COLORS.pink : "#A1A1AA"}
          />
          <Text style={[styles.tabText, activeTab === "search" && styles.tabTextActive]}>
            Search
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setActiveTab("profile")}
          style={[styles.tab, activeTab === "profile" && styles.tabActive]}
        >
          <User
            size={18}
            color={activeTab === "profile" ? USLY_COLORS.pink : "#A1A1AA"}
          />
          <Text style={[styles.tabText, activeTab === "profile" && styles.tabTextActive]}>
            Profile
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: USLY_COLORS.dark,
    paddingTop: 46,
    paddingBottom: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  myAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: USLY_COLORS.pink,
    backgroundColor: USLY_COLORS.surface,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  myName: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  myMood: {
    color: "#A1A1AA",
    fontSize: 12,
    marginTop: 2,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: USLY_COLORS.card,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  tabBar: {
    flexDirection: "row",
    marginHorizontal: 12,
    marginTop: 8,
    backgroundColor: USLY_COLORS.card,
    borderRadius: 18,
    padding: 5,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  tab: {
    flex: 1,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 7,
    borderRadius: 13,
  },
  tabActive: {
    backgroundColor: USLY_COLORS.surface,
  },
  tabText: {
    color: "#A1A1AA",
    fontSize: 10,
    fontWeight: "700",
    textAlign: "center",
  },
  tabTextActive: {
    color: "#FFFFFF",
  },
  profileContent: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  profileAvatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 3,
    borderColor: USLY_COLORS.pink,
    backgroundColor: USLY_COLORS.surface,
    marginBottom: 16,
  },
  profileName: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
  },
  profileUsername: {
    color: USLY_COLORS.pink,
    fontSize: 14,
    marginTop: 4,
  },
  profileEmail: {
    color: "#A1A1AA",
    fontSize: 13,
    marginTop: 8,
  },
  profileMood: {
    color: "#D4D4D8",
    fontSize: 14,
    marginTop: 8,
  },
  profileAction: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
    backgroundColor: USLY_COLORS.surface,
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: 28,
  },
  profileActionText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  profileLogout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: 10,
    borderWidth: 1,
    borderColor: "rgba(251, 113, 133, 0.35)",
  },
  profileLogoutText: {
    color: "#FB7185",
    fontSize: 14,
    fontWeight: "700",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 24,
    gap: 10,
  },
  contactCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: USLY_COLORS.card,
    borderRadius: 20,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.07)",
  },
  contactAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    marginRight: 12,
    backgroundColor: USLY_COLORS.surface,
  },
  contactInfo: {
    flex: 1,
  },
  contactName: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  contactLast: {
    color: "#A1A1AA",
    fontSize: 12,
    marginTop: 2,
  },
  contactBtns: {
    flexDirection: "row",
    gap: 8,
  },
  miniCallBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: USLY_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  miniVideoBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: USLY_COLORS.pink,
    alignItems: "center",
    justifyContent: "center",
  },
  reqCard: {
    backgroundColor: USLY_COLORS.card,
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
    borderColor: USLY_COLORS.border,
  },
  reqTop: {
    flexDirection: "row",
    alignItems: "center",
  },
  reqActions: {
    flexDirection: "row",
    gap: 8,
  },
  declineBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(251, 113, 133, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  acceptBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  timerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
  },
  timerText: {
    color: "#A1A1AA",
    fontSize: 11,
    fontWeight: "600",
  },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: USLY_COLORS.pink,
  },
  callIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: USLY_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  searchWrap: {
    flex: 1,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 14,
    marginBottom: 12,
    backgroundColor: USLY_COLORS.card,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  searchInput: {
    flex: 1,
    color: "#FFFFFF",
    fontSize: 14,
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
  },
  addBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  emptyBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 64,
    paddingHorizontal: 28,
    gap: 10,
  },
  emptyTitle: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "800",
  },
  emptySub: {
    color: "#A1A1AA",
    fontSize: 13,
    textAlign: "center",
  },
});
