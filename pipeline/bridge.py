"""Paired loopback adapter for the local CardLab creator. No default cloud access."""
import json
import os
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from .jobs import Queue,generate,strict_json


def main():
    env=os.environ
    origin=env.get('CARDLAB_STUDIO_ORIGIN','http://127.0.0.1:5281')
    token=secrets.token_urlsafe(24)
    url=env.get('CARDLAB_STUDIO_ENDPOINT','')
    adapter=SimpleNamespace(endpoint=url,key=env.get('CARDLAB_STUDIO_KEY',''),
        allowed_hosts=[urlsplit(url).hostname],model=env.get('CARDLAB_STUDIO_MODEL',''),
        size=env.get('CARDLAB_STUDIO_SIZE','1024x1536'),role='Studio')
    ready=bool(adapter.key and adapter.model and url.startswith('https://') and
               env.get('CARDLAB_STUDIO_PREPAID_ONLY')=='confirmed-no-overage' and env.get('CARDLAB_STUDIO_ALLOWANCE'))
    path=Path('var/cardlab/studio-jobs.sqlite3')
    path.parent.mkdir(exist_ok=True,parents=True)
    queue=Queue(path,env.get('CARDLAB_STUDIO_ALLOWANCE',''),int(env.get('CARDLAB_STUDIO_MAX_REQUESTS','0')) if ready else 0)

    class Handler(BaseHTTPRequestHandler):
        def accepted(self):
            return (self.headers.get('Host')=='127.0.0.1:5282' and self.headers.get('Origin')==origin
                    and self.path in ('/jobs','/status'))

        def reply(self,code,obj):
            data=json.dumps(obj,ensure_ascii=False).encode()
            self.send_response(code)
            if self.accepted():
                self.send_header('Access-Control-Allow-Origin',origin)
                self.send_header('Access-Control-Allow-Headers','Authorization, Content-Type')
                self.send_header('Access-Control-Allow-Methods','POST, OPTIONS')
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.reply(200 if self.accepted() else 403,{})

        def do_POST(self):
            if not self.accepted() or not secrets.compare_digest(self.headers.get('Authorization',''),'Bearer '+token):
                return self.reply(403,dict(error='配对失败，请核对本机配对码和来源'))
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<35000000:
                    raise ValueError()
                task=strict_json(self.rfile.read(n))
                if self.path=='/status':
                    result=queue.status(task.get('jobId',''))
                elif ready:
                    result=queue.run(task,lambda job,raw: generate(adapter,job,raw))
                else:
                    raise PermissionError()
            except PermissionError:
                return self.reply(403,dict(error='未确认服务额度、无外发许可或有待核账请求'))
            except Exception:
                return self.reply(400,dict(error='请检查任务和服务。已预留的请求需核账，请勿重复提交。'))
            self.reply(200,result)

    with ThreadingHTTPServer(('127.0.0.1',5282),Handler) as server:
        print('CardLab ·',origin,'· 配对码',token,'·', '已配置' if ready else '未启用云端',flush=True)
        server.serve_forever()


if __name__=='__main__':
    main()
