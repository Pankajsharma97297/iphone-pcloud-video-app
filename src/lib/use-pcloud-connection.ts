"use client";

import { useEffect, useState } from "react";

export type PCloudConnectionState = "checking" | "connected" | "disconnected" | "error";

export type PCloudAccountInfo = {
  name: string;
  email: string | null;
  userId: string | null;
  region: "US" | "Europe" | null;
};

export type PCloudConnectionDetails = {
  state: PCloudConnectionState;
  account: PCloudAccountInfo | null;
};

const CONNECTION_EVENT = "cloudplay:pcloud-connection";

export function notifyPCloudConnectionChange(state: PCloudConnectionState) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<PCloudConnectionState>(CONNECTION_EVENT, { detail: state }));
}

function parseAccountInfo(raw: unknown): PCloudAccountInfo | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.name !== "string" || !candidate.name.trim()) return null;
  return {
    name: candidate.name.trim(),
    email: typeof candidate.email === "string" && candidate.email.trim() ? candidate.email.trim() : null,
    userId: typeof candidate.userId === "string" && candidate.userId.trim() ? candidate.userId.trim() : null,
    region: candidate.region === "US" || candidate.region === "Europe" ? candidate.region : null,
  };
}

export function usePCloudConnectionDetails(): PCloudConnectionDetails {
  const [details, setDetails] = useState<PCloudConnectionDetails>({ state: "checking", account: null });

  useEffect(() => {
    let active = true;
    let overridden = false;

    const onConnectionChange = (event: Event) => {
      const next = (event as CustomEvent<PCloudConnectionState>).detail;
      if (!next || !active) return;
      overridden = true;
      setDetails((current) => ({
        state: next,
        account: next === "connected" ? current.account : null,
      }));
    };
    window.addEventListener(CONNECTION_EVENT, onConnectionChange);

    fetch("/api/auth/pcloud/status", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Connection status request failed (${response.status}).`);
        }
        const data: { connected?: unknown; account?: unknown } = await response.json();
        if (typeof data.connected !== "boolean") {
          throw new Error("Connection status response was invalid.");
        }
        if (active && !overridden) {
          setDetails({
            state: data.connected ? "connected" : "disconnected",
            account: data.connected ? parseAccountInfo(data.account) : null,
          });
        }
      })
      .catch((error: unknown) => {
        console.error("Could not check the pCloud connection status.", error);
        if (active && !overridden) setDetails({ state: "error", account: null });
      });

    return () => {
      active = false;
      window.removeEventListener(CONNECTION_EVENT, onConnectionChange);
    };
  }, []);

  return details;
}

export function usePCloudConnection(): PCloudConnectionState {
  return usePCloudConnectionDetails().state;
}
