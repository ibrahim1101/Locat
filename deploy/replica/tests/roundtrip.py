"""From the repo root run python3 deploy/replica/tests/roundtrip.py with JDK 17+, Node and OpenSSL.""" 
import tempfile,subprocess as sp
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
 base=Path(tmp)
 sp.run(['javac','-d',tmp,'android/app/src/main/java/app/locat/android/PiUpload.java','deploy/replica/tests/UploadCheck.java'],check=True)
 opts=['--bind','127.0.0.1','--folder',tmp+'/inbox','--state',tmp+'/state']
 script=['python3','deploy/replica/receiver.py']
 pair=sp.check_output(script+['init']+opts)
 server=sp.Popen(script+['serve']+opts)
 try:
  sp.run(['node','--input-type=module','-e',"""
import {openDatabase} from './server/database.mjs';
import {startLocalMatrixHomeserver} from './server/matrixLocalHomeserver.mjs';
import {phoneBackup} from './server/phoneBackup.mjs';
const dir=process.argv[1];
const db=openDatabase(dir+'/locat.sqlite');
const mx=await startLocalMatrixHomeserver({dbFile:dir+'/matrix-local.sqlite',serverName:'locat.local',serviceToken:'a'.repeat(64)});
await phoneBackup('export',dir,dir+'/snapshot','synthetic-test-1234');
mx.close();db.close();
""",tmp],check=True)
  sp.run(['java','-cp',tmp,'app.locat.android.UploadCheck',tmp+'/snapshot'],input=pair,check=True,timeout=60)
  files=list((base/'inbox').glob('*.locatdb'))
  assert len(files)==1 and files[0].read_bytes()==(base/'snapshot').read_bytes()
  sp.run(['node','server/phoneBackup.mjs','restore',tmp+'/restored',str(files[0])],input=b'"synthetic-test-1234"',check=True)
  assert (base/'restored/locat.sqlite').exists()
  print('Restored real encrypted upload')
 finally:
  server.terminate()
  server.wait()
