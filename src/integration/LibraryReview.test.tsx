import {fireEvent,render,screen} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {LibraryReview} from './LibraryReview';

it('compares equal sizes by content and skips streaming entries',async()=>{
  const bytes=vi.fn(async()=>new Uint8Array([1,2]).buffer);
  const items=['a','b','c','remote'].map(name=>({
    name,id:name,kind:'photo' as const,album:'test',addedAt:0,position:0,favorite:false,size:2,
    streamUrl:name==='remote'?'/stream':undefined,
    file:Object.assign(new Blob(['ab']),{arrayBuffer:name==='c'?async()=>new Uint8Array([2,1]).buffer:bytes})
  }));
  render(<LibraryReview items={items}/>);
  fireEvent.click(screen.getByText('Check duplicates'));
  await screen.findByText(/3 local items checked · 1 duplicates/);
  expect(bytes).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/a = b/)).toBeTruthy();
});
