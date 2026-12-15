import { NextRequest, NextResponse } from "next/server";
import { isPCloudConfigured } from "@/lib/env";
import { randomBytes } from "node:crypto";
import { PCLOUD_OAUTH_STATE_COOKIE } from "@/lib/pcloud-oauth";
export async function GET(request:NextRequest){
  if(!isPCloudConfigured()) return NextResponse.json({error:"pCloud OAuth is not configured. Set PCLOUD_CLIENT_ID, PCLOUD_CLIENT_SECRET and PCLOUD_REDIRECT_URI."},{status:503});
  let redirectUri:URL;
  try{redirectUri=new URL(process.env.PCLOUD_REDIRECT_URI!)}catch{return NextResponse.json({error:"PCLOUD_REDIRECT_URI must be an absolute URL."},{status:503})}
  if(redirectUri.origin!==request.nextUrl.origin){
    return NextResponse.json({error:`Open CloudPlay at ${redirectUri.origin} so the OAuth state cookie reaches the registered callback on the same origin.`},{status:400});
  }
  const url=new URL("https://my.pcloud.com/oauth2/authorize");
  url.searchParams.set("client_id",process.env.PCLOUD_CLIENT_ID!);
  url.searchParams.set("response_type","code");
  url.searchParams.set("redirect_uri",redirectUri.toString());
  const state=randomBytes(32).toString("hex");
  url.searchParams.set("state",state);
  const response=NextResponse.redirect(url);
  // Cookies are not scoped by port. A host-only cookie with Path=/ is sent
  // back to the callback for localhost, including when the dev port changes.
  response.cookies.set(PCLOUD_OAUTH_STATE_COOKIE,state,{httpOnly:true,secure:process.env.NODE_ENV==="production"||request.nextUrl.protocol==="https:",sameSite:"lax",path:"/",maxAge:600});
  return response;
}
