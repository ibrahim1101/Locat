import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MediaSourceHelp } from './MediaSourceHelp';
it('explains local video and server identity limits without rendering server libraries in local mode',()=>{
 render(<MediaSourceHelp video authenticated={false} libraries={[{name:'Private Movies',count:10,available:true}]} onClose={()=>{}}/>);
 expect(screen.getByRole('dialog',{name:'Sources'})).toBeVisible();
 expect(screen.getByText(/Open video without copying/)).toBeVisible();
 expect(screen.getByText(/Local mode has no server identity/)).toBeVisible();
 expect(screen.queryByText('Private Movies')).toBeNull();expect(screen.queryByRole('button',{name:'Refresh server libraries'})).toBeNull();
});
it('shows actual authorized library status and invokes refresh with loading feedback',()=>{
 const refresh=vi.fn(async()=>{});
 const props={video:false,authenticated:true,libraries:[{name:'Music',count:7,available:true},{name:'Offline drive',count:0,available:false}],onRefresh:refresh,onClose:()=>{}};
 const view=render(<MediaSourceHelp {...props}/>);
 expect(screen.getByText('7 indexed files across media types')).toBeVisible();expect(screen.getByText(/Folder unavailable/)).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Refresh server libraries'}));expect(refresh).toHaveBeenCalledOnce();
 view.rerender(<MediaSourceHelp {...props} loading error="Library temporarily unavailable"/>);
 expect(screen.getByRole('button',{name:'Refresh server libraries'})).toBeDisabled();expect(screen.getByRole('alert')).toHaveTextContent('Library temporarily unavailable');
});
