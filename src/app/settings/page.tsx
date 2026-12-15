"use client";
import { useEffect, useState } from "react";
import { Cloud, Download, LogOut, ShieldCheck, SlidersHorizontal, UserRound } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { PCloudBanner, SettingsRows } from "@/components/ui";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";
import { PwaInstallControl } from "@/components/pwa-install";
export default function SettingsPage(){
  const [section,setSection]=useState("Account");
  const [playlistStatus,setPlaylistStatus]=useState("Checking playlist storage…");
  const [signingOut,setSigningOut]=useState(false);
  const [signOutError,setSignOutError]=useState("");
  const pcloudState=usePCloudConnection();
  useEffect(()=>{if(pcloudState!=="connected"){setPlaylistStatus(pcloudState==="checking"?"Checking playlist storage…":"Connect pCloud to check playlist storage.");return}let active=true;fetch("/api/playlists",{cache:"no-store"}).then(async response=>{const data=await response.json() as {playlists?:unknown[];error?:string};if(!response.ok)throw new Error(data.error||"Could not access playlist storage.");if(active)setPlaylistStatus(`${data.playlists?.length??0} playlists loaded from Supabase.`)}).catch(error=>{if(active)setPlaylistStatus(error instanceof Error?error.message:"Could not access playlist storage.")});return()=>{active=false}},[pcloudState]);
  const pcloudLabel=pcloudState==="connected"?"Connected to pCloud":pcloudState==="checking"?"Checking connection...":pcloudState==="error"?"Could not verify connection":"Not connected";
  async function signOut(){
    setSigningOut(true);
    setSignOutError("");
    try{
      const response=await fetch("/api/auth/pcloud/signout",{method:"POST"});
      if(!response.ok)throw new Error("Could not sign out of pCloud. Please try again.");
      window.location.reload();
    }catch(error){
      setSignOutError(error instanceof Error?error.message:"Could not sign out of pCloud. Please try again.");
      setSigningOut(false);
    }
  }
  return <div className="content">
    <PageHeading eyebrow="PREFERENCES" title="Settings" description="Manage your connections and playback experience."/>
    <div className="settings-grid">
      <aside className="card settings-nav">
        {[["Account",UserRound],["Connections",Cloud],["Playback",SlidersHorizontal],["App & install",Download],["Privacy",ShieldCheck]].map(([name,Icon])=>{
          const I=Icon as typeof UserRound;
          return <button key={name as string} onClick={()=>setSection(name as string)} className={`tv-focus ${section===name?"active":""}`}><I size={15} style={{verticalAlign:"-3px",marginRight:8}}/>{name as string}</button>;
        })}
      </aside>
      <section className="card settings-content">
        <h2>{section}</h2>
        <p>Configure your CloudPlay {section.toLowerCase()} preferences.</p>
        {section==="Account"||section==="Connections"?
          <>
            {pcloudState!=="connected"&&<PCloudBanner/>}
            <div className="setting-row">
              <div><strong>pCloud account</strong><small aria-live="polite">{pcloudLabel}</small></div>
              {pcloudState==="connected"?
                <button className="btn btn-sm tv-focus" disabled={signingOut} onClick={()=>void signOut()}><LogOut size={14}/>{signingOut?"Signing out…":"Sign out"}</button>:
                pcloudState==="disconnected"?
                  <a className="btn btn-sm btn-primary tv-focus" href="/api/auth/pcloud"><Cloud size={14}/>Connect</a>:
                  <button className="btn btn-sm tv-focus" onClick={()=>window.location.reload()}>Retry status check</button>}
            </div>
            {signOutError&&<p className="notice" role="alert">{signOutError}</p>}
            <div className="setting-row"><div><strong>Playlist sync</strong><small>{playlistStatus}</small></div><span style={{fontSize:11,color:playlistStatus.includes("loaded")?"#16a34a":"#64748b"}}>{playlistStatus.includes("loaded")?"Connected":"Status"}</span></div>
          </>:
          section==="Playback"?<SettingsRows/>:
          section==="App & install"?
            <div className="pwa-settings"><div><strong>Install CloudPlay</strong><small>Add CloudPlay to your home screen or app launcher. The installed app opens in a standalone window.</small></div><PwaInstallControl placement="settings"/><p className="pwa-install-status">Android and desktop browsers show the native install prompt when available. On iPhone and iPad, use Safari’s Share menu and choose Add to Home Screen.</p></div>:
            <>
              <div className="setting-row">
                <div><strong>Sign out</strong><small>Disconnect your pCloud account.</small></div>
                <button className="btn btn-sm tv-focus" disabled={pcloudState!=="connected"||signingOut} onClick={()=>void signOut()}><LogOut size={14}/>{signingOut?"Signing out…":"Sign out"}</button>
              </div>
              {signOutError&&<p className="notice" role="alert">{signOutError}</p>}
            </>}
      </section>
    </div>
  </div>;
}
