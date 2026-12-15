"use client";

import { useEffect } from "react";

export type ServiceWorkerStatus = "checking" | "ready" | "unsupported" | "insecure" | "error";

declare global {
  interface Window {
    __cloudplaySwStatus?: ServiceWorkerStatus;
  }
}

function publishServiceWorkerStatus(status: ServiceWorkerStatus) {
  window.__cloudplaySwStatus = status;
  window.dispatchEvent(new CustomEvent<ServiceWorkerStatus>("cloudplay:sw-status", { detail: status }));
}

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!window.isSecureContext) {
      publishServiceWorkerStatus("insecure");
      return;
    }
    if (!("serviceWorker" in navigator)) {
      publishServiceWorkerStatus("unsupported");
      return;
    }

    let active = true;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        if (active) publishServiceWorkerStatus("ready");
      })
      .catch((error: unknown) => {
        console.error("Could not register the CloudPlay service worker.", error);
        if (active) publishServiceWorkerStatus("error");
      });

    return () => {
      active = false;
    };
  }, []);
  return null;
}
