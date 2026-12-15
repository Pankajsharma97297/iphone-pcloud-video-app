"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Download, Share, X } from "lucide-react";
import type { ServiceWorkerStatus } from "@/components/service-worker-register";

type InstallPromptOutcome = "accepted" | "dismissed" | "unavailable";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type PwaState = {
  canPrompt: boolean;
  installed: boolean;
  ios: boolean;
  dismissed: boolean;
  swStatus: ServiceWorkerStatus;
  statusMessage: string;
  promptInstall: () => Promise<InstallPromptOutcome>;
};

declare global {
  interface Window {
    __cloudplayDeferredInstallPrompt?: InstallPromptEvent | null;
    __cloudplayAppInstalled?: boolean;
  }
}

const STANDALONE_QUERIES = [
  "(display-mode: standalone)",
  "(display-mode: minimal-ui)",
  "(display-mode: window-controls-overlay)",
];

function isRunningStandalone() {
  const matchesDisplayMode = STANDALONE_QUERIES.some((query) => window.matchMedia(query).matches);
  const navigatorStandalone = "standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return matchesDisplayMode || navigatorStandalone || Boolean(window.__cloudplayAppInstalled);
}

export function getInstallStatusMessage({
  installed,
  canPrompt,
  dismissed,
  ios,
  swStatus,
}: {
  installed: boolean;
  canPrompt: boolean;
  dismissed: boolean;
  ios: boolean;
  swStatus: ServiceWorkerStatus;
}) {
  if (installed) {
    return "CloudPlay is already installed on this device. Open it from your app launcher, desktop, or home screen.";
  }
  if (canPrompt) {
    return "Chrome can install CloudPlay as an app. Click Install App to open Chrome’s install prompt.";
  }
  if (dismissed) {
    return "Chrome’s install prompt was dismissed. You can still install CloudPlay from Chrome’s address bar icon or browser menu when available.";
  }
  if (ios) {
    return "On iPhone or iPad, open Safari’s Share menu and choose Add to Home Screen.";
  }
  if (swStatus === "insecure") {
    return "Chrome requires HTTPS or localhost to offer app installation.";
  }
  if (swStatus === "unsupported") {
    return "This browser does not support service workers required for Chrome app installation.";
  }
  if (swStatus === "error") {
    return "CloudPlay’s service worker could not register, so Chrome cannot offer app installation right now.";
  }
  return "Chrome is not offering an install prompt for this tab right now. CloudPlay may already be installed, you may have recently dismissed the prompt, or this browser does not support install prompts.";
}

const PwaContext = createContext<PwaState | null>(null);

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [swStatus, setSwStatus] = useState<ServiceWorkerStatus>("checking");

  useEffect(() => {
    setInstalled(isRunningStandalone());
    setIos(/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

    if (window.__cloudplayDeferredInstallPrompt) {
      setDeferredPrompt(window.__cloudplayDeferredInstallPrompt);
    }
    if (window.__cloudplaySwStatus) {
      setSwStatus(window.__cloudplaySwStatus);
    }

    const syncCapturedPrompt = () => {
      if (window.__cloudplayDeferredInstallPrompt) {
        setDeferredPrompt(window.__cloudplayDeferredInstallPrompt);
        setDismissed(false);
      }
    };

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as InstallPromptEvent;
      window.__cloudplayDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
      setDismissed(false);
    };

    const onInstalled = () => {
      window.__cloudplayDeferredInstallPrompt = null;
      window.__cloudplayAppInstalled = true;
      setInstalled(true);
      setDeferredPrompt(null);
      setDismissed(false);
    };

    const onSwStatus = (event: Event) => {
      const detail = (event as CustomEvent<ServiceWorkerStatus>).detail;
      if (detail) setSwStatus(detail);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("cloudplay:beforeinstallprompt", syncCapturedPrompt);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("cloudplay:appinstalled", onInstalled);
    window.addEventListener("cloudplay:sw-status", onSwStatus);

    const mediaQueries = STANDALONE_QUERIES.map((query) => window.matchMedia(query));
    const onDisplayModeChange = () => setInstalled(isRunningStandalone());
    mediaQueries.forEach((query) => query.addEventListener?.("change", onDisplayModeChange));

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("cloudplay:beforeinstallprompt", syncCapturedPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener("cloudplay:appinstalled", onInstalled);
      window.removeEventListener("cloudplay:sw-status", onSwStatus);
      mediaQueries.forEach((query) => query.removeEventListener?.("change", onDisplayModeChange));
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<InstallPromptOutcome> => {
    const activePrompt = deferredPrompt ?? window.__cloudplayDeferredInstallPrompt ?? null;
    if (!activePrompt) return "unavailable";

    window.__cloudplayDeferredInstallPrompt = null;
    setDeferredPrompt(null);

    try {
      await activePrompt.prompt();
      const choice = await activePrompt.userChoice;
      if (choice.outcome === "accepted") {
        window.__cloudplayAppInstalled = true;
        setInstalled(true);
        setDismissed(false);
        return "accepted";
      }
      setDismissed(true);
      return "dismissed";
    } catch {
      return "unavailable";
    }
  }, [deferredPrompt]);

  const canPrompt = Boolean(deferredPrompt);
  const statusMessage = useMemo(
    () => getInstallStatusMessage({ installed, canPrompt, dismissed, ios, swStatus }),
    [installed, canPrompt, dismissed, ios, swStatus],
  );

  const value = useMemo(
    () => ({ canPrompt, installed, ios, dismissed, swStatus, statusMessage, promptInstall }),
    [canPrompt, installed, ios, dismissed, swStatus, statusMessage, promptInstall],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}

export function usePwaInstall() {
  const context = useContext(PwaContext);
  if (!context) throw new Error("PwaInstallControl must be used inside PwaInstallProvider.");
  return context;
}

export function PwaInstallControl({ placement = "header" }: { placement?: "header" | "settings" }) {
  const { canPrompt, installed, ios, dismissed, statusMessage, promptInstall } = usePwaInstall();
  const [showHelp, setShowHelp] = useState(false);
  const isSettings = placement === "settings";

  async function onInstall() {
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome !== "accepted") {
        setShowHelp(true);
      }
      return;
    }
    setShowHelp(true);
  }

  const dialogTitle = installed
    ? "CloudPlay is already installed"
    : dismissed
      ? "Install prompt dismissed"
      : ios
        ? "Install CloudPlay on iOS"
        : "Chrome install prompt unavailable";

  return <>
    <button className={`btn btn-sm tv-focus pwa-install-button ${isSettings ? "" : "pwa-install-header"}`} onClick={() => void onInstall()} aria-label={installed ? "CloudPlay is installed" : "Install CloudPlay app"}>
      {installed ? <Check size={15}/> : <Download size={15}/>}<span>{installed ? "Installed" : "Install App"}</span>
    </button>
    {showHelp && <div className="pwa-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowHelp(false); }}>
      <section className="card pwa-dialog" role="dialog" aria-modal="true" aria-labelledby="pwa-dialog-title" onKeyDown={(event) => { if (event.key === "Escape") setShowHelp(false); }}>
        <div className="pwa-dialog-head"><div><p className="eyebrow">CLOUDPLAY APP</p><h2 id="pwa-dialog-title">{dialogTitle}</h2></div><button className="icon-btn tv-focus" aria-label="Close install help" onClick={() => setShowHelp(false)}><X size={19}/></button></div>
        {installed ? (
          <p className="pwa-help-copy">{statusMessage}</p>
        ) : ios ? (
          <div className="pwa-help-copy">
            <p>On iPhone or iPad, Safari installs web apps from the Share menu:</p>
            <ol>
              <li>Tap <Share size={14} aria-label="Share"/> <strong>Share</strong> in Safari.</li>
              <li>Choose <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> to finish.</li>
            </ol>
            <small>iOS does not allow websites to open this system sheet automatically.</small>
          </div>
        ) : (
          <div className="pwa-help-copy">
            <p>{statusMessage}</p>
            <ol>
              <li>Look for the install or <strong>Open in CloudPlay</strong> icon on the right side of Chrome’s address bar.</li>
              <li>Or open Chrome’s menu and choose <strong>Cast, save, and share</strong> → <strong>Install CloudPlay</strong> (or <strong>Install page as app</strong>).</li>
            </ol>
            <small>When Chrome marks this page eligible for installation, clicking Install App launches Chrome’s native install prompt directly.</small>
          </div>
        )}
        <div className="pwa-dialog-actions"><button className="btn btn-primary tv-focus" autoFocus onClick={() => setShowHelp(false)}>Got it</button></div>
      </section>
    </div>}
  </>;
}
