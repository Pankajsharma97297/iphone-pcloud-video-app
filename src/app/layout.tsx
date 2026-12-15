import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app-shell";
import { TVNavigation } from "@/components/tv-navigation";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { PwaInstallProvider } from "@/components/pwa-install";
import "./globals.css";
export const metadata: Metadata = { title: "CloudPlay — Your media, in one place", description: "Browse and play your pCloud media library.", applicationName:"CloudPlay", manifest:"/manifest.webmanifest", appleWebApp:{capable:true,title:"CloudPlay",statusBarStyle:"default"}, icons:{icon:[{url:"/icons/icon-192.png",sizes:"192x192",type:"image/png"},{url:"/icons/icon-512.png",sizes:"512x512",type:"image/png"},{url:"/icon.svg",type:"image/svg+xml"}],apple:{url:"/icons/icon-180.png",sizes:"180x180",type:"image/png"}} };
export const viewport: Viewport = { themeColor:"#1769FF", width:"device-width", initialScale:1, viewportFit:"cover" };
const PWA_BOOTSTRAP_SCRIPT = `(function(){if(typeof window==="undefined")return;window.__cloudplayDeferredInstallPrompt=null;window.__cloudplayAppInstalled=false;window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__cloudplayDeferredInstallPrompt=e;window.dispatchEvent(new Event("cloudplay:beforeinstallprompt"));});window.addEventListener("appinstalled",function(){window.__cloudplayDeferredInstallPrompt=null;window.__cloudplayAppInstalled=true;window.dispatchEvent(new Event("cloudplay:appinstalled"));});})();`;

export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><head><script dangerouslySetInnerHTML={{__html:PWA_BOOTSTRAP_SCRIPT}}/></head><body suppressHydrationWarning><PwaInstallProvider><ServiceWorkerRegister/><TVNavigation/><AppShell>{children}</AppShell></PwaInstallProvider></body></html>}
