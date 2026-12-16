import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Image,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  mediaDevices,
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  RTCView,
} from "react-native-webrtc";
import { LinearGradient } from "expo-linear-gradient";
import { setAudioModeAsync } from "expo-audio";
import * as Haptics from "expo-haptics";
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
} from "lucide-react-native";
import { USLY_COLORS } from "../constants/config";
import { uslyApi } from "../services/api";
import { CallSessionData, UserProfile } from "../types";

const FALLBACK_ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
  {
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:443?transport=tcp",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
];

export interface CallSignalEvent {
  type: "call_answered" | "call_ice" | "call_ended";
  callId?: string;
  answer?: any;
  receiverCandidates?: any[];
  candidates?: any[];
  status?: string;
  ts: number;
}

interface Props {
  profile: UserProfile;
  session: CallSessionData;
  signalEvent?: CallSignalEvent | null;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function CallScreen({ profile, session, signalEvent, onClose }: Props) {
  const isVideo = session.type === "video";
  const isCaller = session.direction === "outgoing";

  const [callStatus, setCallStatus] = useState<
    "ringing" | "connecting" | "connected" | "reconnecting" | "ended"
  >("ringing");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [durationSec, setDurationSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteDescSetRef = useRef(false);
  const pendingRemoteCandidatesRef = useRef<any[]>([]);
  const seenRemoteIceRef = useRef<Set<string>>(new Set());
  const localIceBufferRef = useRef<any[]>([]);
  const iceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedRef = useRef(false);
  const callStartedAtRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const cleanup = useCallback(() => {
    closedRef.current = true;
    if (iceFlushTimerRef.current) clearTimeout(iceFlushTimerRef.current);
    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    try {
      pcRef.current?.close();
    } catch {}
    pcRef.current = null;
    localStreamRef.current = null;
  }, []);

  useEffect(() => () => cleanup(), [cleanup]);

  const finishCall = useCallback(
    async (action: "end" | "decline" | "missed" = "end") => {
      if (closedRef.current) return;
      const dur = callStartedAtRef.current
        ? Math.max(1, Math.round((Date.now() - callStartedAtRef.current) / 1000))
        : 0;
      cleanup();
      void uslyApi.endCall(session.callId, action, dur).catch(() => {});
      onCloseRef.current();
    },
    [cleanup, session.callId]
  );
  const finishCallRef = useRef(finishCall);
  finishCallRef.current = finishCall;

  // Incoming call haptic pulse while ringing
  useEffect(() => {
    if (isCaller || callStatus !== "ringing") return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    const t = setInterval(() => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }, 1800);
    return () => clearInterval(t);
  }, [isCaller, callStatus]);

  // 45s auto-timeout for unanswered outgoing calls
  useEffect(() => {
    if (!isCaller || callStatus !== "ringing") return;
    const t = setTimeout(() => {
      if (!closedRef.current) {
        void finishCall("missed");
      }
    }, 45_000);
    return () => clearTimeout(t);
  }, [isCaller, callStatus, finishCall]);

  // Call duration timer
  useEffect(() => {
    if (callStatus !== "connected") return;
    if (!callStartedAtRef.current) callStartedAtRef.current = Date.now();
    const t = setInterval(() => {
      setDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [callStatus]);

  const addRemoteCandidatesSafely = useCallback(async (candidates: any[]) => {
    const pc = pcRef.current;
    if (!pc || !Array.isArray(candidates)) return;
    for (const cand of candidates) {
      if (!cand?.candidate) continue;
      const key = `${cand.candidate}_${cand.sdpMid}_${cand.sdpMLineIndex}`;
      if (seenRemoteIceRef.current.has(key)) continue;
      seenRemoteIceRef.current.add(key);

      if (!remoteDescSetRef.current) {
        pendingRemoteCandidatesRef.current.push(cand);
      } else {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {}
      }
    }
  }, []);

  const flushPendingRemoteCandidates = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteDescSetRef.current) return;
    const queued = [...pendingRemoteCandidatesRef.current];
    pendingRemoteCandidatesRef.current = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {}
    }
  }, []);

  const setupPeerConnection = useCallback(async () => {
    if (Platform.OS === "android") {
      const perms = isVideo
        ? [
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            PermissionsAndroid.PERMISSIONS.CAMERA,
          ]
        : [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
      const granted = await PermissionsAndroid.requestMultiple(perms);
      const micOk =
        granted[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] ===
        PermissionsAndroid.RESULTS.GRANTED;
      const camOk =
        !isVideo ||
        granted[PermissionsAndroid.PERMISSIONS.CAMERA] ===
          PermissionsAndroid.RESULTS.GRANTED;
      if (!micOk || !camOk) {
        throw new Error(
          isVideo
            ? "Camera and microphone permissions are required for video calls."
            : "Microphone permission is required for audio calls."
        );
      }
    }

    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
    }).catch(() => {});

    const [iceServers, stream] = await Promise.all([
      Promise.race([
        uslyApi
          .getIceServers(profile.username)
          .then((r) => (r.iceServers?.length ? r.iceServers : FALLBACK_ICE_SERVERS))
          .catch(() => FALLBACK_ICE_SERVERS),
        new Promise<any[]>((resolve) =>
          setTimeout(() => resolve(FALLBACK_ICE_SERVERS), 1500)
        ),
      ]),
      mediaDevices.getUserMedia({
        audio: true,
        video: isVideo
          ? {
              facingMode: "user",
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 24 },
            }
          : false,
      }),
    ]);

    if (closedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }

    localStreamRef.current = stream;
    setLocalStream(stream);

    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: 4,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    } as any);
    pcRef.current = pc;

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    const remoteTracksStream = new MediaStream([]);
    (pc as any).ontrack = (event: any) => {
      if (event.streams && event.streams[0]) {
        // Clone stream reference so React re-renders RTCView when video track arrives after audio
        setRemoteStream(new MediaStream(event.streams[0].getTracks()));
      } else if (event.track) {
        remoteTracksStream.addTrack(event.track);
        setRemoteStream(new MediaStream(remoteTracksStream.getTracks()));
      }
    };

    (pc as any).oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === "connected" || st === "completed") {
        setCallStatus("connected");
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      } else if (st === "disconnected") {
        setCallStatus((prev) => (prev === "connected" ? "reconnecting" : prev));
        setTimeout(() => {
          if (
            !closedRef.current &&
            pcRef.current &&
            pcRef.current.iceConnectionState === "disconnected"
          ) {
            try {
              (pcRef.current as any).restartIce?.();
            } catch {}
          }
        }, 3000);
      } else if (st === "failed" || st === "closed") {
        void finishCallRef.current("end");
      }
    };

    const role = isCaller ? "caller" : "receiver";
    let initialSignaled = false;
    const initialCandidates: any[] = [];

    (pc as any).onicecandidate = (event: any) => {
      if (!event?.candidate || closedRef.current) return;
      const serialized =
        typeof event.candidate.toJSON === "function"
          ? event.candidate.toJSON()
          : {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
            };

      if (!initialSignaled) {
        initialCandidates.push(serialized);
        return;
      }

      localIceBufferRef.current.push(serialized);
      if (!iceFlushTimerRef.current) {
        iceFlushTimerRef.current = setTimeout(() => {
          iceFlushTimerRef.current = null;
          const batch = [...localIceBufferRef.current];
          localIceBufferRef.current = [];
          if (batch.length > 0 && !closedRef.current) {
            void uslyApi.sendCallIce(session.callId, role, batch).catch(() => {});
          }
        }, 100);
      }
    };

    return {
      pc,
      collectInitialCandidates: async () => {
        await new Promise((r) => setTimeout(r, 250));
        return initialCandidates.splice(0, initialCandidates.length);
      },
      markSignalingReady: () => {
        initialSignaled = true;
        const remaining = initialCandidates.splice(0, initialCandidates.length);
        if (remaining.length > 0 && !closedRef.current) {
          void uslyApi.sendCallIce(session.callId, role, remaining).catch(() => {});
        }
      },
    };
  }, [isCaller, isVideo, profile.username, session.callId]);

  // Caller flow: create offer + initiate immediately (only runs once per callId)
  useEffect(() => {
    if (!isCaller) return;
    let active = true;

    (async () => {
      try {
        const setup = await setupPeerConnection();
        if (!setup || !active || closedRef.current) return;
        const { pc, collectInitialCandidates, markSignalingReady } = setup;

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: isVideo,
        });
        await pc.setLocalDescription(offer);
        const initialCands = await collectInitialCandidates();

        await uslyApi.initiateCall({
          callId: session.callId,
          callerUsername: profile.username,
          callerName: profile.name,
          callerAvatar: profile.avatar,
          receiverUsername: session.partner.username,
          receiverName: session.partner.name,
          receiverAvatar: session.partner.avatar,
          type: session.type,
          offer: { type: offer.type, sdp: offer.sdp },
          candidates: initialCands,
        });
        markSignalingReady();
      } catch (err: any) {
        if (!closedRef.current) {
          Alert.alert("Call failed", err?.message || "Could not start call.");
          cleanup();
          onCloseRef.current();
        }
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCaller, session.callId]);

  // Callee answer handler
  const handleAnswerCall = async () => {
    if (callStatus !== "ringing" || isCaller) return;
    setCallStatus("connecting");
    try {
      const setup = await setupPeerConnection();
      if (!setup) return;
      const { pc, collectInitialCandidates, markSignalingReady } = setup;

      let offer = session.offer;
      if (!offer) {
        const stateRes = await uslyApi.getCallState(session.callId);
        offer = stateRes.call?.offer;
        if (stateRes.call?.callerCandidates) {
          await addRemoteCandidatesSafely(stateRes.call.callerCandidates);
        }
      } else if (session.callerCandidates) {
        await addRemoteCandidatesSafely(session.callerCandidates);
      }

      if (!offer) throw new Error("Call offer expired.");
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      remoteDescSetRef.current = true;
      await flushPendingRemoteCandidates();

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const initialCands = await collectInitialCandidates();

      await uslyApi.answerCall(
        session.callId,
        { type: answer.type, sdp: answer.sdp },
        initialCands
      );
      markSignalingReady();
    } catch (err: any) {
      Alert.alert("Could not answer", err?.message || "Call connection failed.");
      await finishCall("end");
    }
  };

  // Instant SSE signaling events from App
  useEffect(() => {
    if (!signalEvent || signalEvent.callId !== session.callId || closedRef.current) return;

    if (signalEvent.type === "call_ended") {
      cleanup();
      onClose();
      return;
    }

    const pc = pcRef.current;
    if (!pc) return;

    if (
      signalEvent.type === "call_answered" &&
      isCaller &&
      signalEvent.answer &&
      !remoteDescSetRef.current
    ) {
      setCallStatus("connecting");
      void (async () => {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(signalEvent.answer));
          remoteDescSetRef.current = true;
          await flushPendingRemoteCandidates();
          if (signalEvent.receiverCandidates?.length) {
            await addRemoteCandidatesSafely(signalEvent.receiverCandidates);
          }
        } catch {}
      })();
    }

    if (signalEvent.type === "call_ice" && signalEvent.candidates?.length) {
      void addRemoteCandidatesSafely(signalEvent.candidates);
    }
  }, [
    signalEvent,
    session.callId,
    isCaller,
    cleanup,
    onClose,
    flushPendingRemoteCandidates,
    addRemoteCandidatesSafely,
  ]);

  // Fast signaling poll (700ms) for answer, ICE candidates, and remote hangup
  useEffect(() => {
    if (!isCaller && callStatus === "ringing") {
      // Poll while ringing in case caller cancels before we answer
      const ringTimer = setInterval(async () => {
        if (closedRef.current) return;
        try {
          const { call } = await uslyApi.getCallState(session.callId);
          if (call && ["ended", "declined", "missed"].includes(call.status)) {
            cleanup();
            onClose();
          }
        } catch {}
      }, 1000);
      return () => clearInterval(ringTimer);
    }

    const timer = setInterval(async () => {
      if (closedRef.current) return;
      try {
        const { call } = await uslyApi.getCallState(session.callId);
        if (!call) return;

        if (["ended", "declined", "missed"].includes(call.status)) {
          cleanup();
          onClose();
          return;
        }

        const pc = pcRef.current;
        if (!pc) return;

        if (isCaller && call.answer && !remoteDescSetRef.current) {
          setCallStatus("connecting");
          await pc.setRemoteDescription(new RTCSessionDescription(call.answer));
          remoteDescSetRef.current = true;
          await flushPendingRemoteCandidates();
        }

        const remoteCands = isCaller ? call.receiverCandidates : call.callerCandidates;
        if (Array.isArray(remoteCands) && remoteCands.length > 0) {
          await addRemoteCandidatesSafely(remoteCands);
        }
      } catch {}
    }, 700);

    return () => clearInterval(timer);
  }, [
    addRemoteCandidatesSafely,
    callStatus,
    cleanup,
    flushPendingRemoteCandidates,
    isCaller,
    onClose,
    session.callId,
  ]);

  const toggleMute = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream || !isVideo) return;
    const next = !cameraOff;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setCameraOff(next);
  };

  const flipCamera = () => {
    const stream = localStreamRef.current;
    if (!stream || !isVideo) return;
    stream.getVideoTracks().forEach((t: any) => {
      if (typeof t._switchCamera === "function") t._switchCamera();
    });
  };

  return (
    <LinearGradient colors={["#090410", "#1A0B2E", "#090410"]} style={styles.root}>
      {/* Remote Video Fullscreen */}
      {isVideo && remoteStream && (
        <RTCView
          streamURL={remoteStream.toURL()}
          style={styles.remoteVideo}
          objectFit="cover"
        />
      )}

      {/* Local PiP Video */}
      {isVideo && localStream && !cameraOff && (
        <View style={styles.localVideoWrap}>
          <RTCView
            streamURL={localStream.toURL()}
            style={styles.localVideo}
            objectFit="cover"
            mirror
            zOrder={1}
          />
        </View>
      )}

      {/* Center Info (Audio Call or Connecting/Ringing) */}
      {(!isVideo || !remoteStream) && (
        <View style={styles.center}>
          <Image source={{ uri: session.partner.avatar }} style={styles.avatar} />
          <Text style={styles.name}>{session.partner.name}</Text>
          <Text style={styles.sub}>
            {callStatus === "connected"
              ? formatDuration(durationSec)
              : callStatus === "reconnecting"
              ? "Reconnecting..."
              : !isCaller && callStatus === "ringing"
              ? isVideo
                ? "Incoming Video Call..."
                : "Incoming Audio Call..."
              : callStatus === "connecting"
              ? "Connecting..."
              : "Ringing..."}
          </Text>
        </View>
      )}

      {/* Connected Video Timer Pill */}
      {isVideo && remoteStream && (
        <View style={styles.videoTopBadge}>
          <Text style={styles.videoTopText}>
            {session.partner.name} • {formatDuration(durationSec)}
          </Text>
        </View>
      )}

      {/* Bottom Controls */}
      {!isCaller && callStatus === "ringing" ? (
        <View style={styles.controlsRow}>
          <TouchableOpacity
            onPress={() => void finishCall("decline")}
            style={[styles.roundBtn, styles.declineBtn]}
          >
            <PhoneOff size={26} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void handleAnswerCall()}
            style={[styles.roundBtn, styles.answerBtn]}
          >
            <Phone size={26} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.controlsRow}>
          <TouchableOpacity
            onPress={toggleMute}
            style={[styles.ctrlBtn, muted && styles.ctrlBtnActive]}
          >
            {muted ? <MicOff size={22} color="#FFFFFF" /> : <Mic size={22} color="#FFFFFF" />}
          </TouchableOpacity>

          {isVideo && (
            <>
              <TouchableOpacity
                onPress={toggleCamera}
                style={[styles.ctrlBtn, cameraOff && styles.ctrlBtnActive]}
              >
                {cameraOff ? (
                  <VideoOff size={22} color="#FFFFFF" />
                ) : (
                  <Video size={22} color="#FFFFFF" />
                )}
              </TouchableOpacity>
              <TouchableOpacity onPress={flipCamera} style={styles.ctrlBtn}>
                <RefreshCw size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </>
          )}

          <TouchableOpacity
            onPress={() => void finishCall("end")}
            style={[styles.roundBtn, styles.declineBtn]}
          >
            <PhoneOff size={24} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      )}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "space-between",
    paddingTop: 56,
    paddingBottom: 48,
  },
  remoteVideo: {
    ...StyleSheet.absoluteFill,
  },
  localVideoWrap: {
    position: "absolute",
    top: 56,
    right: 16,
    width: 112,
    height: 160,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "rgba(255, 75, 114, 0.7)",
    backgroundColor: "#140A24",
    zIndex: 10,
  },
  localVideo: {
    width: "100%",
    height: "100%",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  avatar: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 3,
    borderColor: USLY_COLORS.pink,
  },
  name: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "900",
    marginTop: 8,
  },
  sub: {
    color: "#D4D4D8",
    fontSize: 15,
    fontWeight: "600",
  },
  videoTopBadge: {
    alignSelf: "center",
    backgroundColor: "rgba(9, 4, 16, 0.65)",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  videoTopText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingHorizontal: 24,
    zIndex: 20,
  },
  ctrlBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlBtnActive: {
    backgroundColor: "rgba(255, 75, 114, 0.45)",
  },
  roundBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  declineBtn: {
    backgroundColor: "#EF4444",
  },
  answerBtn: {
    backgroundColor: "#22C55E",
  },
});
