import type { MatrixHandle } from "./matrixOwnerContext";
import { BrowserLinkClient } from "./linkClient";

type Pin = Pick<MatrixHandle,"userId"|"deviceId"|"publicKeys">;
const key = (account:string) => "locat:resume:v1:"+account;
export function forgetMessaging(account:string) {
  try { localStorage.removeItem(key(account)); } catch { /* unavailable storage */ }
}
export function rememberMessaging(handle:MatrixHandle) {
  const {accountId,userId,deviceId,publicKeys}=handle;
  if (!publicKeys?.ed25519 || !publicKeys.curve25519) return false;
  try {
    localStorage.setItem(key(accountId),JSON.stringify({userId,deviceId,publicKeys:{
      ed25519:publicKeys.ed25519,curve25519:publicKeys.curve25519
    }}));
    return true;
  } catch { return false; }
}
export function hasMessagingPin(account:string) {
  try { return !!account && !!localStorage.getItem(key(account)); } catch { return false; }
}

export async function resumeMessaging(accountId:string,signal:AbortSignal):Promise<MatrixHandle>{
  const raw=localStorage.getItem(key(accountId));
  if(!raw)throw Error("Messaging is stopped.");
  const pin:Pin=JSON.parse(raw);
  const link=new BrowserLinkClient(accountId);
  let issued:{userId:string;deviceId:string;accessToken:string}|undefined;
  let handle:MatrixHandle|undefined, bound=false;
  const check=()=>{
    signal.throwIfAborted();
    if(localStorage.getItem(key(accountId))!==raw)throw Error("Messaging preference changed.");
  };
  try {
    check();
    const status=await link.request("matrix/status");
    check();
    const device=status.device, managed=status.managedDevice;
    if(!status.configured || !status.managedProvisioning || !managed || !device ||
       !(device.expiresAt>0) || !pin.publicKeys?.ed25519 || !pin.publicKeys.curve25519 ||
       managed.deviceId!==pin.deviceId || managed.matrixUserId!==pin.userId ||
       status.matrixUserId!==pin.userId || device.deviceId!==pin.deviceId ||
       device.publicKeys?.ed25519!==pin.publicKeys.ed25519 ||
       device.publicKeys?.curve25519!==pin.publicKeys.curve25519)
      throw Error("This device is disconnected or its keys changed. Review messaging setup.");
    if(managed.operationActive)throw Error("Device setup is already in progress.");
    const {openMatrixCryptoSession}=await import("./matrixCryptoSession");
    check();
    const result=await link.request("matrix/provision",{});
    issued=result;
    check();
    if(result.userId!==pin.userId || result.deviceId!==pin.deviceId || !result.accessToken)
      throw Error("Messaging identity changed. Review this device.");
    handle=await openMatrixCryptoSession({accountId,userId:pin.userId,deviceId:pin.deviceId,accessToken:result.accessToken,
      expectedPublicKeys:pin.publicKeys,resume:true},signal);
    check();
    await handle.bind();
    bound=true;
    check();
    return handle;
  } catch(error) {
    await handle?.close().catch(()=>{});
    if(issued?.accessToken&&!bound)await link.request("matrix/cancel-provision",{accessToken:issued.accessToken}).catch(()=>{});
    throw error;
  } finally {link.close();}
}
