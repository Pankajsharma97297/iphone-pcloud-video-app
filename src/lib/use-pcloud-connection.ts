"use client";

import { useEffect, useState } from "react";

export type PCloudConnectionState = "checking" | "connected" | "disconnected" | "error";

const CONNECTION_EVENT = "cloudplay:pcloud-connection";

export function notifyPCloudConnectionChange(state: PCloudConnectionState) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<PCloudConnectionState>(CONNECTION_EVENT, { detail: state }));
}

export function usePCloudConnection() {
  const [state, setState] = useState<PCloudConnectionState>("checking");

  useEffect(() => {
    let active = true;
    let overridden = false;

    const onConnectionChange = (event: Event) => {
      const next = (event as CustomEvent<PCloudConnectionState>).detail;
      if (!next || !active) return;
      overridden = true;
      setState(next);
    };
    window.addEventListener(CONNECTION_EVENT, onConnectionChange);

    fetch("/api/auth/pcloud/status", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Connection status request failed (${response.status}).`);
        }
        const data: { connected?: unknown } = await response.json();
        if (typeof data.connected !== "boolean") {
          throw new Error("Connection status response was invalid.");
        }
        if (active && !overridden) setState(data.connected ? "connected" : "disconnected");
      })
      .catch((error: unknown) => {
        console.error("Could not check the pCloud connection status.", error);
        if (active && !overridden) setState("error");
      });

    return () => {
      active = false;
      window.removeEventListener(CONNECTION_EVENT, onConnectionChange);
    };
  }, []);

  return state;
}
