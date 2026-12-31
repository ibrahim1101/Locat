import {it,expect} from 'vitest';
import {exportMessages} from './chatExport';
it('excludes expired and removed text and redacts quoted private view keys',()=>{
 const row={id:'a',mine:true,createdAt:100,failed:false,text:'hello'};
 const result=exportMessages([row,{...row,createdAt:90},{...row,removed:true},{...row,failed:true},
  {...row,text:'quoted 🔒 Locat · key'}],20,110);
 expect(result.map(r=>r.text)).toEqual(['hello','[Private message]']);
});
