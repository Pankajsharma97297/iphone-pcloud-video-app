"use client";

import { useEffect, useState } from "react";

type ConnectionState = "checking" | "connected" | "disconnected" | "error";

export function usePCloudConnection() {
  const [state, setState] = useState<ConnectionState>("checking");

  useEffect(() => {
    let active = true;

    fetch("/api/auth/pcloud/status", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Connection status request failed (${response.status}).`);
        }
        const data: { connected?: unknown } = await response.json();
        if (typeof data.connected !== "boolean") {
          throw new Error("Connection status response was invalid.");
        }
        if (active) setState(data.connected ? "connected" : "disconnected");
      })
      .catch((error: unknown) => {
        console.error("Could not check the pCloud connection status.", error);
        if (active) setState("error");
      });

    return () => {
      active = false;
    };
  }, []);

  return state;
}
