/** FFmpeg -progress parser. Only bounded numeric metrics may reach diagnostics. */
export function mediaProgress(emit) {
 let line='',discard=false,metrics={};
 const decoder=new TextDecoder('utf-8');
 const fields={frame:'frames',fps:'fps',out_time_us:'outputSeconds',total_size:'outputBytes',speed:'speed'};
 function consume(){
  const separator=line.indexOf('=');
  if(separator<0)return;
  const key=line.slice(0,separator),value=line.slice(separator+1).trim();
  if(key==='progress'){
   if(['continue','end'].includes(value)){if(Object.keys(metrics).length)emit('worker_progress',{...metrics,complete:value==='end'});metrics={};}
   return;
  }
  if(!Object.hasOwn(fields,key))return;
  const normalized=key==='speed'?value.replace(/x$/,''):value;
  if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized))return;
  const number=Number(normalized);
  if(!Number.isFinite(number)||number<0||number>Number.MAX_SAFE_INTEGER)return;
  metrics[fields[key]]=key==='out_time_us'?number/1e6:number;
 }
 return chunk=>{
  const text=typeof chunk==='string'?chunk:decoder.decode(chunk,{stream:true});
  for(const character of text){
   if(character==='\n'){
    if(!discard)consume();line='';discard=false;
   }else if(!discard){if(line.length>=256){line='';discard=true;}else line+=character;}
  }
 };
}
