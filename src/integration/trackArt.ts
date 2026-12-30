/** Read one bounded ID3v2.3/2.4 APIC frame. Skip transformed or unsupported frames. */
export function trackArt(bytes:Uint8Array){
 if(bytes.length<10||bytes[0]!==73||bytes[1]!==68||bytes[2]!==51||![3,4].includes(bytes[3])||bytes[5]&192)return;
 function size(i:number,sync:boolean){
  let n=0;
  for(const v of bytes.subarray(i,i+4)){if(sync&&v>=128)return -1;n=n*(sync?128:256)+v;}
  return n;
 }
 const end=Math.min(bytes.length,10+size(6,true));
 for(let i=10;i+10<=end;){
  const length=size(i+4,bytes[3]===4),next=i+10+length;
  if(length<=0||next>end)return;
  if(String.fromCharCode(...bytes.subarray(i,i+4))==='APIC'&&!bytes[i+9]){
   const encoding=bytes[i+10],wide=encoding===1||encoding===2;
   let start=i+11;
   while(start<next&&bytes[start])start++;
   start+=2;
   while(start<next&&(bytes[start]||(wide&&bytes[start+1])))start+=wide?2:1;
   start+=wide?2:1;
   if(start+4<next){
    const type=bytes[start]===255&&bytes[start+1]===216?'image/jpeg':bytes[start]===137&&bytes[start+1]===80?'image/png':'';
    if(type)return new Blob([bytes.slice(start,next)],{type});
   }
  }
  i=next;
 }
}
