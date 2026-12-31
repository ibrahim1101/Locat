import 'fake-indexeddb/auto';
import {webcrypto} from 'node:crypto';
import {it,expect,vi} from 'vitest';
import {spaceStore} from './spaceStore';
import {createPrivateStore,unlockPrivateStore} from './privateStoreCrypto';
it('isolates spaces and prevents concurrent replacement',async()=>{
 vi.stubGlobal('crypto',webcrypto);
 try{
  const scope={userId:'space-one',module:'vault' as const};
  const phrase='this is a long test passphrase';
  const {config}=await createPrivateStore(phrase,scope);
  const next={format:'locat-ui3-private-backup-v1' as const,scope,config,objects:[]};
  const saved=await spaceStore(scope.userId,{next});
  expect(await spaceStore(scope.userId)).toEqual(saved);
  expect(await spaceStore('other')).toBeUndefined();
  await expect(spaceStore('other',{next})).rejects.toThrow();
  await expect(unlockPrivateStore(phrase,config,{...scope,userId:'other'})).rejects.toThrow();
  const writes=await Promise.allSettled([1,2].map(()=>spaceStore(scope.userId,{next,expected:saved?.version})));
  expect(writes.filter(w=>w.status==='fulfilled')).toHaveLength(1);
 }finally{vi.unstubAllGlobals();}
});
