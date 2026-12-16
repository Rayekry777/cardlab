"""Single-layer exchange for CardLab studio and local agents."""
import argparse
from contextlib import closing
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sqlite3

from PIL import Image
from .openai_adapter import binary, multipart, post, route, strict_json
from .security import canonical


def picture(data):
    if len(data)>24*1024**2:
        raise ValueError("image too large")
    with Image.open(BytesIO(data)) as im:
        if im.format not in ('JPEG','PNG','WEBP') or im.width*im.height > 52_000_000:
            raise ValueError("unsupported image")
        im.load()
        return im.format.lower(), im.width, im.height


def unpack(job):
    if (job.get('format')!='CardLab.task/1' or job.get('layer') not in ('source','back','background','texture')
        or not re.fullmatch('[a-f0-9]{64}',job['jobId']) or not 0<len(job['prompt'])<=1400):
        raise ValueError('invalid task')
    spec=[job[x] for x in ('project','revision','layer','base','prompt','width','height','allowExternal')]
    signature=json.dumps(spec,ensure_ascii=False,separators=(',',':'))+'\n'+job['input']
    if (sha256(signature.encode()).hexdigest()!=job['jobId'] or job['base']!=sha256(job['input'].encode()).hexdigest()
        or (job['width'],job['height']) not in ((1000,1400),(1400,1000))):
        raise ValueError('task was changed')
    if not job['input']:
        return None
    data=base64.b64decode(job['input'].split(',',1)[1],validate=True)
    picture(data)
    return data


def package(job,raw):
    mime,w,h=picture(raw)
    if abs(w/h/(job['width']/job['height'])-1)>.09:
        raise ValueError("unexpected aspect ratio")
    return dict(format="CardLab.result/1",jobId=job['jobId'],layer=job['layer'],project=job['project'],
                width=w,height=h,sha256=sha256(raw).hexdigest(),
                image=f"data:image/{mime};base64,"+base64.b64encode(raw).decode())


def generate(adapter,job,raw):
    size=adapter.size
    if job['width']>job['height'] and re.fullmatch(r'\d+x\d+',size):
        size='x'.join(reversed(size.split('x')))
    fields={'model':adapter.model,'prompt':job['prompt'],'n':1,'size':size}
    if not adapter.model.startswith(('gpt-image','chatgpt-image')):
        fields['response_format']='b64_json'
    if raw:
        with Image.open(BytesIO(raw)) as im:
            buf=BytesIO()
            im.convert('RGBA').save(buf,'PNG')
        body,content=multipart(fields,[('image','reference.png',buf.getvalue())])
        endpoint='images/edits'
    else:
        body,content,endpoint=canonical(fields),'application/json','images/generations'
    response=post(adapter,route(adapter.endpoint,endpoint),body,content)
    return package(job,binary(response['data'][0]['b64_json']))


class Queue:
    """Reserve one prepaid request before transmission. An unknown result freezes the allowance."""
    def __init__(self,path,budget,limit):
        self.path=path
        self.budget=budget
        self.limit=limit
        with closing(sqlite3.connect(path)) as con, con:
            con.execute('CREATE TABLE IF NOT EXISTS jobs (budget TEXT,id TEXT,state TEXT,result BLOB,PRIMARY KEY(budget,id))')

    def status(self,job_id=''):
        with closing(sqlite3.connect(self.path)) as con, con:
            row=con.execute('SELECT state,result FROM jobs WHERE budget=? AND id=?',(self.budget,job_id)).fetchone()
            used,blocked=con.execute("SELECT count(*),sum(state!='done') FROM jobs WHERE budget=?",(self.budget,)).fetchone()
        return dict(state=row[0] if row else 'new',remaining=max(0,self.limit-used),paused=bool(blocked),result=json.loads(row[1]) if row and row[1] else None)

    def run(self,job,send):
        raw=unpack(job)
        if job.get('allowExternal') is not True:
            raise PermissionError('external processing not authorized')
        key=job['jobId']
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute('BEGIN IMMEDIATE')
            status=self.status(key)
            if status['result']:
                return status['result']
            if status['paused'] or not status['remaining'] or not self.budget:
                raise PermissionError('no verified prepaid capacity')
            con.execute("INSERT INTO jobs VALUES(?,?,'reserved',NULL)",(self.budget,key))
        # On interruption, leave the reservation intact. Never retry an uncertain charge.
        result=send(job,raw)
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute("UPDATE jobs SET state='done',result=? WHERE budget=? AND id=?",(canonical(result),self.budget,key))
        return result


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument('task',type=Path)
    cli.add_argument('--extract',type=Path)
    cli.add_argument('--result',type=Path)
    args=cli.parse_args()
    job=strict_json(args.task.read_text(encoding='utf-8-sig'))
    raw=unpack(job)
    if args.extract and raw:
        with args.extract.open('xb') as out:
            out.write(raw)
    if args.result:
        target=args.task.with_suffix('.clresult')
        content=package(job,args.result.read_bytes())
        with target.open('xb') as out:
            out.write(canonical(content))
        print(target)
    else:
        print(json.dumps({k:v for k,v in job.items() if k!='input'},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
