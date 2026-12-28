const keyId=/^[A-Za-z0-9_-]{1,128}$/;
const secrets=new Set(['m.cross_signing.master','m.cross_signing.self_signing','m.cross_signing.user_signing']);
const base64=(value,limit=256)=>typeof value==='string'&&value.length>0&&value.length<=limit&&/^[A-Za-z0-9+/]+={0,2}$/.test(value);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);

export const recoveryAccountTypes=['m.secret_storage.default_key','m.secret_storage.key.*',...secrets];
export function recoveryAccountEvent(event){
  return typeof event==='string'&&(event==='m.secret_storage.default_key'||secrets.has(event)||event.startsWith('m.secret_storage.key.')&&keyId.test(event.slice(21)));
}
export function recoveryRoute(path,method,binding){
  const base='/_matrix/client/v3';
  if(method==='POST'&&path===base+'/keys/device_signing/upload')return {type:'identity'};
  if(method==='POST'&&path===base+'/keys/signatures/upload')return {type:'signature'};
  const prefix=base+'/user/'+encodeURIComponent(binding.matrixUserId)+'/account_data/';
  if(!['GET','PUT'].includes(method)||!path.startsWith(prefix))return null;
  const event=path.slice(prefix.length);
  if(recoveryAccountEvent(event))return {type:'storage',event};
  return null;
}
export function validateRecoveryRequest(route,input,binding){
  const user=binding.matrixUserId;
  const device=binding.matrixDeviceId;
  if(route.type==='identity'){
    return Object.keys(input).length===3&&['master','self_signing','user_signing'].every(usage=>{
      const key=input[usage+'_key'];
      return object(key)&&key.user_id===user&&Array.isArray(key.usage)&&key.usage.length===1&&key.usage[0]===usage&&object(key.keys)&&Object.entries(key.keys).length===1&&Object.entries(key.keys).every(([id,value])=>base64(value,64)&&id==='ed25519:'+value);
    });
  }
  if(route.type==='signature'){
    return Object.keys(input).length===1&&object(input[user])&&Object.entries(input[user]).length>0&&Object.entries(input[user]).length<=2&&Object.entries(input[user]).every(([id,value])=>{
      if(!object(value)||value.user_id!==user||!object(value.signatures?.[user]))return false;
      if(id===device){
        const pins=JSON.parse(binding.publicKeys);
        return value.device_id===device&&['ed25519','curve25519'].every(kind=>typeof value.keys?.[kind+':'+device]==='string'&&value.keys[kind+':'+device].replace(/=+$/,'')===pins[kind]);
      }
      return base64(id,64)&&Array.isArray(value.usage)&&value.usage.length===1&&value.usage[0]==='master'&&value.keys?.['ed25519:'+id]===id;
    });
  }
  if(route.event==='m.secret_storage.default_key')return Object.keys(input).length===1&&keyId.test(input.key??'');
  if(secrets.has(route.event)){
    return Object.keys(input).length===1&&object(input.encrypted)&&Object.entries(input.encrypted).length===1&&Object.entries(input.encrypted).every(([id,payload])=>
      keyId.test(id)&&object(payload)&&Object.keys(payload).length===3&&base64(payload.iv)&&base64(payload.mac)&&base64(payload.ciphertext,512));
  }
  return input.algorithm==='m.secret_storage.v1.aes-hmac-sha2'&&base64(input.iv)&&base64(input.mac)&&Object.keys(input).every(key=>['algorithm','iv','mac','name'].includes(key))&&(input.name===undefined||typeof input.name==='string'&&input.name.length<=80);
}
