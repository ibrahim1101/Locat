import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {Together} from './Together';
import {accountRequest} from './accountRequest';
vi.mock('./accountRequest',()=>({accountRequest:vi.fn()}));
it('lets only accepted contacts join and queues only the selected title and size',async()=>{
 const session={id:'s',revision:0,playing:false,position:0,present:true,queue:[]};
 const api=vi.mocked(accountRequest);
 api.mockResolvedValueOnce({contacts:[{user:{id:'p',displayName:'Peer'},status:'accepted'},{user:{id:'q',displayName:'Pending'},status:'pending'}]}).mockResolvedValue(session);
 const item={kind:'video' as const,id:'local-secret',name:'Sample.mp4',album:'Personal',size:15,file:new Blob(['secret']),position:0,addedAt:1,favorite:false};
 const ui=render(<Together account="a" kind="video" items={[item]} close={()=>{}}/>);
 fireEvent.click(await screen.findByText('Peer'));
 expect(screen.queryByText('Pending')).toBeNull();
 fireEvent.click(await screen.findByText('+ Sample.mp4'));
 await waitFor(()=>expect(api).toHaveBeenCalledWith('/api/together','a',{kind:'video',peer:'p',id:'s',revision:0,op:'add',item:{name:'Sample.mp4',size:15}},undefined));
 ui.unmount();
});
