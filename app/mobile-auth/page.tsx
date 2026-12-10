"use client";

import React, { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";

declare global {
  interface Window {
    google?: any;
    ReactNativeWebView?: {
      postMessage: (data: string) => void;
    };
  }
}

const GOOGLE_CLIENT_ID =
  "963877981586-g5n030jlfrd5o7cbdgcle3n3nu9j7vhs.apps.googleusercontent.com";

function parseJwt(token: string) {
  try {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

export default function MobileGoogleAuthPage() {
  const btnRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Loading Google Sign-In...");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const redirectUri = params.get("redirect") || "usly://auth";
    const stateParam = params.get("state") || "";

    const handleCredential = (response: any) => {
      const payload = response?.credential ? parseJwt(response.credential) : null;
      if (payload?.email) {
        setStatus("Signing you into Usly...");
        const userName = payload.name || payload.given_name || payload.email.split("@")[0];
        const userPicture = payload.picture || "";

        if (window.ReactNativeWebView?.postMessage) {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: "usly_google_auth",
              state: stateParam,
              email: payload.email,
              name: userName,
              picture: userPicture,
            })
          );
          return;
        }

        const sep = redirectUri.includes("?") ? "&" : "?";
        const target =
          `${redirectUri}${sep}` +
          `email=${encodeURIComponent(payload.email)}` +
          `&name=${encodeURIComponent(userName)}` +
          `&picture=${encodeURIComponent(userPicture)}`;
        window.location.href = target;
      } else {
        setStatus("Could not verify Google account. Please try again.");
      }
    };

    const initGsi = () => {
      if (!window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
      });
      if (btnRef.current) {
        btnRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(btnRef.current, {
          type: "standard",
          theme: "filled_blue",
          size: "large",
          text: "continue_with",
          shape: "pill",
          width: 300,
        });
      }
      setStatus("Tap Continue with Google below");
      try {
        window.google.accounts.id.prompt();
      } catch {}
    };

    if (window.google?.accounts?.id) {
      initGsi();
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = initGsi;
      document.body.appendChild(script);
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#090410] text-white flex flex-col items-center justify-center p-6 text-center">
      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#FF4B72] to-[#9333EA] p-0.5 mb-4 flex items-center justify-center">
        <div className="w-full h-full bg-[#090410] rounded-[14px] flex items-center justify-center">
          <Heart className="w-7 h-7 text-[#FF4B72] fill-[#FF4B72]" />
        </div>
      </div>
      <h1 className="text-2xl font-black mb-2">Usly Google Sign-In</h1>
      <p className="text-sm text-zinc-400 mb-6">{status}</p>
      <div ref={btnRef} className="min-h-[44px] flex justify-center" />
    </div>
  );
}
