"""Read-only cross-check of staged local renders. Writes reports only under var/qa."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

from pipeline import gallery_build as gallery, ink_masks, masters, print_optics as optics, prints
from pipeline.storage import atomic_write


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def token(value):
    check(isinstance(value, str) and re.fullmatch('[0-9a-f]{64}', value), 'Invalid SHA-256')
    return value


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def unique(items, key):
    index = {item[key]: item for item in items}
    check(len(index) == len(items), 'Duplicate ' + key)
    return index


def audit(options):
    stage = ROOT/'var/cardlab/renders'
    run = stage/options.scope
    live = ROOT/gallery.LOCAL
    read = gallery.read
    sources = read(ROOT/'docs/nba-art-quality.json')['sides']
    selected, _ = gallery.select(ROOT, sources, options)
    expected = {r['display']['sha256']: r for r in selected}
    corners = read(ROOT/'scripts/print-corners.json', {})
    manual = {c['id'] for c in read(ROOT/'src/lib/data/nba-local-art.json', {}).get('cards', [])
              if c.get('inkMaskUrl')}
    staged_hash = digest(run/'render-index.json')
    staged = read(run/'render-index.json')
    check(staged and staged['version'] == 1, 'Missing staged render index or unknown schema')
    faces = staged['faces']
    report = read(run/'report.json')
    press = unique(report['faces'], 'sha')
    hd, masks = read(run/'masters.json'), read(run/'masks.json')
    active = read(live/'render-index.json', {'faces': {}})['faces']
    active_print = read(live/'print/index.json', {})
    active_hd = read(live/'masters/index.json', {})
    live_report = unique(read(ROOT/'var/qa/press/report.json', {}).get('faces', []), 'sha')
    legacy_hd = read(ROOT/'var/cardlab/master-progress.json', {})
    current = read(ROOT/'var/cardlab/audit/current.json', {})
    errors = []
    counts = Counter()
    changes = Counter()
    quality = Counter()
    details = []
    needs_mask = {r['id']+'/front' for r in selected if r['side'] == 'front'
                  and r['display']['url'].startswith('/previews/nba-local/') and r['id'] not in manual}
    for label, index, wanted in [('index', faces, expected), ('prints', press, expected),
                                  ('masters', hd, expected), ('masks', masks, needs_mask)]:
        for key in sorted(set(index) ^ set(wanted)):
            errors.append(dict(face=key, issue=label + (' missing' if key in wanted else ' unexpected')))

    def verify(sha):
        row = expected[sha]
        face = row['id']+'/'+row['side']
        record = {'face': face, 'sha': sha, 'changes': []}
        checks = Counter()
        changed = record['changes']
        try:
            bundle, proof, master = faces[sha], press[sha], hd[sha]
            check(face == bundle['face'] == master['face'] == proof['id']+'/'+proof['side']
                  and proof['url'] == row['display']['url'], 'Face or source identity mismatch')
            data = optics.source_bytes(ROOT, row)
            pixels = optics.rgb(data)
            size = pixels.shape[1::-1]
            check(size == (row['display']['width'], row['display']['height']), 'Source dimensions')
            checks['sourceFiles'] += 1
            mark = corners.get(sha)
            check(not mark or mark['id']+'/'+mark['side'] == face, 'Corner reference identity')
            # Replay only the coordinate calculation, without tone, encoding or model inference.
            cropped, crop = optics.geometry(pixels, mark)
            spec = optics.Prepared(cropped, size, crop, {}, 0, False)
            check(proof['crop'] == master['crop'] == crop, 'Crop boundary mismatch')
            check(spec.short == proof['effective'] == master['sourcePixels'], 'Native edge mismatch')
            check(spec.geometry == bundle['geometry'] == proof['geometry'] == master['geometry'],
                  'Geometry fingerprint mismatch')
            landscape = size[0] > size[1]
            checks['geometry'] += 1
            checks['landscape'] += int(landscape)
            checks['manualCorners'] += int('corners' in crop)
            checks['secondPass'] += int('secondPass' in crop)
            record.update(geometry=spec.geometry, crop=crop, nativeShort=spec.short)

            print_recipe = optics.fingerprint(prints.RECIPE, sha, row['id'], row['side'], row['glare'], mark)
            check(bundle['print'] == proof['key'] and set(proof['outputs']) == set(prints.QUALITY),
                  'Print dependency mismatch')
            check(prints.verified(stage/'print', proof, print_recipe, landscape, True),
                  'Invalid print bytes, dimensions or recipe')
            checks['printFiles'] += len(prints.QUALITY)
            dims = (spec.master_short, spec.master_short * 7 // 5)
            if landscape:
                dims = dims[::-1]
            check(dims == (master['width'], master['height']) and master['hash'] == bundle['master'],
                  'Master boundary or identity mismatch')
            master_recipe = optics.fingerprint(masters.RECIPE, print_recipe, spec.geometry)
            check(gallery.valid_asset(stage/'masters', master, master_recipe, dims),
                  'Invalid master bytes, dimensions or recipe')
            checks['masterFiles'] += 1
            record['masterSize'] = dims

            if face in needs_mask:
                mask = masks[face]
                check(mask.get('hash') and bundle.get('mask') == mask['hash'], 'Required mask missing')
                check(spec.geometry == mask['geometry'] and (mask['width'], mask['height']) == dims,
                      'Mask not registered to master')
                old = live/'masks'/(sha+'.png')
                raw = next((file for file in (ROOT/'var/cardlab/mask-input'/(sha+'.png'), old)
                            if file.is_file()), None)
                model = mask['origin'] == 'u2netp' or mask.get('reason') == 'segmentation-coverage'
                mask_recipe = optics.fingerprint(ink_masks.RECIPE, sha, spec.geometry, print_recipe,
                                                 digest(raw) if raw else None,
                                                 ink_masks.WEIGHTS if model else None)
                check(mask['recipe'] == mask_recipe, 'Mask source or recipe changed')
                payload = (stage/'masks'/(token(mask['hash'])+'.png')).read_bytes()
                check(sha256(payload).hexdigest() == mask['hash'], 'Mask digest mismatch')
                coverage = ink_masks.coverage(ink_masks.decode(payload, dims))
                check(coverage == mask['coverage'] and .025 < coverage < .86, 'Invalid mask coverage')
                record.update(maskCoverage=coverage, maskOrigin=mask['origin'], maskStatus=mask['status'])
                checks['maskFiles'] += 1
                checks['maskReview'] += int(mask['status'] == 'review')
                if old.is_file():
                    original = ink_masks.decode(old.read_bytes())
                    record['oldMaskSize'] = original.shape[1::-1]
                    record['oldMaskCoverage'] = ink_masks.coverage(original)
                    if original.shape[1::-1] != dims:
                        changed.append('legacyMaskSize')
                else:
                    changed.append('newMask')
            else:
                check('mask' not in bundle, 'Unexpected mask dependency')

            # The live pointer may already include the pilot. Compare actual print
            # bytes rather than filenames, which also include the recipe revision.
            previous = active.get(sha)
            old_key = active_print.get(sha)
            old_master = active_hd.get(sha)
            if previous:
                check(previous['face'] == face and previous['print'] == old_key
                      and previous['master'] == old_master['hash'], 'Live index/mirror mismatch')
            if old_key:
                prior = live_report.get(sha)
                if prior and prior['key'] != old_key:
                    # Pre-index reports can have a different recipe revision for the
                    # same encoded prints. Still require every output digest below.
                    check(not previous, 'Live press report is stale')
                    check(prior['id']+'/'+prior['side'] == face and prior['url'] == row['display']['url'],
                          'Legacy print source mismatch')
                    changed.append('legacyPrintRecipe')
                for kind in prints.QUALITY:
                    value = digest(live/'print'/kind/(token(old_key)+'.webp'))
                    check(not prior or value == prior['outputs'][kind], 'Live print checksum ' + kind)
                    if value != proof['outputs'][kind]:
                        changed.append('activePrintBytes.' + kind)
                checks['activePrintCompared'] += 1
                if prior and prior['crop'] != crop:
                    changed.append('activePrintCrop')
            else:
                changed.append('newPrint')
            if old_master:
                check(old_master['face'] == face and
                      digest(live/'masters'/(token(old_master['hash'])+'.webp')) == old_master['hash'],
                      'Live master digest or face mismatch')
                checks['activeMasterCompared'] += 1
                if master['hash'] != old_master['hash']:
                    changed.append('activeMasterBytes')
                if old_master['crop'] != crop:
                    changed.append('activeMasterCrop')
            else:
                changed.append('newMaster')
            if previous and previous.get('mask'):
                old_hash = token(previous['mask'])
                check(digest(live/'masks'/(old_hash+'.png')) == old_hash, 'Live mask digest')
                if old_hash != bundle.get('mask'):
                    changed.append('activeMaskBytes')
            legacy = legacy_hd.get(sha)
            if legacy and legacy.get('face') == face:
                checks['legacyMasterCompared'] += 1
                prior_file = live/'masters'/(token(legacy['hash'])+'.webp')
                # The former cache index may outlive the files. It is never a runtime dependency.
                if prior_file.is_file():
                    check(digest(prior_file) == legacy['hash'], 'Former master checksum mismatch')
                    checks['legacyMasterFiles'] += 1
                if legacy['crop'] != crop:
                    changed.append('legacyMasterCrop')
                    record['oldCrop'] = legacy['crop']
                if legacy['hash'] != master['hash']:
                    changed.append('legacyMasterBytes')
            checks['verifiedFaces'] += 1
        except (KeyError, ValueError, TypeError, OSError, IndexError, AttributeError) as error:
            record['issue'] = str(error)
        return record, checks

    with ThreadPoolExecutor(max_workers=options.workers) as pool:
        for record, checks in pool.map(verify, expected):
            details.append(record)
            counts.update(checks)
            changes.update(record['changes'])
            if 'issue' in record:
                errors.append(dict(face=record['face'], issue=record['issue']))
            proof = press.get(record['sha'], {})
            status = proof.get('status', 'unknown')
            quality[status] += 1
            record['press'] = status
            if status != 'pass':
                record['reasons'] = proof.get('blockers', []) + proof.get('flags', [])
            if len(details) % 200 == 0:
                print(len(details), '/', len(expected), flush=True)

    human = current.get('rows', []) + current.get('supplements', [])
    if options.pilot:
        ids = {x['id'] for x in read(ROOT/'scripts/art-pilot.json')}
        human = [f for f in human if f['key'].split('/')[0] in ids]
    signoff = Counter(f['decision']['state'] if (f.get('decision') or {}).get('hash') == f['hash']
                      else 'pending' for f in human)
    check(digest(run/'render-index.json') == staged_hash, 'Staged index changed while verifying')
    return dict(scope=options.scope, stagedHash=staged_hash, expected=len(expected), requiredMasks=len(needs_mask), counts=counts,
                changes=changes, printStatus=quality, activeReviews=dict(total=len(human), **signoff),
                errors=errors, details=details)


def summary(report):
    counts, changes = report.get('counts', {}), report.get('changes', {})
    status, human = report.get('printStatus', {}), report.get('activeReviews', {})
    rows = report['errors'][:50]
    title = '样卡依赖' if report['scope'] == 'pilot' else '全量本机图像'
    html = ['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>卡面离线复核</title>',
            '<style>body{margin:4% auto;width:92%;max-width:900px;font:16px/1.6 system-ui;color:#1a2d34}'
            'table{width:100%;border-collapse:collapse}td,th{padding:6px;text-align:left;border-bottom:1px solid #dce3e5}</style>',
            f'<h1>{title} · 离线复核</h1>',
            f'<p>技术问题 {len(report["errors"])} 项。已核实 {counts.get("verifiedFaces",0)} / {report.get("expected",0)} 个有图面。'
            f'蒙版 {counts.get("maskFiles",0)} / {report.get("requiredMasks",0)} 张。</p>',
            f'<p>本机旧母版可比 {counts.get("legacyMasterCompared",0)} 面，其中 {changes.get("legacyMasterCrop",0)} 面裁切改变。'
            f'与当前生效母版对比，裁切不同 {changes.get("activeMasterCrop",0)} 面。</p>',
            f'<p>印刷检查通过 {status.get("pass",0)} 面，待复核 {status.get("review",0)} 面，需换源 {status.get("replace",0)} 面。</p>',
            f'<p>当前卡目展示复核通过 {human.get("accepted",0)} / {human.get("total",0)} 面，'
            f'待审 {human.get("pending",0)} 面，返工 {human.get("fix",0)} 面。签核仅针对当前生效版本。</p>']
    pending = [r for r in report.get('details', []) if r['press'] != 'pass' or r.get('maskStatus') == 'review']
    for label, entries in [('技术问题', [(e['face'], e['issue']) for e in rows]),
                           ('素材复核', [(r['face'], r['press']+' '+', '.join(r.get('reasons', []))
                                         + (' · 蒙版需复核' if r.get('maskStatus') == 'review' else ''))
                                        for r in pending[:50]])]:
        if entries:
            html.append(f'<h2>{label} · 最多列出 50 条</h2><table><tr><th>卡面</th><th>原因</th></tr>')
            html.extend(f'<tr><td>{escape(face)}</td><td>{escape(reason)}</td></tr>' for face, reason in entries)
            html.append('</table>')
    html.append(f'<p><a href="{report["scope"]}.json">逐面数据与变化明细</a></p></html>')
    return ''.join(html).encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument('--pilot', action='store_true')
    selection.add_argument('--all', action='store_true')
    parser.add_argument('--workers', type=int, default=4)
    options = parser.parse_args()
    if options.workers < 1:
        parser.error('Expected a positive worker count')
    options.ids = None
    options.scope = 'pilot' if options.pilot else 'all'
    path = ROOT/'var/qa/render-bundles'/options.scope
    try:
        report = audit(options)
    except (ValueError, KeyError, TypeError, OSError, AttributeError) as error:
        report = dict(scope=options.scope, errors=[dict(face='index', issue=str(error))])
    gallery.write(path.with_suffix('.json'), report)
    atomic_write(path.with_suffix('.html'), summary(report))
    print(json.dumps({k:v for k,v in report.items() if k not in ('details', 'errors')}, ensure_ascii=False))
    print('Technical errors:', len(report['errors']), path.with_suffix('.html'))
    return int(bool(report['errors']))


if __name__ == '__main__':
    sys.exit(main())
