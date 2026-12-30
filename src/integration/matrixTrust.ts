// Older builds could mark a peer verified on send. Require a completed manual
// SAS check as well as current SDK trust. These are public fingerprints only.
export function contactTrust(scope:string, localSigningKey:string) {
  const key=(peer:string, device:string)=>"locat:sas:v1:"+JSON.stringify([scope,localSigningKey,peer,device]);
  return {
    record(peer:string,device:string,fingerprint:string){
      if(!fingerprint)throw Error("Missing device fingerprint.");
      localStorage.setItem(key(peer,device),fingerprint);
    },
    matches(peer:string,device:string,fingerprint?:string){
      return !!fingerprint && localStorage.getItem(key(peer,device))===fingerprint;
    }
  };
}
