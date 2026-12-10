import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  NativeRTCView,
  createIceCandidate,
  createNativePeerConnection,
  createSessionDescription,
  getNativeIceConfiguration,
  getNativeMediaStream,
  isNativeWebRTCAvailable,
  setSpeakerphone,
  startNativeCallAudio,
  stopNativeCallAudio,
  stopNativeRingback,
  switchNativeCamera,
} from "../services/webrtc";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import {
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import { uslyApi } from "../services/api";
import { CallSignalData, UserProfile } from "../types";
import { USLY_COLORS } from "../constants/config";

interface Props {
  visible: boolean;
  isCaller: boolean;
  callType: "audio" | "video";
  currentUser: UserProfile;
  partner: { username: string; name: string; avatar: string };
  initialCall?: CallSignalData | null;
  latestSignal?: CallSignalData | null;
  latestReaction?: { callId: string; emoji: string; ts: number } | null;
  onClose: () => void;
}

const CALL_REACTIONS = ["❤️", "😘", "🔥", "🥰", "😂"];

export default function CallModal({
  visible,
  isCaller,
  callType,
  currentUser,
  partner,
  initialCall,
  latestSignal,
  latestReaction,
  onClose,
}: Props) {
  const [status, setStatus] = useState<string>(isCaller ? "Calling..." : "Connecting...");
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoEnabled, setIsVideoEnabled] = useState(callType === "video");
  const [isSpeaker, setIsSpeaker] = useState(callType === "video");
  const [isFrontCam, setIsFrontCam] = useState(true);
  const [localStream, setLocalStream] = useState<any>(null);
  const [remoteStream, setRemoteStream] = useState<any>(null);
  const [floatingEmoji, setFloatingEmoji] = useState<string | null>(null);

  const pcRef = useRef<any>(null);
  const callIdRef = useRef<string>(initialCall?.callId || "");
  const localStreamRef = useRef<any>(null);
  const remoteDescSetRef = useRef(false);
  const remoteOfferSdpRef = useRef("");
  const remoteAnswerSdpRef = useRef("");
  const pendingCandidatesRef = useRef<any[]>([]);
  const pendingLocalCandidatesRef = useRef<any[]>([]);
  const pendingCandidateKeysRef = useRef<Set<string>>(new Set());
  const applyingRemoteDescriptionRef = useRef(false);
  const iceRestartInProgressRef = useRef(false);
  const callSignalingReadyRef = useRef(false);
  const processedCandidateKeysRef = useRef<Set<string>>(new Set());
  const durationRef = useRef(0);
  const closedRef = useRef(false);

  const cleanup = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    stopNativeCallAudio();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t: any) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
  }, []);

  const endCall = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const cid = callIdRef.current;
    cleanup();
    if (cid) {
      await uslyApi
        .sendCallSignal({
          action: "end",
          callId: cid,
          durationSeconds: durationRef.current,
        })
        .catch(() => {});
    }
    onClose();
  }, [cleanup, onClose]);

  const applyCandidates = useCallback(async (candidates: any[] = []) => {
    const pc = pcRef.current;
    if (!pc || !candidates.length) return;
    for (const c of candidates) {
      const key = JSON.stringify(c);
      if (
        processedCandidateKeysRef.current.has(key) ||
        pendingCandidateKeysRef.current.has(key)
      ) {
        continue;
      }

      if (remoteDescSetRef.current) {
        pendingCandidateKeysRef.current.add(key);
        try {
          await pc.addIceCandidate(createIceCandidate(c));
          processedCandidateKeysRef.current.add(key);
        } catch (error) {
          console.warn("Could not apply remote ICE candidate; it will be retried.", error);
        } finally {
          pendingCandidateKeysRef.current.delete(key);
        }
      } else {
        pendingCandidateKeysRef.current.add(key);
        pendingCandidatesRef.current.push(c);
      }
    }
  }, []);

  const flushPendingCandidates = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteDescSetRef.current) return;
    const queued = [...pendingCandidatesRef.current];
    pendingCandidatesRef.current = [];
    for (const c of queued) {
      const key = JSON.stringify(c);
      try {
        await pc.addIceCandidate(createIceCandidate(c));
        processedCandidateKeysRef.current.add(key);
      } catch (error) {
        console.warn("Could not apply queued ICE candidate; it will be retried.", error);
      } finally {
        pendingCandidateKeysRef.current.delete(key);
      }
    }
  }, []);

  // Initialize native WebRTC + InCallManager
  useEffect(() => {
    if (!visible) return;
    closedRef.current = false;
    remoteDescSetRef.current = false;
    remoteOfferSdpRef.current = "";
    remoteAnswerSdpRef.current = "";
    pendingCandidatesRef.current = [];
    pendingLocalCandidatesRef.current = [];
    pendingCandidateKeysRef.current.clear();
    applyingRemoteDescriptionRef.current = false;
    iceRestartInProgressRef.current = false;
    callSignalingReadyRef.current = false;
    processedCandidateKeysRef.current.clear();
    durationRef.current = 0;

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let pollInFlight = false;
    const sendCandidate = (candidate: any) => {
      void uslyApi
        .sendCallSignal({
          action: "candidate",
          callId: callIdRef.current,
          isCaller,
          candidate,
        })
        .catch((error) => console.warn("Could not send ICE candidate:", error));
    };
    const publishCandidate = (candidate: any) => {
      if (!callSignalingReadyRef.current) {
        pendingLocalCandidatesRef.current.push(candidate);
        return;
      }
      sendCandidate(candidate);
    };
    const flushLocalCandidates = () => {
      callSignalingReadyRef.current = true;
      for (const candidate of pendingLocalCandidatesRef.current.splice(0)) {
        sendCandidate(candidate);
      }
    };

    const setup = async () => {
      try {
        if (Platform.OS === "android") {
          const permissions = [
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            ...(callType === "video" ? [PermissionsAndroid.PERMISSIONS.CAMERA] : []),
          ];
          const results = await PermissionsAndroid.requestMultiple(permissions);
          if (
            permissions.some(
              (permission) => results[permission] !== PermissionsAndroid.RESULTS.GRANTED
            )
          ) {
            throw new Error(
              callType === "video"
                ? "Allow camera and microphone access to start a video call."
                : "Allow microphone access to start an audio call."
            );
          }
        }
        startNativeCallAudio(callType === "video", isCaller);
        const iceConfigurationPromise = getNativeIceConfiguration(currentUser.username);
        const stream = await getNativeMediaStream(callType === "video", true);
        if (closedRef.current) {
          stream.getTracks().forEach((t: any) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        setLocalStream(stream);

        const iceConfiguration = await iceConfigurationPromise;
        const pc = createNativePeerConnection(iceConfiguration);
        pcRef.current = pc;

        const restartIce = async () => {
          if (!isCaller || iceRestartInProgressRef.current) return;
          iceRestartInProgressRef.current = true;
          setStatus("Reconnecting...");
          try {
            pc.restartIce?.();
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            await uslyApi.sendCallSignal({
              action: "set_offer",
              callId: callIdRef.current,
              offer: { type: "offer", sdp: offer.sdp },
            });
          } catch (error) {
            iceRestartInProgressRef.current = false;
            setStatus("Connection failed. Check your network and try again.");
            console.warn("Could not restart the call connection:", error);
          }
        };

        stream.getTracks().forEach((track: any) => {
          pc.addTrack(track, stream);
        });

        (pc as any).ontrack = (event: any) => {
          if (event.streams && event.streams[0]) {
            setRemoteStream(event.streams[0]);
            setStatus("Connected");
            stopNativeRingback();
          }
        };

        (pc as any).oniceconnectionstatechange = () => {
          const st = pc.iceConnectionState;
          if (st === "connected" || st === "completed") {
            setStatus("Connected");
            stopNativeRingback();
          } else if (st === "disconnected" || st === "failed") {
            setStatus("Reconnecting...");
            if (st === "failed") void restartIce();
          }
        };

        const cid =
          initialCall?.callId ||
          `call_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        callIdRef.current = cid;

        (pc as any).onicecandidate = (event: any) => {
          if (event.candidate && callIdRef.current) {
            publishCandidate(
              event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
            );
          }
        };

        const applyOfferAndAnswer = async (offer: any) => {
          if (
            !offer ||
            !offer.sdp ||
            remoteOfferSdpRef.current === offer.sdp ||
            applyingRemoteDescriptionRef.current
          ) {
            return;
          }
          applyingRemoteDescriptionRef.current = true;
          try {
            await pc.setRemoteDescription(createSessionDescription(offer));
            remoteDescSetRef.current = true;
            remoteOfferSdpRef.current = offer.sdp;
          } finally {
            applyingRemoteDescriptionRef.current = false;
          }
          await flushPendingCandidates();

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          await uslyApi.sendCallSignal({
            action: "answer",
            callId: cid,
            answer: { type: answer.type, sdp: answer.sdp },
          });
          setStatus("Connected");
        };

        if (isCaller) {
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: callType === "video",
          });
          await pc.setLocalDescription(offer);

          await uslyApi.sendCallSignal({
            action: "initiate",
            callId: cid,
            callerId: `usr_${currentUser.username}`,
            callerName: currentUser.name,
            callerUsername: currentUser.username,
            callerAvatar: currentUser.avatar,
            receiverId: `usr_${partner.username}`,
            receiverUsername: partner.username,
            type: callType,
            offer: { type: offer.type, sdp: offer.sdp },
          });
          flushLocalCandidates();
          setStatus("Ringing...");
        } else if (initialCall) {
          flushLocalCandidates();
          if (initialCall.offer) {
            await applyOfferAndAnswer(initialCall.offer);
            await applyCandidates(initialCall.callerCandidates || []);
          }
        }

        // Reliable polling fallback alongside SSE so signaling never misses a beat
        pollTimer = setInterval(async () => {
          if (closedRef.current || !callIdRef.current || pollInFlight) return;
          pollInFlight = true;
          try {
            const { call } = await uslyApi.getCallState({ callId: callIdRef.current });
            if (!call) return;

            if (call.status === "declined" || call.status === "ended" || call.status === "missed") {
              cleanup();
              onClose();
              return;
            }

            if (
              isCaller &&
              call.answer &&
              call.answer.sdp !== remoteAnswerSdpRef.current &&
              !applyingRemoteDescriptionRef.current
            ) {
              applyingRemoteDescriptionRef.current = true;
              try {
                await pc.setRemoteDescription(createSessionDescription(call.answer));
                remoteDescSetRef.current = true;
                remoteAnswerSdpRef.current = call.answer.sdp;
                iceRestartInProgressRef.current = false;
              } finally {
                applyingRemoteDescriptionRef.current = false;
              }
              await flushPendingCandidates();
              stopNativeRingback();
              setStatus("Connected");
            }

            if (
              !isCaller &&
              call.offer &&
              call.offer.sdp !== remoteOfferSdpRef.current &&
              !applyingRemoteDescriptionRef.current
            ) {
              await applyOfferAndAnswer(call.offer);
            }

            const remoteCandidates = isCaller ? call.receiverCandidates : call.callerCandidates;
            await applyCandidates(remoteCandidates || []);
          } catch (error) {
            console.warn("Could not refresh call signaling:", error);
          } finally {
            pollInFlight = false;
          }
        }, 1200);
      } catch (err) {
        console.warn("Call setup error:", err);
        setStatus(err instanceof Error ? err.message : "Call setup failed.");
        void uslyApi
          .sendCallSignal({ action: "end", callId: callIdRef.current })
          .catch((signalError) => {
            console.warn("Could not end call after setup failed:", signalError);
          });
      }
    };

    setup();

    return () => {
      if (pollTimer) clearInterval(pollTimer);
      cleanup();
    };
  }, [
    visible,
    isCaller,
    callType,
    currentUser,
    partner,
    initialCall,
    cleanup,
    onClose,
    applyCandidates,
    flushPendingCandidates,
  ]);

  // React to instant SSE updates for the active call
  useEffect(() => {
    if (!visible || !latestSignal || latestSignal.callId !== callIdRef.current) return;
    if (
      latestSignal.status === "declined" ||
      latestSignal.status === "ended" ||
      latestSignal.status === "missed"
    ) {
      cleanup();
      onClose();
      return;
    }
    if (
      isCaller &&
      latestSignal.answer &&
      pcRef.current &&
      latestSignal.answer.sdp !== remoteAnswerSdpRef.current &&
      !applyingRemoteDescriptionRef.current
    ) {
      applyingRemoteDescriptionRef.current = true;
      pcRef.current
        .setRemoteDescription(createSessionDescription(latestSignal.answer))
        .then(() => {
          remoteDescSetRef.current = true;
          remoteAnswerSdpRef.current = latestSignal.answer.sdp;
          iceRestartInProgressRef.current = false;
          return flushPendingCandidates();
        })
        .then(() => {
          stopNativeRingback();
          setStatus("Connected");
        })
        .catch((error: unknown) => {
          console.warn("Could not apply call answer:", error);
        })
        .finally(() => {
          applyingRemoteDescriptionRef.current = false;
        });
    }
    const cands = isCaller ? latestSignal.receiverCandidates : latestSignal.callerCandidates;
    if (cands?.length) {
      applyCandidates(cands);
    }
  }, [visible, latestSignal, isCaller, cleanup, onClose, applyCandidates, flushPendingCandidates]);

  // Floating reaction listener
  useEffect(() => {
    if (!latestReaction || latestReaction.callId !== callIdRef.current) return;
    setFloatingEmoji(latestReaction.emoji);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const t = setTimeout(() => setFloatingEmoji(null), 2000);
    return () => clearTimeout(t);
  }, [latestReaction]);

  // Call duration timer
  useEffect(() => {
    if (!visible || status !== "Connected") return;
    const t = setInterval(() => {
      durationRef.current += 1;
      setDuration(durationRef.current);
    }, 1000);
    return () => clearInterval(t);
  }, [visible, status]);

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t: any) => {
      t.enabled = !next;
    });
  };

  const toggleVideo = () => {
    const next = !isVideoEnabled;
    setIsVideoEnabled(next);
    localStreamRef.current?.getVideoTracks().forEach((t: any) => {
      t.enabled = next;
    });
  };

  const toggleSpeaker = () => {
    const next = !isSpeaker;
    setIsSpeaker(next);
    setSpeakerphone(next);
  };

  const handleFlipCamera = () => {
    setIsFrontCam((p) => !p);
    switchNativeCamera(localStreamRef.current);
  };

  const sendReaction = (emoji: string) => {
    setFloatingEmoji(emoji);
    setTimeout(() => setFloatingEmoji(null), 1800);
    if (callIdRef.current) {
      uslyApi
        .sendCallSignal({
          action: "reaction",
          callId: callIdRef.current,
          emoji,
        })
        .catch(() => {});
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent>
      <View style={styles.container}>
        {/* Remote Video or Audio Call Avatar */}
        {callType === "video" && remoteStream && NativeRTCView ? (
          <NativeRTCView
            streamURL={remoteStream.toURL()}
            style={StyleSheet.absoluteFill}
            objectFit="cover"
            zOrder={0}
          />
        ) : (
          <LinearGradient
            colors={["#140824", "#090410", "#1E0B30"]}
            style={[StyleSheet.absoluteFill, styles.audioBg]}
          >
            <Image source={{ uri: partner.avatar }} style={styles.partnerAvatar} />
            <Text style={styles.partnerName}>{partner.name}</Text>
            <Text style={styles.statusText}>
              {!isNativeWebRTCAvailable
                ? "Expo Go preview (build APK/Dev Client for HD video/audio)"
                : status === "Connected"
                ? formatDuration(duration)
                : status}
            </Text>
          </LinearGradient>
        )}

        {/* Top Header */}
        <View style={styles.topBar}>
          <View style={styles.pill}>
            <View style={styles.dot} />
            <Text style={styles.pillText}>
              {partner.name} • {status === "Connected" ? formatDuration(duration) : status}
            </Text>
          </View>
        </View>

        {/* Local PiP Preview */}
        {callType === "video" && localStream && isVideoEnabled && NativeRTCView && (
          <View style={styles.pipWrap}>
            <NativeRTCView
              streamURL={localStream.toURL()}
              style={styles.pipVideo}
              objectFit="cover"
              mirror={isFrontCam}
              zOrder={1}
            />
          </View>
        )}

        {/* Floating Reaction */}
        {floatingEmoji && (
          <View style={styles.floatingReaction}>
            <Text style={styles.floatingEmoji}>{floatingEmoji}</Text>
          </View>
        )}

        {/* Bottom Controls */}
        <View style={styles.bottomArea}>
          <View style={styles.reactionRow}>
            {CALL_REACTIONS.map((emoji) => (
              <TouchableOpacity
                key={emoji}
                onPress={() => sendReaction(emoji)}
                style={styles.reactionBtn}
              >
                <Text style={styles.reactionText}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.controlsRow}>
            <TouchableOpacity onPress={toggleMute} style={[styles.ctrlBtn, isMuted && styles.ctrlActive]}>
              {isMuted ? <MicOff size={22} color="#FFFFFF" /> : <Mic size={22} color="#FFFFFF" />}
            </TouchableOpacity>

            <TouchableOpacity onPress={toggleSpeaker} style={[styles.ctrlBtn, isSpeaker && styles.ctrlActive]}>
              {isSpeaker ? <Volume2 size={22} color="#FFFFFF" /> : <VolumeX size={22} color="#FFFFFF" />}
            </TouchableOpacity>

            {callType === "video" && (
              <>
                <TouchableOpacity onPress={toggleVideo} style={[styles.ctrlBtn, !isVideoEnabled && styles.ctrlActive]}>
                  {isVideoEnabled ? <Video size={22} color="#FFFFFF" /> : <VideoOff size={22} color="#FFFFFF" />}
                </TouchableOpacity>
                <TouchableOpacity onPress={handleFlipCamera} style={styles.ctrlBtn}>
                  <RefreshCw size={22} color="#FFFFFF" />
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity onPress={endCall} style={styles.endBtn}>
              <PhoneOff size={24} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#090410",
  },
  audioBg: {
    alignItems: "center",
    justifyContent: "center",
  },
  partnerAvatar: {
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 3,
    borderColor: USLY_COLORS.pink,
    marginBottom: 16,
  },
  partnerName: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "800",
  },
  statusText: {
    color: "#FBCFE8",
    fontSize: 15,
    marginTop: 6,
    fontWeight: "600",
  },
  topBar: {
    position: "absolute",
    top: 52,
    left: 16,
    right: 16,
    alignItems: "center",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(9, 4, 16, 0.7)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#22C55E",
  },
  pillText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  pipWrap: {
    position: "absolute",
    top: 108,
    right: 16,
    width: 112,
    height: 160,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "rgba(255, 75, 114, 0.65)",
    backgroundColor: "#140A24",
  },
  pipVideo: {
    width: "100%",
    height: "100%",
  },
  floatingReaction: {
    position: "absolute",
    alignSelf: "center",
    top: "42%",
  },
  floatingEmoji: {
    fontSize: 64,
  },
  bottomArea: {
    position: "absolute",
    bottom: 36,
    left: 16,
    right: 16,
    gap: 16,
  },
  reactionRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 12,
  },
  reactionBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(20, 10, 36, 0.72)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  reactionText: {
    fontSize: 20,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    backgroundColor: "rgba(20, 10, 36, 0.85)",
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  ctrlBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlActive: {
    backgroundColor: USLY_COLORS.pink,
  },
  endBtn: {
    width: 56,
    height: 50,
    borderRadius: 25,
    backgroundColor: "#EF4444",
    alignItems: "center",
    justifyContent: "center",
  },
});
