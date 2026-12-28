import {useState,type FormEvent} from 'react';
import {Button,TextField} from '../ui';
import {generateMatrixRecoveryKey} from './matrixIdentityRecovery';

export function MatrixIdentityRecoveryPanel({recover,disabled}:{recover:(mode:'prepare'|'restore',key:string)=>Promise<void>;disabled:boolean}){
  const [mode,setMode]=useState<'prepare'|'restore'|null>(null);
  const [key,setKey]=useState('');
  const [retained,setRetained]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');

  function select(next:'prepare'|'restore'){
    setMode(next);setKey('');setRetained(false);setNotice('');setError('');
    if(next==='prepare'){
      try{setKey(generateMatrixRecoveryKey());}
      catch(reason){setError(reason instanceof Error?reason.message:'Could not generate a recovery key.');}
    }
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!mode||!key||busy||disabled||mode==='prepare'&&!retained)return;
    setBusy(true);setNotice('');setError('');
    try{
      await recover(mode,key);
      setNotice(mode==='prepare'?'Identity backup confirmed. Keep the recovery key somewhere you can reach without this device.':'Messaging identity restored. Matrix confirmed trust for this device.');
      setKey('');setMode(null);setRetained(false);
    }catch(reason){setError(reason instanceof Error?reason.message:'Messaging recovery failed.');}
    finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl bg-s2 p-4 hairline">
    <h4 className="font-semibold">Messaging identity recovery</h4>
    <p className="text-xs text-ink-2">Set up recovery before you lose access to this device. On a replacement device, sign in to the same Locat account, bind messaging, then enter the saved recovery key. Keep a separate encrypted history export for older messages.</p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={disabled||busy||mode==='prepare'} onClick={()=>select('prepare')}>Create recovery key</Button>
      <Button disabled={disabled||busy||mode==='restore'} onClick={()=>select('restore')}>Restore identity</Button>
    </div>
    {mode&&<form className="space-y-3" onSubmit={event=>void submit(event)}>
      <TextField label={mode==='prepare'?'Save this recovery key':'Saved Matrix recovery key'} value={key} onChange={event=>setKey(event.target.value)} readOnly={mode==='prepare'} reveal autoComplete="off" spellCheck={false} maxLength={256} disabled={busy} required/>
      {mode==='prepare'&&<label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={retained} disabled={busy} onChange={event=>setRetained(event.target.checked)}/> I saved this key somewhere separate from this device.</label>}
      <Button type="submit" variant="primary" loading={busy} disabled={disabled||!key||mode==='prepare'&&!retained}>{mode==='prepare'?'Enable recovery':'Restore and verify this device'}</Button>
    </form>}
    {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
    {notice&&<p role="status" className="text-sm text-ember">{notice}</p>}
  </section>;
}
