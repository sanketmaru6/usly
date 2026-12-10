// Safe wrapper around react-native-webrtc & react-native-incall-manager
// Works in Expo Dev Build / APK with full native WebRTC, AND won't crash in Expo Go.
import Constants from "expo-constants";
import { getApiBaseUrl } from "../constants/config";

const isExpoGo = Constants.appOwnership === "expo";

let webrtcPkg: any = null;
let InCallManagerPkg: any = null;

if (!isExpoGo) {
  try {
    webrtcPkg = require("react-native-webrtc");
  } catch {}
  try {
    InCallManagerPkg =
      require("react-native-incall-manager")?.default ??
      require("react-native-incall-manager");
  } catch {}
}

export const isNativeWebRTCAvailable = Boolean(
  webrtcPkg && webrtcPkg.RTCPeerConnection && webrtcPkg.mediaDevices
);

export const NativeRTCView: any = webrtcPkg?.RTCView || null;

export const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.services.mozilla.com:3478" },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
        "turns:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  iceCandidatePoolSize: 10,
};

export async function getNativeIceConfiguration(username: string): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(
      `${getApiBaseUrl()}/api/calls/ice-servers?username=${encodeURIComponent(username)}`,
      { signal: controller.signal }
    );
    if (!response.ok) return ICE_SERVERS;
    const configuration = await response.json();
    return Array.isArray(configuration.iceServers) &&
      configuration.iceServers.length > 0
      ? { ...ICE_SERVERS, ...configuration }
      : ICE_SERVERS;
  } catch (error) {
    console.warn("Could not load relay configuration; using fallback ICE servers.", error);
    return ICE_SERVERS;
  } finally {
    clearTimeout(timeout);
  }
}

export function createNativePeerConnection(configuration: any = ICE_SERVERS): any {
  if (!webrtcPkg?.RTCPeerConnection) {
    throw new Error("Native WebRTC requires a Development Build or APK (not Expo Go).");
  }
  return new webrtcPkg.RTCPeerConnection(configuration);
}

export async function getNativeMediaStream(
  isVideo: boolean,
  isFrontCamera: boolean = true
): Promise<any> {
  if (!webrtcPkg?.mediaDevices) {
    throw new Error("Native WebRTC requires a Development Build or APK (not Expo Go).");
  }

  if (!isVideo) {
    return await webrtcPkg.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
  }

  try {
    return await webrtcPkg.mediaDevices.getUserMedia({
      audio: true,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
        facingMode: isFrontCamera ? "user" : "environment",
      },
    });
  } catch {
    return await webrtcPkg.mediaDevices.getUserMedia({
      audio: true,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 24 },
        facingMode: isFrontCamera ? "user" : "environment",
      },
    });
  }
}

export function switchNativeCamera(stream: any) {
  if (!stream) return;
  const videoTrack = stream.getVideoTracks?.()[0];
  if (videoTrack && typeof videoTrack._switchCamera === "function") {
    videoTrack._switchCamera();
  }
}

export function startNativeCallAudio(isVideo: boolean, isOutgoing: boolean) {
  try {
    InCallManagerPkg?.start?.({
      media: isVideo ? "video" : "audio",
      auto: true,
      ringback: isOutgoing ? "_BUNDLE_" : "",
    });
    InCallManagerPkg?.setForceSpeakerphoneOn?.(isVideo);
  } catch {}
}

export function stopNativeRingback() {
  try {
    InCallManagerPkg?.stopRingback?.();
  } catch {}
}

export function setSpeakerphone(enabled: boolean) {
  try {
    InCallManagerPkg?.setForceSpeakerphoneOn?.(enabled);
  } catch {}
}

export function stopNativeCallAudio() {
  try {
    InCallManagerPkg?.stopRingback?.();
    InCallManagerPkg?.stopRingtone?.();
    InCallManagerPkg?.stop?.();
  } catch {}
}

export function createSessionDescription(desc: any): any {
  return webrtcPkg?.RTCSessionDescription
    ? new webrtcPkg.RTCSessionDescription(desc)
    : desc;
}

export function createIceCandidate(candidate: any): any {
  return webrtcPkg?.RTCIceCandidate
    ? new webrtcPkg.RTCIceCandidate(candidate)
    : candidate;
}
