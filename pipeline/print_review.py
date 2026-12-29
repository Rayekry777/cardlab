"""Review is tied to the exact three rendered files, including source and crop."""
from collections import Counter
import json
from pathlib import Path

from .art_quality import TARGET_SHORT_EDGE
from .storage import atomic_write


def classify(face, row, decision):
    before, after = face['before'],face['after']
    issues = set(row["issues"])
    hard = set(issues) - {"outside-card-background"}
    if row["glare"] == "interfering":
        hard.add("glare")
    if row["watermark"] == "present":
        hard.add("watermark")
    if face["effective"] < TARGET_SHORT_EDGE:
        hard.add("effective-resolution")
    if row["visualReview"] == "rejected":
        hard.add("source-rejected")
    flags = set()
    if row['quality'] != 'inspect-ready':
        flags.add("review-source")
    if "outside-card-background" in issues or max(after["rim"]) > 0 or "corners" in face.get("crop",{}):
        flags.add("edge")
    if after["acutance"] < .415 or after["acutance"] < before["acutance"]-.045:
        flags.add("soft")
    if row["side"] == "front" and max(before["hotspotPixels"],after["hotspotPixels"]) >= 45:
        flags.add("hotspot")
    if decision and decision["key"] == face["key"] and decision.get("note","").strip():
        if decision["status"] == "reject":
            hard.add("manual-reject")
        elif decision["status"] == "pass" and not hard:
            flags.clear()
    else:
        decision = None
    return {"blockers":sorted(hard), "flags":sorted(flags), "review":decision,
            "status":"replace" if hard else "review" if flags else "pass"}


def review(faces, rows, folder):
    path = folder/"decisions.json"
    decisions = json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else {}
    for face,row in zip(faces,rows,strict=True):
        face.update(classify(face,row,decisions.get(face['id']+'/'+face['side'])))
    summary = dict(Counter(f["status"] for f in faces))
    summary.update(total=len(faces), pending=sum(f["status"]!="pass" for f in faces),
                   manualCorners=sum("corners" in f["crop"] for f in faces),
                   secondPass=sum("secondPass" in f["crop"] for f in faces))
    report = {"summary":summary,"faces":faces}
    template = Path(__file__).with_name("print_review.html")
    if template.exists():
        raw = json.dumps(report,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c")
        atomic_write(folder/"index.html",template.read_text(encoding="utf8").replace("/*REPORT*/",raw).encode())
    return report


def import_decisions(folder, changes, corner_path=None, *, report_path=None):
    """Merge only decisions for the exact inspected batch, all-or-nothing."""
    report = json.loads((report_path or folder/"report.json").read_text(encoding="utf8"))
    active = {r['id']+'/'+r['side']:r for r in report["faces"]}
    path = folder/"decisions.json"
    prior = json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else {}
    updates = {}
    for name,d in changes.items():
        face = active.get(name)
        if not face or d.get("key") != face["key"]:
            raise ValueError(f"Stale print review for {name}")
        if d.get("status") not in ("pass","reject","crop") or not d.get("note","").strip():
            raise ValueError(f"Decision and review note required for {name}")
        if d["status"]=="pass" and face["blockers"]:
            raise ValueError(f"Replace or correct the source for {name}")
        if d["status"] == "crop":
            points = d.get("corners",[])
            targets = ((0,0),(10000,0),(10000,10000),(0,10000))
            if not corner_path or len(points)!=4 or any(
                len(point)!=2 or any(type(v) is not int or not 0<=v<=10000 or abs(v-t)>650
                                     for v,t in zip(point,target))
                for point,target in zip(points,targets)
            ):
                raise ValueError(f"Unsafe corner adjustment for {name}")
            updates[face["sha"]] = dict(id=face["id"],side=face["side"],
                                        corners=points,reference=[10000,10000])
            prior.pop(name,None)
        else:
            prior[name] = d
    if updates:
        corners = json.loads(corner_path.read_text(encoding="utf8"))
        corners.update(updates)
        atomic_write(corner_path,(json.dumps(corners,indent=2)+"\n").encode())
    atomic_write(path,json.dumps(prior,ensure_ascii=False,indent=2).encode())


if __name__ == "__main__":
    from argparse import ArgumentParser
    import subprocess
    import sys
    root = Path(__file__).resolve().parents[1]
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("changes", type=Path)
    parser.add_argument("--staged", action="store_true", help="Validate against the full staged print review")
    args = parser.parse_args()
    changes = json.loads(args.changes.read_text(encoding="utf-8-sig"))
    report = root/"var/cardlab/renders/all/report.json" if args.staged else None
    import_decisions(root/"var/qa/press",changes,root/"scripts/print-corners.json",report_path=report)
    subprocess.run([sys.executable,str(root/"scripts/build-gallery-previews.py"),"--verify","--stage-only"],check=True)
