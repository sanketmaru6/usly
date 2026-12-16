"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Minimize2,
  Maximize2,
} from "lucide-react";
import {
  applySenderBitrates,
  getIceConfiguration,
  getUserMediaStream,
  optimizeCodecs,
  soundFX,
} from "@/lib/webrtc";

export interface WebCallSession {
  callId: string;
  type: "audio" | "video";
  direction: "outgoing" | "incoming";
  partner: {
    username: string;
    name: string;
    avatar: string;
  };
  offer?: RTCSessionDescriptionInit;
  callerCandidates?: RTCIceCandidateInit[];
}

export interface CallSignalEvent {
  type: "call_answered" | "call_ice" | "call_ended";
  callId?: string;
  answer?: RTCSessionDescriptionInit;
  receiverCandidates?: RTCIceCandidateInit[];
  candidates?: RTCIceCandidateInit[];
  status?: string;
  ts: number;
}

interface CallOverlayProps {
  currentUser: {
    username: string;
    name: string;
    avatar: string;
  };
  session: WebCallSession;
  signalEvent: CallSignalEvent | null;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function CallOverlay({
  currentUser,
  session,
  signalEvent,
  onClose,
}: CallOverlayProps) {
  const isVideo = session.type === "video";
  const isCaller = session.direction === "outgoing";

  const [callStatus, setCallStatus] = useState<
    "ringing" | "connecting" | "connected" | "reconnecting"
  >("ringing");
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [minimized, setMinimized] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteDescSetRef = useRef(false);
  const pendingRemoteCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const seenRemoteIceRef = useRef<Set<string>>(new Set());
  const localIceBufferRef = useRef<RTCIceCandidateInit[]>([]);
  const iceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopRingtoneRef = useRef<(() => void) | null>(null);
  const closedRef = useRef(false);
  const callStartedAtRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const attachLocalStream = useCallback((stream: MediaStream | null) => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }
  }, []);

  const attachRemoteStream = useCallback((stream: MediaStream | null) => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = stream;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = stream;
    }
  }, []);

  const stopRingtone = useCallback(() => {
    if (stopRingtoneRef.current) {
      try {
        stopRingtoneRef.current();
      } catch {}
      stopRingtoneRef.current = null;
    }
  }, []);

  const cleanup = useCallback(() => {
    closedRef.current = true;
    stopRingtone();
    if (iceFlushTimerRef.current) {
      clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    try {
      pcRef.current?.close();
    } catch {}
    pcRef.current = null;
    localStreamRef.current = null;
    remoteStreamRef.current = null;
  }, [stopRingtone]);

  useEffect(() => () => cleanup(), [cleanup]);

  const finishCall = useCallback(
    async (action: "end" | "decline" | "missed" = "end") => {
      if (closedRef.current) return;
      const dur = callStartedAtRef.current
        ? Math.max(1, Math.round((Date.now() - callStartedAtRef.current) / 1000))
        : 0;
      cleanup();
      fetch("/api/calls/signal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          callId: session.callId,
          durationSeconds: dur,
        }),
      }).catch(() => {});
      onCloseRef.current();
    },
    [cleanup, session.callId]
  );
  const finishCallRef = useRef(finishCall);
  finishCallRef.current = finishCall;

  // Play ringtone for incoming ringing calls
  useEffect(() => {
    if (!isCaller && callStatus === "ringing") {
      stopRingtoneRef.current = soundFX.playRingtone();
    } else {
      stopRingtone();
    }
    return () => stopRingtone();
  }, [isCaller, callStatus, stopRingtone]);

  // Call duration timer
  useEffect(() => {
    if (callStatus !== "connected") return;
    if (!callStartedAtRef.current) callStartedAtRef.current = Date.now();
    const t = setInterval(() => {
      setDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [callStatus]);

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

  // Re-attach streams when toggling minimized view
  useEffect(() => {
    if (localStreamRef.current) attachLocalStream(localStreamRef.current);
    if (remoteStreamRef.current) attachRemoteStream(remoteStreamRef.current);
  }, [minimized, attachLocalStream, attachRemoteStream]);

  const addRemoteCandidatesSafely = useCallback(async (candidates: RTCIceCandidateInit[]) => {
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
    const [iceConfig, stream] = await Promise.all([
      getIceConfiguration(currentUser.username),
      getUserMediaStream(isVideo, true, "user"),
    ]);

    if (closedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }

    localStreamRef.current = stream;
    setHasLocalVideo(stream.getVideoTracks().length > 0);
    attachLocalStream(stream);

    const pc = new RTCPeerConnection(iceConfig);
    pcRef.current = pc;

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    if (isVideo) {
      optimizeCodecs(pc);
    }

    const inboundStream = new MediaStream();
    remoteStreamRef.current = inboundStream;

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        remoteStreamRef.current = event.streams[0];
        attachRemoteStream(event.streams[0]);
        if (event.streams[0].getVideoTracks().length > 0) {
          setHasRemoteVideo(true);
        }
      } else if (event.track) {
        inboundStream.addTrack(event.track);
        attachRemoteStream(inboundStream);
        if (event.track.kind === "video") {
          setHasRemoteVideo(true);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === "connected" || st === "completed") {
        setCallStatus("connected");
        applySenderBitrates(pc, isVideo);
      } else if (st === "disconnected") {
        setCallStatus((prev) => (prev === "connected" ? "reconnecting" : prev));
        setTimeout(() => {
          if (
            !closedRef.current &&
            pcRef.current &&
            pcRef.current.iceConnectionState === "disconnected"
          ) {
            try {
              pcRef.current.restartIce?.();
            } catch {}
          }
        }, 3000);
      } else if (st === "failed" || st === "closed") {
        void finishCallRef.current("end");
      }
    };

    const role = isCaller ? "caller" : "receiver";
    let initialSignaled = false;
    const initialCandidates: RTCIceCandidateInit[] = [];

    pc.onicecandidate = (event) => {
      if (!event.candidate || closedRef.current) return;
      const serialized = event.candidate.toJSON();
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
            fetch("/api/calls/signal", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "ice",
                callId: session.callId,
                role,
                candidates: batch,
              }),
            }).catch(() => {});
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
          fetch("/api/calls/signal", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "ice",
              callId: session.callId,
              role,
              candidates: remaining,
            }),
          }).catch(() => {});
        }
      },
    };
  }, [
    attachLocalStream,
    attachRemoteStream,
    currentUser.username,
    isCaller,
    isVideo,
    session.callId,
  ]);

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

        const res = await fetch("/api/calls/signal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "initiate",
            callId: session.callId,
            callerUsername: currentUser.username,
            callerName: currentUser.name,
            callerAvatar: currentUser.avatar,
            receiverUsername: session.partner.username,
            receiverName: session.partner.name,
            receiverAvatar: session.partner.avatar,
            type: session.type,
            offer: { type: offer.type, sdp: offer.sdp },
            candidates: initialCands,
          }),
        });
        if (!res.ok) {
          throw new Error("Failed to initiate call");
        }
        markSignalingReady();
      } catch (err: any) {
        if (!closedRef.current) {
          setErrorMsg(err?.message || "Could not start call.");
          setTimeout(() => {
            cleanup();
            onCloseRef.current();
          }, 1800);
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
    stopRingtone();
    setCallStatus("connecting");
    try {
      const setup = await setupPeerConnection();
      if (!setup) return;
      const { pc, collectInitialCandidates, markSignalingReady } = setup;

      let offer = session.offer;
      if (!offer) {
        const stateRes = await fetch(
          `/api/calls/signal?callId=${encodeURIComponent(session.callId)}`
        );
        const stateData = await stateRes.json();
        offer = stateData.call?.offer;
        if (stateData.call?.callerCandidates) {
          await addRemoteCandidatesSafely(stateData.call.callerCandidates);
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

      await fetch("/api/calls/signal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "answer",
          callId: session.callId,
          answer: { type: answer.type, sdp: answer.sdp },
          candidates: initialCands,
        }),
      });
      markSignalingReady();
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not answer call.");
      setTimeout(() => {
        void finishCall("end");
      }, 1500);
    }
  };

  // Instant SSE signaling events from parent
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
          await pc.setRemoteDescription(new RTCSessionDescription(signalEvent.answer!));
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

  // Fallback signaling poll (750ms) for cross-instance / serverless reliability
  useEffect(() => {
    const intervalMs = !isCaller && callStatus === "ringing" ? 1000 : 750;
    const timer = setInterval(async () => {
      if (closedRef.current) return;
      try {
        const res = await fetch(
          `/api/calls/signal?callId=${encodeURIComponent(session.callId)}`
        );
        if (!res.ok) return;
        const { call } = await res.json();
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
    }, intervalMs);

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

  const flipCamera = async () => {
    const pc = pcRef.current;
    const oldStream = localStreamRef.current;
    if (!pc || !oldStream || !isVideo) return;
    const nextFacing = facingMode === "user" ? "environment" : "user";
    try {
      const newStream = await getUserMediaStream(true, false, nextFacing);
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) return;
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(newTrack);
      }
      oldStream.getVideoTracks().forEach((t) => {
        t.stop();
        oldStream.removeTrack(t);
      });
      oldStream.addTrack(newTrack);
      attachLocalStream(oldStream);
      setFacingMode(nextFacing);
    } catch {}
  };

  const statusText = errorMsg
    ? errorMsg
    : callStatus === "connected"
    ? formatDuration(durationSec)
    : callStatus === "reconnecting"
    ? "Reconnecting..."
    : !isCaller && callStatus === "ringing"
    ? isVideo
      ? "Incoming Video Call..."
      : "Incoming Audio Call..."
    : callStatus === "connecting"
    ? "Connecting..."
    : "Ringing...";

  if (minimized) {
    return (
      <div className="fixed bottom-4 right-4 z-[90] w-64 rounded-2xl bg-[#140822]/95 border border-pink-500/40 shadow-2xl shadow-pink-500/20 p-3 backdrop-blur-xl flex items-center justify-between gap-3">
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={session.partner.avatar}
            alt={session.partner.name}
            className="w-10 h-10 rounded-full object-cover border border-pink-500/50"
          />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">{session.partner.name}</p>
            <p className="text-[11px] text-pink-300 font-medium">{statusText}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMinimized(false)}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition"
            title="Expand call"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void finishCall("end")}
            className="p-2 rounded-full bg-red-500 hover:bg-red-600 text-white transition"
            title="End call"
          >
            <PhoneOff className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90] bg-gradient-to-b from-[#090410] via-[#1A0B2E] to-[#090410] flex flex-col justify-between overflow-hidden">
      {/* Hidden audio element ensures audio plays even if video element is hidden */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Remote Video Fullscreen */}
      {isVideo && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            hasRemoteVideo ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
        />
      )}

      {/* Top Bar */}
      <div className="relative z-20 flex items-center justify-between px-5 pt-5">
        <div className="px-3.5 py-1.5 rounded-full bg-black/50 border border-white/15 backdrop-blur-md flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              callStatus === "connected"
                ? "bg-emerald-400"
                : callStatus === "reconnecting"
                ? "bg-amber-400 animate-pulse"
                : "bg-pink-400 animate-pulse"
            }`}
          />
          <span className="text-xs font-bold text-white">
            {session.partner.name} • {statusText}
          </span>
        </div>

        <button
          onClick={() => setMinimized(true)}
          className="p-2.5 rounded-full bg-black/50 hover:bg-black/70 border border-white/15 text-white transition"
          title="Minimize call"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
      </div>

      {/* Local PiP Video */}
      {isVideo && hasLocalVideo && !cameraOff && (
        <div className="absolute top-16 right-4 sm:right-6 z-20 w-28 h-40 sm:w-36 sm:h-52 rounded-2xl overflow-hidden border-2 border-pink-500/70 bg-[#140A24] shadow-2xl">
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover ${
              facingMode === "user" ? "-scale-x-100" : ""
            }`}
          />
        </div>
      )}

      {/* Center Avatar / Status (Audio call or before remote video arrives) */}
      {(!isVideo || !hasRemoteVideo) && (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="relative">
            <div className="absolute -inset-3 rounded-full bg-pink-500/25 blur-xl animate-pulse" />
            <img
              src={session.partner.avatar}
              alt={session.partner.name}
              className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover border-[3px] border-pink-500 shadow-2xl"
            />
          </div>
          <h2 className="text-2xl font-black text-white mt-2">{session.partner.name}</h2>
          <p className="text-sm font-semibold text-zinc-300">{statusText}</p>
        </div>
      )}

      {/* Bottom Controls */}
      <div className="relative z-20 pb-10 pt-4 flex items-center justify-center gap-5 px-6">
        {!isCaller && callStatus === "ringing" ? (
          <>
            <button
              onClick={() => void finishCall("decline")}
              className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-xl shadow-red-500/30 transition active:scale-95"
              title="Decline call"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <button
              onClick={() => void handleAnswerCall()}
              className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center shadow-xl shadow-emerald-500/30 transition active:scale-95 animate-bounce"
              title="Answer call"
            >
              <Phone className="w-7 h-7" />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={toggleMute}
              className={`w-13 h-13 p-3.5 rounded-full transition active:scale-95 ${
                muted
                  ? "bg-pink-500/40 text-white border border-pink-400/60"
                  : "bg-white/15 hover:bg-white/25 text-white"
              }`}
              title={muted ? "Unmute" : "Mute"}
            >
              {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            {isVideo && (
              <>
                <button
                  onClick={toggleCamera}
                  className={`w-13 h-13 p-3.5 rounded-full transition active:scale-95 ${
                    cameraOff
                      ? "bg-pink-500/40 text-white border border-pink-400/60"
                      : "bg-white/15 hover:bg-white/25 text-white"
                  }`}
                  title={cameraOff ? "Turn camera on" : "Turn camera off"}
                >
                  {cameraOff ? (
                    <VideoOff className="w-5 h-5" />
                  ) : (
                    <Video className="w-5 h-5" />
                  )}
                </button>
                <button
                  onClick={() => void flipCamera()}
                  className="w-13 h-13 p-3.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition active:scale-95"
                  title="Flip camera"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              </>
            )}

            <button
              onClick={() => void finishCall("end")}
              className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-xl shadow-red-500/30 transition active:scale-95"
              title="End call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
