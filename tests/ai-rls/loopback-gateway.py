from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from http.client import HTTPConnection
class Proxy(BaseHTTPRequestHandler):
 def route(self):
  for prefix,port in (('/auth/v1',9999),('/rest/v1',3009)):
   if self.path.startswith(prefix+'/'):
    payload=self.rfile.read(int(self.headers.get('content-length','0')))
    h={k:v for k,v in self.headers.items() if k.lower() not in ('host','connection','content-length')}
    target=HTTPConnection('127.0.0.1',port,timeout=12)
    target.request(self.command,self.path[len(prefix):],payload if payload else None,h)
    r=target.getresponse();data=r.read()
    self.send_response(r.status)
    self.send_header('Content-Type',r.getheader('Content-Type','application/json'))
    self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);target.close()
    return
  self.send_error(404)
 do_GET=route
 do_POST=route
 do_PATCH=route
 def log_message(self,*args):pass
ThreadingHTTPServer(('127.0.0.1',54321),Proxy).serve_forever()
