import unittest, io, json
from types import SimpleNamespace
from serve import Handler, Room
class Session(unittest.TestCase):
    def setUp(self):
        self.r=Room(True)
        self.r.invitation='http://test/#'+self.r.guest
        self.a='a'*32
        self.b='b'*32
        self.p=dict(op='post',authorName='みかん',message='空に鳥がいた',emotion='joy',nonce='c'*32)
    def call(self, data, client=None, key=None, local=False):
        return self.r.call(key or self.r.guest, client or self.a, data,local)
    def test_two_guests(self):
        first=self.call(self.p)[1]
        self.assertEqual(first,self.call(self.p)[1])
        post=first['posts'][0]
        self.assertTrue(post['mine'])
        read=self.call(dict(op='read'),self.b)[1]
        self.assertFalse(read['posts'][0]['mine'])
        self.assertNotIn('invitation',read)
        self.assertNotIn(self.a,json.dumps(read))
        self.assertEqual(read['posts'][0]['message'],self.p['message'])
        react=dict(op='like',id=post['id'])
        self.assertTrue(self.call(react,self.b)[1]['posts'][0]['liked'])
        self.assertEqual(self.call(dict(op='read'))[1]['posts'][0]['likeCount'],1)
        self.assertEqual(self.call(react,self.b)[1]['posts'][0]['likeCount'],0)
        remove=dict(op='remove',id=post['id'])
        self.assertEqual(self.call(remove,self.b)[0],403)
        self.assertEqual(self.call(remove)[1]['posts'],[])
    def test_host(self):
        self.assertEqual(self.call(dict(op='read'),key=self.r.host)[0],403)
        self.assertEqual(self.call(dict(op='read'),key='none')[0],403)
        self.assertIn('invitation',self.call(dict(op='read'),key=self.r.host,local=True)[1])
        post=self.call(self.p)[1]['posts'][0]
        self.assertEqual(self.call(dict(op='remove',id=post['id']),self.b,self.r.host,True)[1]['posts'],[])
    def test_validation(self):
        for d in [dict(message='a'*201),dict(message='',emotion=None),dict(authorName=''),dict(emotion='unknown')]:
            self.assertEqual(self.call({**self.p,**d})[0],400)
    def test_http(self):
        server=SimpleNamespace(room=self.r,hosts={'127.0.0.1:8000'})
        def ask(path,body=None,origin='http://127.0.0.1:8000'):
            raw=json.dumps(body).encode() if body else b''
            headers=f"Host: 127.0.0.1:8000\r\nOrigin: {origin}\r\nX-Room: {self.r.guest}\r\nX-Participant: {self.a}\r\nContent-Type: application/json\r\nContent-Length: {len(raw)}"
            msg=(('POST' if body else 'GET')+' '+path+' HTTP/1.0\r\n'+headers+'\r\n\r\n').encode()+raw
            out=io.BytesIO()
            sock=SimpleNamespace(makefile=lambda *_:io.BytesIO(msg),sendall=out.write)
            Handler(sock,('127.0.0.1',8000),server)
            return out.getvalue()
        self.assertIn(b'200 OK',ask('/'))
        self.assertIn(b'200 OK',ask('/hossii/idle/idle_smile.png'))
        self.assertIn(b'404 Not Found',ask('/serve.py'))
        self.assertIn(b'403 Forbidden',ask('/session',self.p,'https://unrelated.example'))
        self.assertIn(b'200 OK',ask('/session',self.p))
        self.assertIn(b'200 OK',ask('/session',dict(op='read')))
if __name__=='__main__':unittest.main()
