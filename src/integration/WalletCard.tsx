import {CreditCard,FileText,Ticket} from 'lucide-react';
import {maskIdentifier,type WalletRecord} from '../lib/walletRecords';

export function WalletCard({name,record}:{name:string;record:WalletRecord}){
  const Icon=record.kind==='card'?CreditCard:record.kind==='pass'?Ticket:FileText;
  const category=record.kind==='card'?'Payment card':record.kind==='pass'?record.category:record.category;
  const issuer=record.kind==='card'?record.bank:record.issuer;
  const identifier=record.kind==='card'?'•••• '+record.last4:maskIdentifier(record.kind==='pass'?record.reference:record.maskedNumber);
  const expiry=record.kind==='pass'?record.validUntil:record.expiry;
  return <div className="flex min-h-36 flex-col justify-between gap-4 rounded-xl border border-line bg-s2 p-4 sm:p-5">
    <div className="flex min-w-0 items-start gap-3">
      <span className="rounded-lg bg-s3 p-2 text-ember"><Icon aria-hidden="true" className="size-5"/></span>
      <div className="min-w-0">
        <p className="text-xs capitalize text-ink-2">{category}</p>
        <h2 className="break-words text-base font-semibold">{name}</h2>
      </div>
    </div>
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        {identifier&&<p className="break-all font-mono text-sm tracking-wide">{identifier}</p>}
        {issuer&&<p className="break-words text-xs text-ink-2">{issuer}</p>}
      </div>
      {expiry&&<p className="text-xs text-ink-2">{record.kind==='pass'?'Valid until':'Expires'} {expiry}</p>}
    </div>
  </div>;
}
