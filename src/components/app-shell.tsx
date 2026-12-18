"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Cloud, FolderOpen, HardDrive, LayoutDashboard, ListMusic, Play, Search, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { usePCloudConnectionDetails } from "@/lib/use-pcloud-connection";
import { PwaInstallControl } from "@/components/pwa-install";

export function getAccountInitials(name: string) {
  const base = name.includes("@") ? name.slice(0, name.indexOf("@")) : name;
  const parts = base.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0] ?? name.trim()).slice(0, 2).toUpperCase() || "CP";
}

const nav = [{href:"/",label:"Dashboard",Icon:LayoutDashboard},{href:"/files",label:"My Files",Icon:FolderOpen},{href:"/player",label:"Media Player",Icon:Play},{href:"/playlists",label:"Playlists",Icon:ListMusic},{href:"/settings",label:"Settings",Icon:Settings}];
export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { state: pcloudState, account: pcloudAccount } = usePCloudConnectionDetails();
  const pcloudLabel = pcloudState === "connected" ? "pCloud connected" : pcloudState === "checking" ? "Checking pCloud..." : pcloudState === "error" ? "Connection status unavailable" : "pCloud not connected";
  const dotClass = pcloudState === "connected" ? "dot connected" : pcloudState === "error" ? "dot error" : "dot";
  const profileName = pcloudState === "connected" && pcloudAccount?.name ? pcloudAccount.name : "Guest";
  const profileInitials = pcloudState === "connected" && pcloudAccount?.name ? getAccountInitials(pcloudAccount.name) : "CP";
  const profileTitle = pcloudState === "connected" && pcloudAccount
    ? `${pcloudAccount.name}${pcloudAccount.email && pcloudAccount.email !== pcloudAccount.name ? ` (${pcloudAccount.email})` : ""}`
    : "Not connected to pCloud";
  return <div className="shell">
    <aside className="sidebar" aria-label="Primary navigation">
      <Link href="/" className="brand"><span className="brand-icon"><Cloud size={21}/></span>CloudPlay</Link>
      <div className="nav-label">LIBRARY</div>
      {nav.map(({href,label,Icon})=><Link key={href} href={href} aria-current={path===href?"page":undefined} className={`nav-link tv-focus ${path===href?"active":""}`}><Icon size={18}/>{label}</Link>)}
      <div className="storage"><div className="storage-top"><span><HardDrive size={14} style={{verticalAlign:"-2px",marginRight:5}}/>Storage</span><span>—</span></div><div className="storage-bar"><span style={{width:0}}/></div><small>{pcloudState==="connected"?<Link className="text-link" href="/">View live usage on Dashboard</Link>:"Connect pCloud to view usage"}</small></div>
      <div className="connection" aria-live="polite"><span className={dotClass}/>{pcloudLabel}</div>
    </aside>
    <main className="main">
      <header className="topbar">
        <Link href="/" className="mobile-head" aria-label="CloudPlay home"><span className="brand-icon"><Cloud size={19}/></span><span className="mobile-head-text">CloudPlay</span></Link>
        <label className="search"><Search size={17}/><input aria-label="Search your library" placeholder="Search your library..." onKeyDown={e=>{if(e.key==="Enter")location.href=`/files?q=${encodeURIComponent(e.currentTarget.value)}`}}/><kbd className="search-shortcut" style={{fontSize:10,color:"#94a3b8"}}>⌘ K</kbd></label>
        <div className="top-actions"><PwaInstallControl/><span className="connection" aria-live="polite" title={pcloudLabel}><span className={dotClass}/><span className="connection-text">{pcloudLabel}</span></span><button className="icon-btn tv-focus" aria-label="Notifications"><Bell size={18}/></button><div className="profile" title={profileTitle}><span className="avatar">{profileInitials}</span><span className="profile-name">{profileName}</span></div></div>
      </header>
      {children}
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation">{nav.map(({href,label,Icon})=><Link key={href} href={href} aria-current={path===href?"page":undefined} className={`tv-focus ${path===href?"active":""}`}><Icon/><span>{label}</span></Link>)}</nav>
  </div>;
}
export function PageHeading({ eyebrow="YOUR LIBRARY", title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{description&&<p className="subheading">{description}</p>}</div>{action}</div>;
}
