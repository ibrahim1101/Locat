"""Single-writer Locat encrypted archive inbox. No download or deletion API."""
import argparse
import hashlib
import hmac
import http.server
import ipaddress
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import tempfile

LIMIT = 64 * 1024 * 1024 + 56
NETWORKS = ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10','127.0.0.0/8')

class Inbox(http.server.HTTPServer):
    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(20)
        try:
            return self.context.wrap_socket(sock, server_side=True), address
        except Exception:
            sock.close()
            raise

class Upload(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        server = self.server
        if self.path != '/snapshot' or not hmac.compare_digest(
                self.headers.get('Authorization','').encode(), server.authorization):
            return self.send_error(403)
        try:
            length = int(self.headers['Content-Length'])
        except (TypeError, ValueError):
            return self.send_error(400)
        if not 56 < length <= LIMIT or 'Transfer-Encoding' in self.headers:
            return self.send_error(413)
        digest = hashlib.sha256()
        with tempfile.TemporaryDirectory(dir=server.folder) as stage:
            tmp = Path(stage) / 'snapshot'
            with tmp.open('xb') as output:
                remaining = length
                while remaining:
                    block = self.rfile.read(min(65536, remaining))
                    if not block:
                        return self.send_error(400)
                    if remaining == length and not block.startswith(b'LOCATDB1'):
                        return self.send_error(422)
                    output.write(block)
                    digest.update(block)
                    remaining -= len(block)
                output.flush()
                os.fsync(output.fileno())
            name = digest.hexdigest()
            if self.headers.get('X-Locat-SHA256') != name:
                return self.send_error(422)
            dest = server.folder / (name + '.locatdb')
            if not dest.exists():
                if sum(f.stat().st_size for f in server.folder.glob('*.locatdb')) + length > server.quota:
                    return self.send_error(507)
                os.link(tmp, dest)
                directory = os.open(server.folder, os.O_DIRECTORY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            if dest.is_symlink() or dest.stat().st_size != length or hashlib.sha256(dest.read_bytes()).hexdigest() != name:
                return self.send_error(500)
        self.send_response(201)
        self.send_header('X-Locat-SHA256', name)
        self.send_header('Content-Length', '0')
        self.end_headers()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command',choices=['init','serve','pair','rotate'])
    parser.add_argument('--bind',required=True)
    parser.add_argument('--folder',type=Path,required=True)
    parser.add_argument('--state',type=Path,default=Path.home()/'.locat-receiver')
    parser.add_argument('--quota-gib',type=int,default=10)
    args = parser.parse_args()
    ip = ipaddress.IPv4Address(args.bind)
    if not any(ip in ipaddress.ip_network(n) for n in NETWORKS) or args.quota_gib < 1:
        parser.error('Use a private IPv4 address and a positive quota')
    os.umask(0o077)
    state = args.state
    cert, key, token = (state/n for n in ('cert.pem','key.pem','token'))
    if args.command == 'init':
        state.mkdir(mode=0o700,parents=True,exist_ok=False)
        args.folder.mkdir(mode=0o700,parents=True,exist_ok=True)
        subprocess.run(['openssl','req','-x509','-nodes','-newkey','rsa:3072','-days','365',
            '-keyout',str(key),'-out',str(cert),'-subj','/CN=Locat receiver',
            '-addext','subjectAltName=IP:'+str(ip)],check=True,stderr=subprocess.DEVNULL)
        (state/'ip').write_text(str(ip))
        (state/'folder').write_text(str(args.folder.resolve()))
    if (state/'ip').read_text()!=str(ip) or (state/'folder').read_text()!=str(args.folder.resolve()) or not args.folder.is_dir():
        parser.error('Use the configured address and existing destination')
    if args.command in ('init','rotate'):
        token.write_text(secrets.token_hex(32))
    secret = token.read_text()
    if len(secret)!=64:
        parser.error('Invalid receiver credentials')
    if args.command != 'serve':
        pin = hashlib.sha256(ssl.PEM_cert_to_DER_cert(cert.read_text())).hexdigest()
        print(f'LC1 {ip} {pin} {secret}')
        return
    with Inbox((str(ip),19443),Upload) as server:
        server.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server.context.minimum_version = ssl.TLSVersion.TLSv1_2
        server.context.load_cert_chain(cert,key)
        server.folder = args.folder
        server.quota = args.quota_gib * 1024**3
        server.authorization = ('Bearer '+secret).encode()
        server.serve_forever()

if __name__=='__main__':
    main()
