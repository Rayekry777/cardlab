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


def prepaid_queue(env, channel, path=None):
    """Both channels use the same durable counter when they share an allowance.

    The operator must first verify a hard no-overage limit at the provider.
    A local request counter cannot turn a metered account into a prepaid one.
    """
    prefix = f'CARDLAB_{channel}_'
    name = env.get(prefix + 'ALLOWANCE', '').strip()
    count = env.get(prefix + 'MAX_REQUESTS', '')
    if (env.get(prefix + 'PREPAID_ONLY') != 'confirmed-no-overage' or not name
            or not re.fullmatch('[1-9][0-9]{0,8}', count)):
        raise PermissionError('provider hard cap and prepaid request limit required')
    path = path or Path(__file__).resolve().parents[1] / 'var/cardlab/studio-jobs.sqlite3'
    path.parent.mkdir(exist_ok=True, parents=True)
    return Queue(path, name, int(count))


def picture(data):
    if len(data)>24*1024**2:
        raise ValueError("image too large")
    with Image.open(BytesIO(data)) as im:
        if (im.format not in ('JPEG','PNG','WEBP') or im.width*im.height > 52_000_000
                or getattr(im,'n_frames',1) != 1 or max(im.size) > 20_000):
            raise ValueError("unsupported image")
        im.load()
        return im.format.lower(), im.width, im.height


def policy_fields(job):
    """Keep the original local exchange readable. Only scoped jobs may go online."""
    policy = job['policy']
    scope, edition, region, width, height, channel = [
        policy[k] for k in ('scope', 'edition', 'editable', 'width', 'height', 'channel')]
    if (scope != ('admin' if edition else 'player') or not re.fullmatch('[a-zA-Z0-9_:-]{0,128}', edition)
            or channel not in ('api', 'local') or job['allowExternal'] is not (channel == 'api')
            or not all(type(n) is int and 0 <= n <= 20_000 for n in (width, height))
            or (not job['input'] and (width or height))):
        raise ValueError('invalid processing scope')
    if edition and channel == 'api':
        raise PermissionError('edition references need an explicit registry grant in the asset pipeline')
    if region is not None:
        if not (job['input'] and job['layer'] in ('source','back') and isinstance(region,list)
                and len(region)==4 and all(type(n) is int for n in region)
                and 0 <= region[0] < region[2] <= 100 and 0 <= region[1] < region[3] <= 100
                and region != [0,0,100,100]
                and width*region[0]//100 < width*region[2]//100
                and height*region[1]//100 < height*region[3]//100):
            raise ValueError('invalid editable region')
    elif edition and job['layer'] in ('source','back'):
        raise ValueError('edition repair requires a bounded editable region')
    return [scope, edition, region, width, height, channel]


def unpack(job):
    if (job.get('format')!='CardLab.task/1' or job.get('layer') not in ('source','back','background','texture')
        or not re.fullmatch('[a-f0-9]{64}',job['jobId']) or not 0<len(job['prompt'])<=1400):
        raise ValueError('invalid task')
    spec=[job[x] for x in ('project','revision','layer','base','prompt','width','height','allowExternal')]
    if 'policy' in job:
        spec.extend(policy_fields(job))
    signature=json.dumps(spec,ensure_ascii=False,separators=(',',':'))+'\n'+job['input']
    if (sha256(signature.encode()).hexdigest()!=job['jobId'] or job['base']!=sha256(job['input'].encode()).hexdigest()
        or (job['width'],job['height']) not in ((1000,1400),(1400,1000))):
        raise ValueError('task was changed')
    if not job['input']:
        return None
    data=base64.b64decode(job['input'].split(',',1)[1],validate=True)
    _, w, h = picture(data)
    if 'policy' in job and (w,h) != (job['policy']['width'], job['policy']['height']):
        raise ValueError('reference dimensions changed')
    return data


class RegistrationError(ValueError):
    """The returned or requested dimensions cannot preserve the selected scope."""


def check_frame(job,w,h):
    policy = job.get('policy', {})
    repair = policy.get('editable') is not None
    width, height = (policy['width'], policy['height']) if repair else (job['width'], job['height'])
    if (min(w,h) < 1 or max(w,h) > 20_000 or w*h > 52_000_000
            or abs(w/h/(width/height)-1) > (.02 if repair else .09)
            or (repair and (w < width or h < height))):
        raise RegistrationError("unexpected aspect ratio or insufficient reference resolution")


def package(job,raw):
    mime,w,h=picture(raw)
    check_frame(job,w,h)
    return dict(format="CardLab.result/1",jobId=job['jobId'],layer=job['layer'],project=job['project'],
                width=w,height=h,sha256=sha256(raw).hexdigest(),
                image=f"data:image/{mime};base64,"+base64.b64encode(raw).decode())


def configured_size(adapter,job):
    size=adapter.size
    if re.fullmatch(r'\d+x\d+',size):
        w,h=map(int,size.split('x'))
        if (job['width']>job['height']) != (w>h):
            w,h=h,w
        check_frame(job,w,h)
        size=f'{w}x{h}'
    elif size != 'auto' or job.get('policy',{}).get('editable') is not None:
        raise RegistrationError("a fixed matching resolution is required for repair")
    return size


def generate(adapter,job,raw):
    size=configured_size(adapter,job)
    fields={'model':adapter.model,'prompt':job['prompt'],'n':1,'size':size}
    if not adapter.model.startswith(('gpt-image','chatgpt-image')):
        fields['response_format']='b64_json'
    if raw:
        with Image.open(BytesIO(raw)) as im:
            buf=BytesIO()
            im.convert('RGBA').save(buf,'PNG')
            files=[('image','reference.png',buf.getvalue())]
            region = job.get('policy', {}).get('editable')
            if region:
                mask = Image.new('RGBA', im.size, (0,0,0,255))
                x0,y0,x1,y1 = region
                mask.paste((0,0,0,0), (im.width*x0//100, im.height*y0//100, im.width*x1//100, im.height*y1//100))
                buf=BytesIO()
                mask.save(buf,'PNG')
                files.append(('mask','editable.png',buf.getvalue()))
        body,content=multipart(fields,files)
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
            con.execute('CREATE TABLE IF NOT EXISTS limits (budget TEXT PRIMARY KEY, cap INTEGER NOT NULL)')
            if budget and limit > 0:
                con.execute('INSERT INTO limits VALUES (?,?) ON CONFLICT(budget) DO UPDATE SET cap=min(cap,excluded.cap)',(budget,limit))

    def status(self,job_id=''):
        with closing(sqlite3.connect(self.path)) as con, con:
            row=con.execute('SELECT state,result FROM jobs WHERE budget=? AND id=?',(self.budget,job_id)).fetchone()
            used,blocked=con.execute("SELECT count(*),sum(state!='done') FROM jobs WHERE budget=?",(self.budget,)).fetchone()
            cap=con.execute('SELECT cap FROM limits WHERE budget=?',(self.budget,)).fetchone()
        return dict(state=row[0] if row else 'new',remaining=max(0,min(self.limit,cap[0] if cap else 0)-used),paused=bool(blocked),result=json.loads(row[1]) if row and row[1] else None)

    def run(self,job,send,preflight=None):
        raw=unpack(job)
        if job.get('allowExternal') is not True:
            raise PermissionError('external processing not authorized')
        if preflight:
            preflight(job)
        return self.request(job['jobId'],lambda: send(job,raw))

    def request(self,key,send):
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute('BEGIN IMMEDIATE')
            status=self.status(key)
            if status['state']=='done':
                return status['result']
            if status['paused'] or not status['remaining'] or not self.budget:
                raise PermissionError('no verified prepaid capacity')
            con.execute("INSERT INTO jobs VALUES(?,?,'reserved',NULL)",(self.budget,key))
        # On interruption, leave the reservation intact. Never retry an uncertain charge.
        result=send()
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
