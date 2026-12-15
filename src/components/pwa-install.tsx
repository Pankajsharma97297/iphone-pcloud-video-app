"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Download, Share, X } from "lucide-react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};
type PwaState = {
  canPrompt: boolean;
  installed: boolean;
  ios: boolean;
  promptInstall: () => Promise<boolean>;
};

const PwaContext = createContext<PwaState | null>(null);

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    setInstalled(standalone);
    setIos(/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    const displayMode = window.matchMedia("(display-mode: standalone)");
    const onDisplayModeChange = (event: MediaQueryListEvent) => setInstalled(event.matches);
    displayMode.addEventListener?.("change", onDisplayModeChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      displayMode.removeEventListener?.("change", onDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    if (choice.outcome === "accepted") setInstalled(true);
    return choice.outcome === "accepted";
  }, [deferredPrompt]);

  const value = useMemo(() => ({ canPrompt: Boolean(deferredPrompt), installed, ios, promptInstall }), [deferredPrompt, installed, ios, promptInstall]);
  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}

function usePwaInstall() {
  const context = useContext(PwaContext);
  if (!context) throw new Error("PwaInstallControl must be used inside PwaInstallProvider.");
  return context;
}

export function PwaInstallControl({ placement = "header" }: { placement?: "header" | "settings" }) {
  const { canPrompt, installed, ios, promptInstall } = usePwaInstall();
  const [showHelp, setShowHelp] = useState(false);
  const isSettings = placement === "settings";

  async function onInstall() {
    if (canPrompt) {
      const accepted = await promptInstall();
      if (!accepted) setShowHelp(true);
      return;
    }
    setShowHelp(true);
  }

  return <>
    <button className={`btn btn-sm tv-focus pwa-install-button ${isSettings ? "" : "pwa-install-header"}`} onClick={() => void onInstall()} aria-label={installed ? "CloudPlay is installed" : "Install CloudPlay app"}>
      {installed ? <Check size={15}/> : <Download size={15}/>}<span>{installed ? "Installed" : "Install App"}</span>
    </button>
    {showHelp && <div className="pwa-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowHelp(false); }}>
      <section className="card pwa-dialog" role="dialog" aria-modal="true" aria-labelledby="pwa-dialog-title" onKeyDown={(event) => { if (event.key === "Escape") setShowHelp(false); }}>
        <div className="pwa-dialog-head"><div><p className="eyebrow">CLOUDPLAY APP</p><h2 id="pwa-dialog-title">{installed ? "CloudPlay is installed" : "Install CloudPlay"}</h2></div><button className="icon-btn tv-focus" aria-label="Close install help" onClick={() => setShowHelp(false)}><X size={19}/></button></div>
        {installed ? <p className="pwa-help-copy">Open CloudPlay from your home screen or app launcher. It launches in its own app window.</p> : ios ? <div className="pwa-help-copy"><p>On iPhone or iPad, Safari installs web apps from the Share menu:</p><ol><li>Tap <Share size={14} aria-label="Share"/> <strong>Share</strong> in Safari.</li><li>Choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> to finish.</li></ol><small>iOS does not allow websites to open this system sheet automatically.</small></div> : <div className="pwa-help-copy"><p>{canPrompt ? "Your browser supports installing CloudPlay." : "This browser has not offered its install prompt yet. You can still install from its menu when the option appears."}</p><ol><li>Open the browser menu.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</li><li>Confirm to add CloudPlay to your apps.</li></ol><small>On supported Chromium browsers, use the blue Install App button whenever the browser makes the prompt available.</small></div>}
        <div className="pwa-dialog-actions"><button className="btn btn-primary tv-focus" autoFocus onClick={() => setShowHelp(false)}>Got it</button></div>
      </section>
    </div>}
  </>;
}
