import {Button} from "@/ui";
export function NearbyDrop(){
 return /LocatAndroid\//.test(navigator.userAgent) && <div className="surface-card rounded-2xl p-4 space-y-2"><h2 className="font-semibold">Nearby Drop</h2><p className="text-sm text-ink-2">Choose Quick Share or Bluetooth and confirm the receiving device. Locat does not upload this file.</p><Button onClick={()=>{window.location.href="locat-action://nearby";}}>Choose file</Button></div>;
}
