"""Build private Android assets after npm ci && npm run build. Needs Python 3 and dpkg-deb."""
import hashlib, os, pathlib, re, shutil, subprocess, tempfile, zipfile
from pathlib import Path

root=Path(__file__).resolve().parents[2]
out=root/'android/app/build/phone'
libs=out/'jniLibs/arm64-v8a'
assets=out/'assets'
cache=Path(os.environ.get('LOCAT_DEB_CACHE',Path.home()/'.cache/locat-arm64'))
cache.mkdir(parents=True,exist_ok=True)
assert (root/'dist/index.html').is_file()
with tempfile.TemporaryDirectory() as temp:
    for line in Path(__file__).with_name('arm64.lock').read_text().splitlines():
        package,path,digest=line.split()
        target=cache/(package+'.deb')
        if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest()!=digest:
            subprocess.run(['curl','-fsSL','--retry','2','https://packages.termux.dev/apt/termux-main/'+path,'-o',str(target)],check=True)
        if hashlib.sha256(target.read_bytes()).hexdigest()!=digest:
            raise RuntimeError('Unexpected package digest for '+package)
        subprocess.run(['dpkg-deb','-x',str(target),temp],check=True)
    usr=Path(temp)/'data/data/com.termux/files/usr'
    if out.exists():shutil.rmtree(out)
    libs.mkdir(parents=True)
    assets.mkdir()
    # Android's package manager extracts only lib*.so. Keep ELF offsets unchanged
    # while normalizing the versioned dependency and SONAME strings.
    names=['libz.so.1','libcrypto.so.4','libssl.so.4','libicudata.so.79','libicuuc.so.79','libicui18n.so.79']
    rename={name:name.replace('.so.', '_')+'.so' for name in names}
    for lib in names+['libsqlite3.so','libcares.so','libc++_shared.so','node']:
        source=usr/('bin' if lib=='node' else 'lib')/lib
        data=source.read_bytes()
        for old,new in rename.items():
            if len(old)!=len(new):raise RuntimeError('ELF dependency size changed')
            data=data.replace(old.encode()+b'\0',new.encode()+b'\0')
        destination=libs/rename.get(lib,'liblocatnode.so' if lib=='node' else lib)
        destination.write_bytes(data)
        destination.chmod(0o755)
    for f in libs.iterdir():
        dynamic=subprocess.check_output(['readelf','-d',str(f)],text=True)
        for dep in re.findall(r'NEEDED.*?\[(.*?)\]',dynamic):
            if dep not in ['libc.so','libdl.so','libm.so'] and not (libs/dep).exists():
                raise RuntimeError('Missing Android dependency '+dep)
    with zipfile.ZipFile(assets/'locat-core.zip','w',zipfile.ZIP_DEFLATED) as archive:
        for tree in ['dist','shared','node_modules/ws','server']:
            for f in sorted((root/tree).rglob('*')):
                if not f.is_file() or f.is_symlink() or f.name.endswith('.test.mjs'):continue
                if tree=='server' and (f.parent!=root/tree or f.suffix!='.mjs'):continue
                archive.write(f,f.relative_to(root))
        for name in ['package.json','LICENSE']:archive.write(root/name,name)
        for f in (usr/'share/doc').glob('*/*'):
            if f.name=='copyright':archive.write(f,'licenses/'+f.parent.name+'.txt')
        archive.write(Path(__file__).with_name('ICU-LICENSE.txt'),'licenses/icu.txt')
