import {StrictMode} from 'react';
import {cleanup,render,screen,fireEvent} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {MatrixOwnerProvider} from './matrixOwner';
import {useMatrixOwner,type MatrixHandle} from './matrixOwnerContext';
import {rememberMessaging,resumeMessaging,hasMessagingPin} from './matrixResume';
import {contactTrust} from './matrixTrust';

const request=vi.fn(),open=vi.fn();
vi.mock('./linkClient',()=>({BrowserLinkClient:class {request=request;close(){}}}));
vi.mock('./matrixCryptoSession',()=>({openMatrixCryptoSession:(opts:unknown)=>open(opts)}));
const identity={accountId:'alice',userId:'@alice:test',deviceId:'A',accessToken:'secret'};
const publicKeys={ed25519:'sign',curve25519:'curve'};
const handle={...identity,publicKeys,bind:vi.fn(),close:vi.fn(async()=>{})} as unknown as MatrixHandle;
const status={configured:true,managedProvisioning:true,matrixUserId:identity.userId,
 managedDevice:{deviceId:'A',matrixUserId:identity.userId},device:{deviceId:'A',publicKeys,expiresAt:1}};
afterEach(()=>{cleanup();localStorage.clear();vi.resetAllMocks()});
function Probe(){
 const owner=useMatrixOwner();
 return <button onClick={()=>void owner?.stop()}>{owner?.handle?'active':'off'}</button>;
}
it('reopens once with fresh credentials across StrictMode mount and honors explicit stop',async()=>{
 rememberMessaging(handle);
 expect(localStorage.getItem(localStorage.key(0)!)).not.toContain('secret');
 expect(hasMessagingPin('bob')).toBe(false);
 request.mockResolvedValueOnce(status).mockResolvedValueOnce(identity);
 open.mockResolvedValue(handle);
 const view=render(<StrictMode><MatrixOwnerProvider accountId="alice"><Probe/></MatrixOwnerProvider></StrictMode>);
 fireEvent.click(await screen.findByText('active'));
 await screen.findByText('off');
 expect(hasMessagingPin('alice')).toBe(false);
 view.unmount();
 render(<MatrixOwnerProvider accountId="alice"><Probe/></MatrixOwnerProvider>);
 expect(request).toHaveBeenCalledTimes(2);
 expect(handle.bind).toHaveBeenCalledOnce();
 expect(handle.close).toHaveBeenCalledOnce();
});
it.each([{expiresAt:0},{deviceId:'B'},{publicKeys:{...publicKeys,ed25519:'changed'}}])('blocks changed or revoked devices before provisioning %o',async changes=>{
 rememberMessaging(handle);
 request.mockResolvedValueOnce({...status,device:{...status.device,...changes}});
 await expect(resumeMessaging('alice',new AbortController().signal)).rejects.toThrow('disconnected');
 expect(request).toHaveBeenCalledOnce();
});
it('cancels a mismatched fresh session without opening crypto',async()=>{
 rememberMessaging(handle);
 request.mockResolvedValueOnce(status).mockResolvedValueOnce({...identity,deviceId:'B'}).mockResolvedValueOnce({});
 await expect(resumeMessaging('alice',new AbortController().signal)).rejects.toThrow('identity changed');
 expect(request).toHaveBeenLastCalledWith('matrix/cancel-provision',{accessToken:'secret'});
 expect(open).not.toHaveBeenCalled();
});
it('requires a comparison for the exact local and remote identities',()=>{
 const trust=contactTrust('alice','key');
 trust.record('bob','B','sig');
 expect(trust.matches('bob','B','sig')).toBe(true);
 expect(trust.matches('bob','B','new')).toBe(false);
 expect(contactTrust('alice','changed').matches('bob','B','sig')).toBe(false);
 expect(contactTrust('other','key').matches('bob','B','sig')).toBe(false);
});
