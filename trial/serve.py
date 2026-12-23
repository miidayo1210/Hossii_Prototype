"""One ephemeral Hossii room. No account or remote database."""
import datetime as dt
import ipaddress
import json
import math
import mimetypes
import re
import secrets
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = (Path(__file__).resolve().parent / 'dist-trial').resolve()
if not ROOT.is_dir() and (Path(__file__).resolve().parent.parent/'vite.trial.config.ts').is_file():
    ROOT=(Path(__file__).resolve().parent.parent/'dist-trial').resolve()
FIELDS = {'wow','empathy','inspire','think','laugh','joy','moved','fun'}

class Room:
    def __init__(self, lan=False):
        self.host = secrets.token_urlsafe(24)
        self.guest = secrets.token_urlsafe(24)
        self.lan = lan
        self.invitation = ''
        self.posts = {}
        self.rev = 0
        self.used = set()
        self.lock = threading.Lock()

    def call(self, key, client, req, local):
        if not (isinstance(req,dict) and re.fullmatch('[a-f0-9]{32}',client)):
            return 400, {}
        host = local and key == self.host
        if not host and key != self.guest:
            return 403, {}
        op = req.get('op')
        with self.lock:
            if op == 'post':
                msg, name, emotion = req.get('message'), req.get('authorName'), req.get('emotion')
                nonce = req.get('nonce')
                if not (isinstance(nonce,str) and re.fullmatch('[a-f0-9]{32}',nonce) and
                        isinstance(msg,str) and len(msg)<=200 and isinstance(name,str) and
                        0<len(name.strip())<=10 and (emotion is None or isinstance(emotion,str) and emotion in FIELDS)
                        and (msg.strip() or emotion)):
                    return 400, {}
                if (client,nonce) not in self.used:
                    if len(self.posts)>=100 or len(self.used)>=500: return 429, {}
                    postid = secrets.token_hex(12)
                    row = dict(id=postid,message=msg.strip(),authorName=name.strip(),emotion=emotion,
                               createdAt=dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds'))
                    c=req.get('bubbleColor')
                    if isinstance(c,str) and re.fullmatch('#[a-fA-F0-9]{6}',c): row['bubbleColor']=c
                    x,y = req.get('positionX'),req.get('positionY')
                    if all(type(v) in (int,float) and 0<=v<=100 and math.isfinite(v) for v in (x,y)):
                        row.update(positionX=x,positionY=y)
                    self.posts[postid]=(row,client,set())
                    self.used.add((client,nonce))
                    self.rev+=1
            elif op in ('like','remove'):
                target=req.get('id')
                if not isinstance(target,str) or target not in self.posts:return 404,{}
                _,owner,likes=self.posts[target]
                if op=='remove':
                    if not host and owner!=client:return 403,{}
                    del self.posts[target]
                elif client in likes:likes.remove(client)
                else:likes.add(client)
                self.rev+=1
            elif op!='read':return 400,{}
            out=dict(rev=self.rev,posts=[dict(row,likeCount=len(likes),liked=client in likes,mine=owner==client)
                                         for row,owner,likes in self.posts.values()])
            if host:out.update(invitation=self.invitation,lan=self.lan)
            return 200,out

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def respond(self,code,data=b'',kind='text/plain'):
        self.send_response(code)
        self.send_header('Content-Type',kind)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()')
        self.send_header('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)
    def allowed(self):
        host=self.headers.get('Host','')
        return host in self.server.hosts and self.headers.get('Origin','http://'+host)=='http://'+host
    def do_GET(self):
        if not self.allowed():return self.respond(403)
        path=unquote(urlsplit(self.path).path)
        if path in ('/','/trial.html'):path='/trial.html'
        elif not path.startswith(('/assets/','/hossii/','/auth-entry-bg/')):return self.respond(404)
        file=(ROOT/path.lstrip('/')).resolve()
        if not file.is_relative_to(ROOT) or not file.is_file():return self.respond(404)
        self.respond(200,file.read_bytes(),mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
    def do_POST(self):
        if not self.allowed() or self.path!='/session':return self.respond(403)
        if self.headers.get_content_type()!='application/json':return self.respond(415)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=8192:return self.respond(413)
            data=json.loads(self.rfile.read(size))
            code,result=self.server.room.call(self.headers.get('X-Room',''),self.headers.get('X-Participant',''),data,self.client_address[0]=='127.0.0.1')
        except (ValueError,TypeError,RecursionError):return self.respond(400)
        self.respond(code,json.dumps(result,ensure_ascii=True).encode(),'application/json')

def lan_ip():
    for device in ['en0','en1','en2','en3','en4']:
        p=subprocess.run(['/usr/sbin/ipconfig','getifaddr',device],capture_output=True,text=True)
        if p.returncode==0:
            ip=ipaddress.IPv4Address(p.stdout.strip())
            if any(ip in ipaddress.ip_network(net) for net in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']):
                return str(ip)
    return None

def main():
    if not (ROOT/'trial.html').is_file():raise SystemExit('dist-trial が見つかりません。起動ファイルと同じフォルダに戻してください。')
    print('Hossii ｜ 今日の発見\nReturn でこのMacだけで練習。\n同じ信頼できるWi-Fiの端末も招くなら y と Return。\n会場内は暗号化されていない通信です。個人情報は書かないでください。')
    lan=lan_ip() if input('Wi-Fiで招きますか？ [y/N] ').strip().lower()=='y' else None
    if not lan:print('このMacの中だけで開始します。')
    room=Room(bool(lan))
    local=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    local.room=room
    here='127.0.0.1:'+str(local.server_port)
    local.hosts={here}
    dest=here
    servers=[local]
    if lan:
        wifi=ThreadingHTTPServer((lan,0),Handler)
        dest=lan+':'+str(wifi.server_port)
        wifi.hosts={dest}
        wifi.room=room
        servers.append(wifi)
    room.invitation='http://'+dest+'/#'+room.guest
    for server in servers:
        threading.Thread(target=server.serve_forever,daemon=True).start()
    host='http://'+here+'/#'+room.host
    print('参加案内を開きます。ここを閉じると全員の接続が終わります。\n開かない場合の主催者用URL（共有しないでください）\n'+host)
    subprocess.run(['/usr/bin/open',host],check=False)
    try:input('\n終了するときだけ Return を押してください。未保存の投稿は消えます。\n')
    except (KeyboardInterrupt,EOFError):pass
    finally:
        for server in servers:server.shutdown();server.server_close()
        print('会場を閉じました。')
if __name__=='__main__':main()
