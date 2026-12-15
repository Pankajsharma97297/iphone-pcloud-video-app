import { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
export const PCLOUD_OAUTH_STATE_COOKIE = "cloudplay_pcloud_oauth_state";
export function consumeOAuthState(request:NextRequest,receivedState:string){
  const expected=request.cookies.get(PCLOUD_OAUTH_STATE_COOKIE)?.value;
  if(!expected||expected.length!==receivedState.length)return false;
  const expectedBytes=Buffer.from(expected,"utf8");
  const receivedBytes=Buffer.from(receivedState,"utf8");
  return expectedBytes.length===receivedBytes.length&&timingSafeEqual(expectedBytes,receivedBytes);
}
