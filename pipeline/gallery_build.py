"""Stage local images, then optionally activate a verified generation.

python -m pipeline.gallery_build --pilot [--weights var/models/u2netp.onnx]
python -m pipeline.gallery_build --all --stage-only --verify
python -m pipeline.gallery_build --batch A --publish
"""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from . import ink_masks, masters, print_optics as optics, prints
from .print_review import classify, review
from .storage import atomic_write

ROOT = Path(__file__).resolve().parents[1]
LOCAL = Path('static/previews/nba-local')


def read(path, default=None):
    return json.loads(path.read_text(encoding='utf-8-sig')) if path.exists() else default


def write(path, item):
    data = json.dumps(item, ensure_ascii=False, separators=(',', ':')).encode()
    if not path.is_file() or path.read_bytes() != data:
        atomic_write(path, data)


def digest(path):
    return sha256(path.read_bytes()).hexdigest() if path.is_file() else None


@contextmanager
def exclusive(stage):
    """OS locks are released even when the process is interrupted."""
    stage.mkdir(parents=True, exist_ok=True)
    with (stage/'writer.lock').open('a+b') as lock:
        if not lock.tell():
            lock.write(b'0')
            lock.flush()
        lock.seek(0)
        if sys.platform == 'win32':
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def recovery_paths(root):
    qa = root/'var/qa/press'
    return [root/LOCAL/'print/index.json', root/LOCAL/'masters/index.json',
            qa/'report.json', qa/'cache.json', qa/'index.html', root/LOCAL/'render-index.json']


def recover(root, stage):
    """Roll back a failed or interrupted switch, including the compatibility mirrors."""
    journal = stage/'activation'/'pending.json'
    if journal.is_file():
        previous = read(journal)
        for i, path in enumerate(recovery_paths(root)):
            before = previous[str(i)]
            if digest(path) == before:
                continue
            if before is None:
                path.unlink(missing_ok=True)
            else:
                saved = journal.parent/str(i)
                if digest(saved) != before:
                    raise RuntimeError('Cannot recover gallery index ' + str(path))
                atomic_write(path, saved.read_bytes())
        journal.unlink()


def activate(root, stage, outputs):
    # Prepare every metadata payload before the runtime pointer can change.
    paths = recovery_paths(root)
    journal = stage/'activation'/'pending.json'
    previous = {}
    for i, path in enumerate(paths):
        previous[str(i)] = digest(path)
        if previous[str(i)] is not None:
            atomic_write(journal.parent/str(i), path.read_bytes())
    write(journal, previous)
    try:
        # The single authoritative runtime pointer wins over the legacy maps.
        for i in (-1, *range(len(paths)-1)):
            atomic_write(paths[i], outputs[i])
        journal.unlink()
    except BaseException:
        recover(root, stage)
        raise


def select(root, audit, options):
    ids = set(options.ids or [])
    if options.pilot:
        ids = {r['id'] for r in read(root/'scripts/art-pilot.json')}
        if not ids:
            raise ValueError('Empty pilot')
    if ids:
        # Include true dependencies of simulated variants, without assigning them to the variant.
        faces = read(root/'var/cardlab/audit/current.json', {}).get('rows', [])
        origins = {f['origin'] for f in faces if f.get('origin') and f['key'].split('/')[0] in ids}
        ids |= origins
    rows = [r for r in audit if not ids or r['id'] in ids]
    missing = [r['id']+'/'+r['side'] for r in rows if not r.get('display')]
    rows = [r for r in rows if r.get('display') and not r['publicDisplay']]
    if not rows:
        raise ValueError('No registered local images')
    if (len({r['display']['sha256'] for r in rows}) != len(rows)
            or len({(r['id'], r['side']) for r in rows}) != len(rows)):
        raise ValueError('Duplicate local source or face')
    return rows, missing


def valid_asset(folder, item, recipe, size, mask=False):
    if item.get('recipe') != recipe or not re.fullmatch('[a-f0-9]{64}', item.get('hash', '')):
        return False
    try:
        path = folder / (item['hash'] + ('.png' if mask else '.webp'))
        data = path.read_bytes()
        if mask:
            ink_masks.decode(data, size)
            return sha256(data).hexdigest() == item['hash']
        optics.decode(data, size, item['hash'])
        return True
    except (OSError, ValueError):
        return False


def compile_face(root, stage, row, corners, manual, options, model):
    data = optics.source_bytes(root, row)
    sha = row['display']['sha256']
    face = row['id'] + '/' + row['side']
    marker = stage/'cache'/(sha+'.json')
    old = read(marker, {}) if not options.force else {}

    @lru_cache(maxsize=1)
    def prepared():
        return optics.prepare(row, data, corners.get(sha))

    press, changed = prints.process(row, corners, {sha: old.get('print', {})}, options,
                                    root, stage/'print', data=data, prepare=prepared)
    geometry = press['geometry']
    key = optics.fingerprint(masters.RECIPE, press['recipe'], geometry)
    master = old.get('master', {})
    short = min(3000, max(1000, press['effective']))
    dims = (short, short*7//5)
    if row['display']['width'] > row['display']['height']:
        dims = dims[::-1]
    if (master.get('face') != face or master.get('geometry') != geometry or
            master.get('crop') != press['crop'] or not valid_asset(stage/'masters', master, key, dims)):
        master = masters.render(prepared(), row, stage/'masters', key)
        changed = True
    if master['geometry'] != geometry or (master['width'], master['height']) != dims:
        raise ValueError('Master and print geometry mismatch for ' + face)
    mask = None
    if (row['side'] == 'front' and row['id'] not in manual and
            row['display']['url'].startswith('/previews/nba-local/')):
        # A browser-produced mask is also in source coordinates. Never feed a
        # cropped output back into the next build, or trim the same mask twice.
        source = next((p.read_bytes() for p in (
            root/'var/cardlab/mask-input'/(sha+'.png'),
            root/LOCAL/'masks'/(sha+'.png'),
        ) if p.is_file()), None)
        input_hash = sha256(source).hexdigest() if source is not None else None
        mask = old.get('mask') or {}
        identity = (ink_masks.RECIPE, sha, geometry, press['recipe'], input_hash)
        key = optics.fingerprint(*identity, ink_masks.WEIGHTS if model else None)
        # A legacy data:masters/data:thumbnails invocation must not discard a
        # previously verified model result when weights are no longer installed.
        reuse = (optics.fingerprint(*identity, ink_masks.WEIGHTS)
                 if not model and mask.get('origin') == 'u2netp' else key)
        if mask.get('geometry') != geometry or not valid_asset(stage/'masks', mask, reuse, dims, True):
            mask = ink_masks.render(prepared(), stage/'masks', key, source, model)
            changed = True
        if mask.get('hash') and mask['geometry'] != geometry:
            raise ValueError('Mask and print geometry mismatch for ' + face)
    result = dict(print=press, master=master, mask=mask)
    write(marker, result)
    return result, changed


def manifest(results):
    faces = {}
    for item in results:
        press, master, mask = item['print'], item['master'], item['mask']
        entry = dict(face=master['face'], geometry=press['geometry'],
                     print=press['key'], master=master['hash'])
        if mask and mask.get('hash'):
            entry['mask'] = mask['hash']
        faces[press['sha']] = entry
    return dict(version=1, faces=faces)


def copy_verified(stage, target, relpath, digest):
    path = target/relpath
    if path.exists() and sha256(path.read_bytes()).hexdigest() == digest:
        return
    payload = (stage/relpath).read_bytes()
    if sha256(payload).hexdigest() != digest:
        raise ValueError('Corrupt staged file: ' + str(relpath))
    atomic_write(path, payload)
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('File changed during activation: ' + str(relpath))


def publish(root, stage, results, partial, *, inputs=None):
    """All files are immutable by URL. One pointer controls the runtime switch."""
    target = root/LOCAL
    active = target/'render-index.json'
    index = manifest(results)
    press_file, hd_file = target/'print/index.json', target/'masters/index.json'
    press = read(press_file, {}) if partial else {}
    hd = read(hd_file, {}) if partial else {}
    retired = set()
    if partial:
        previous = read(active, {'version': 1, 'faces': {}})
        if previous['version'] != 1:
            raise ValueError('Unknown gallery index version')
        # Replacing a picture changes its digest. Retire its old mapping in
        # every mirror together, without touching the immutable source bytes.
        changed_faces = {entry['face'] for entry in index['faces'].values()}
        unchanged = {sha: entry for sha, entry in previous['faces'].items()
                     if entry['face'] not in changed_faces}
        retired = previous['faces'].keys() - unchanged.keys() - index['faces'].keys()
        index['faces'] = {**unchanged, **index['faces']}
    for item in results:
        face, master, mask = item['print'], item['master'], item['mask']
        # Recheck the source at activation. A long staged build can overlap a
        # newly imported scan. Never activate an output for stale input bytes.
        optics.source_bytes(root, dict(id=face['id'], display=dict(url=face['url'], sha256=face['sha'])))
        if inputs is not None:
            inputs[root/'static'/face['url'].lstrip('/')] = face['sha']
        for kind, checksum in face['outputs'].items():
            copy_verified(stage, target, Path('print')/kind/(face['key']+'.webp'), checksum)
        copy_verified(stage, target, Path('masters')/(master['hash']+'.webp'), master['hash'])
        if mask and mask.get('hash'):
            copy_verified(stage, target, Path('masks')/(mask['hash']+'.png'), mask['hash'])
        press[face['sha']] = face['key']
        hd[face['sha']] = master
    if not partial or not inputs:
        raise RuntimeError('A pilot or approved batch is required')
    qa = root/'var/qa/press'
    audit = read(root/'docs/nba-art-quality.json')['sides']
    by_sha = {f['sha']: f for f in read(qa/'report.json', {}).get('faces', [])}
    by_sha.update({r['print']['sha']: r['print'] for r in results})
    for mirror in (press, hd, by_sha):
        for stale in retired:
            mirror.pop(stale, None)
    rows = [r for r in audit if r.get('display') and r['display']['sha256'] in by_sha]
    faces = [by_sha[r['display']['sha256']] for r in rows]
    with TemporaryDirectory(dir=stage) as tmp:
        folder = Path(tmp)
        write(folder/'decisions.json', read(qa/'decisions.json', {}))
        live = review(faces, rows, folder)
        live['missing'] = [r['id']+'/'+r['side'] for r in audit if not r.get('display')]
        def encode(value):
            return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()
        outputs = [encode(press), encode(hd), encode(live), encode(by_sha),
                   (folder/'index.html').read_bytes(), encode(index)]
        if any(digest(path) != expected for path, expected in inputs.items()):
            raise RuntimeError('Gallery inputs changed during activation')
        activate(root, stage, outputs)


def dependencies(root, stage, batch=None):
    paths = [root/name for name in (
        'docs/nba-art-quality.json', 'scripts/print-corners.json', 'scripts/art-pilot.json',
        'src/lib/data/nba-local-art.json', 'var/qa/press/decisions.json',
        'var/cardlab/audit/current.json', 'var/cardlab/audit/reviews.jsonl')]
    if batch:
        paths.extend(stage/'all'/name for name in
                     ('render-index.json', 'masters.json', 'masks.json', 'report.json'))
        paths.extend([root/'var/qa/render-bundles/all.json',
                      root/'var/cardlab/audit'/('batch-'+batch+'.json')])
    return {path:digest(path) for path in paths}


def check_mask(root, stage, item, inputs, batch):
    proof, master, mask = item['print'], item['master'], item['mask']
    sha = proof['sha']
    paths = [root/'var/cardlab/mask-input'/(sha+'.png'), root/LOCAL/'masks'/(sha+'.png')]
    for path in paths:
        inputs[path] = digest(path)
    raw_hash = inputs[paths[0]] or inputs[paths[1]]
    if not mask or not mask.get('hash') or (batch and mask.get('status') != 'generated'):
        raise ValueError('Missing or unapproved mask: ' + master['face'])
    model = mask['origin'] == 'u2netp' or mask.get('reason') == 'segmentation-coverage'
    recipe = optics.fingerprint(ink_masks.RECIPE, sha, proof['geometry'], proof['recipe'],
                                raw_hash, ink_masks.WEIGHTS if model else None)
    dims = (master['width'], master['height'])
    if (mask['geometry'] != proof['geometry'] or (mask['width'], mask['height']) != dims
            or not valid_asset(stage/'masks', mask, recipe, dims, True)):
        raise ValueError('Mask source or geometry changed: ' + master['face'])
    area = ink_masks.coverage(ink_masks.decode((stage/'masks'/(mask['hash']+'.png')).read_bytes(), dims))
    if area != mask['coverage'] or not .025 < area < .86:
        raise ValueError('Mask coverage mismatch: ' + master['face'])


def activate_batch(root, stage, batch):
    """Use immutable staged bytes only. Never compile, repair, or promote a subset silently."""
    run = stage/'all'
    names = [batch] if isinstance(batch, str) else batch
    if not names or len(set(names)) != len(names) or not set(names) <= set('ABCDE'):
        raise ValueError('Expected distinct batches A..E')
    # All selected groups must validate against one pre-switch inventory.
    # One journaled switch prevents a late failure leaving a partial rollout.
    subprocess.run(['node', 'scripts/batch-gate.mjs', *names, '--strict'], cwd=root, check=True)
    inputs = dependencies(root, stage, names[0])
    staged = inputs[run/'render-index.json']
    keys = []
    for name in names:
        path = root/'var/cardlab/audit'/('batch-'+name+'.json')
        inputs[path] = digest(path)
        permit = read(path, {})
        group = permit.get('sources')
        if (not staged or permit.get('stagedHash') != staged or permit.get('batch') != name
                or permit.get('ready') is not True or permit.get('problems')
                or not isinstance(group, list) or not group or not all(isinstance(k, str) for k in group)
                or len(group) != len(set(group)) or set(keys).intersection(group)):
            raise ValueError('Missing or stale batch approval: ' + name)
        keys.extend(group)
    index = read(run/'render-index.json')
    verification = read(root/'var/qa/render-bundles/all.json', {})
    checked = {row['sha']:row for row in verification.get('details', [])}
    if (index['version'] != 1 or verification.get('scope') != 'all'
            or verification.get('errors') != [] or set(checked) != set(index['faces'])
            or verification.get('counts', {}).get('verifiedFaces') != len(checked)
            or verification.get('stagedHash', staged) != staged):
        raise ValueError('Full staged verification absent, stale or unsuccessful')
    proofs = {f['sha']:f for f in read(run/'report.json')['faces']}
    hd, masks = read(run/'masters.json'), read(run/'masks.json')
    corners = read(root/'scripts/print-corners.json', {})
    inventory = read(root/'docs/nba-art-quality.json')['sides']
    catalog = {r['id']+'/'+r['side']:r for r in inventory if r.get('display') and not r['publicDisplay']}
    local = {r['id']:r for r in read(root/'src/lib/data/nba-local-art.json', {}).get('cards', [])}
    decisions = read(root/'var/qa/press/decisions.json', {})
    results = []
    for key in keys:
        row = catalog.get(key)
        if (not row or not row['display']['url'].startswith('/previews/nba-local/')
                or local.get(row['id'], {}).get(row['side']+'Url') != row['display']['url']):
            raise ValueError('No registered local physical source: ' + key)
        sha = row['display']['sha256']
        proof, master = proofs[sha], hd[sha]
        item = dict(print=proof, master=master, mask=masks.get(key))
        entry = index['faces'][sha]
        if (manifest([item])['faces'][sha] != entry or master['face'] != key
                or proof['id']+'/'+proof['side'] != key or proof['url'] != row['display']['url']
                or checked[sha]['face'] != key or checked[sha]['geometry'] != entry['geometry']
                or master['geometry'] != entry['geometry'] or proof['crop'] != master['crop']
                or proof['crop'] != checked[sha]['crop']):
            raise ValueError('Unverified face or geometry: ' + key)
        if (proof['status'] != 'pass' or checked[sha]['press'] != 'pass'
                or classify(proof, row, decisions.get(key))['status'] != 'pass'):
            raise ValueError('Print not approved: ' + key)
        recipe = optics.fingerprint(prints.RECIPE, sha, row['id'], row['side'], row['glare'], corners.get(sha))
        landscape = row['display']['width'] > row['display']['height']
        dims = tuple(checked[sha]['masterSize'])
        if (not prints.verified(stage/'print', proof, recipe, landscape, True)
                or (master['width'], master['height']) != dims
                or not valid_asset(stage/'masters', master, optics.fingerprint(
                    masters.RECIPE, recipe, entry['geometry']), dims)):
            raise ValueError('Stale print or master: ' + key)
        if row['side'] == 'front':
            if local[row['id']].get('inkMaskUrl'):
                raise ValueError('Manual mask needs independent registration: ' + key)
            check_mask(root, stage, item, inputs, True)
        elif item['mask']:
            raise ValueError('Unexpected reverse mask: ' + key)
        results.append(item)
    publish(root, stage, results, True, inputs=inputs)
    print('Activated batch', batch, len(results), 'local source faces')
    return results


def build(root, options):
    stage = root/'var/cardlab/renders'
    batch = getattr(options, 'batch', None)
    if options.publish and not options.pilot and not batch:
        raise ValueError('Only the pilot or an approved batch can be activated')
    with exclusive(stage):
        if options.publish:
            recover(root, stage)
        if batch:
            if not options.publish:
                raise ValueError('Expected --batch A..E --publish')
            return activate_batch(root, stage, batch)
        return compile_selection(root, stage, options)


def compile_selection(root, stage, options):
    inputs = dependencies(root, stage) if options.publish else {}
    partial = bool(options.ids or options.pilot)
    run = stage / ('pilot' if options.pilot else 'selected' if partial else 'all')
    qa = root/'var/qa/press'
    run.mkdir(parents=True, exist_ok=True)
    audit = read(root/'docs/nba-art-quality.json')
    if not audit:
        raise ValueError('Missing local artwork inventory. Run python -m pipeline art-quality first.')
    rows, missing = select(root, audit['sides'], options)
    corners = read(root/'scripts/print-corners.json', {})
    local = read(root/'src/lib/data/nba-local-art.json', {})
    manual = {c['id'] for c in local.get('cards', []) if c.get('inkMaskUrl')}
    model = ink_masks.Segmenter(options.weights) if options.weights else None
    results, regenerated = [], 0
    with ThreadPoolExecutor(max_workers=options.workers) as pool:
        for i in range(0, len(rows), 40):
            if shutil.disk_usage(stage).free < 1024**3:
                raise RuntimeError('Insufficient space, active index unchanged')
            tasks = [pool.submit(compile_face, root, stage, row, corners, manual, options, model)
                     for row in rows[i:i+40]]
            for task in tasks:
                item, changed = task.result()
                results.append(item)
                regenerated += int(changed)
            print(len(results), '/', len(rows), flush=True)
    write(run/'render-index.json', manifest(results))
    masks = {r['master']['face']: r['mask'] for r in results if r['mask']}
    flagged = [face for face, mask in masks.items() if mask['status'] == 'review']
    write(run/'masks.json', masks)
    write(run/'masters.json', {r['print']['sha']: r['master'] for r in results})
    write(run/'decisions.json', read(qa/'decisions.json', {}))
    faces = [r['print'] for r in results]
    report = review(faces, rows, run)
    report['missing'] = missing
    write(run/'report.json', report)
    html = run/'index.html'
    if html.exists():
        text = html.read_text(encoding='utf8').replace(
            "const base='../../../static', dir=base+'/previews/nba-local/';",
            "const base='../../../../static', dir='../';")
        atomic_write(html, text.encode())
    print(report['summary'], 'regenerated:', regenerated, 'mask review:', len(flagged), flush=True)
    if options.strict and (flagged or report['summary']['pending'] or
                           any(x.startswith('base:') for x in missing)):
        raise SystemExit('Unresolved print or mask defects. See ' + str(run))
    if options.publish:
        for item in results:
            proof = item['print']
            if (proof['side'] == 'front' and proof['id'] not in manual
                    and proof['url'].startswith('/previews/nba-local/')):
                check_mask(root, stage, item, inputs, False)
        publish(root, stage, results, partial, inputs=inputs)
        print('Activated local render index')
    else:
        print('Staged only:', run)
    return results


def main(*, legacy=False, refresh_audit=False):
    parser = ArgumentParser(description=__doc__)
    scope = parser.add_mutually_exclusive_group(required=not legacy)
    scope.add_argument('--pilot', action='store_true', help='Select scripts/art-pilot.json and source dependencies')
    scope.add_argument('--ids', nargs='+', help='Select one or more edition ids')
    scope.add_argument('--all', action='store_true', help='Select all local sources')
    scope.add_argument('--batch', nargs='+', choices=list('ABCDE'), help='Activate approved groups in one transaction')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--publish', action='store_true', help='Activate verified local files and compatibility indexes')
    mode.add_argument('--stage-only', action='store_true', help='Write only under var/cardlab/renders')
    parser.add_argument('--weights', type=Path, help='Optional local U2NetP model. No network requests.')
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--force', action='store_true', help='Ignore cached renders')
    parser.add_argument('--verify', action='store_true', help='Decode cached prints too')
    parser.add_argument('--strict', action='store_true', help='Block activation on unresolved defects')
    options = parser.parse_args()
    if options.workers < 1:
        parser.error('Expected a positive worker count')
    if options.publish and not (options.pilot or options.batch):
        parser.error('Activation requires --pilot or an approved --batch A..E')
    if options.batch and (not options.publish or options.weights or options.force):
        parser.error('--batch requires --publish and cannot recompile staged images')
    options.verify |= options.strict or options.publish
    if refresh_audit and not options.publish and not options.stage_only and not (ROOT/'docs/nba-art-quality.json').exists():
        from .art_quality import audit_art_quality
        audit_art_quality(ROOT)
    build(ROOT, options)


if __name__ == '__main__':
    main()
