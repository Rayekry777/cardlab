"""Build an offline player snapshot. Contains locally licensed/private art; keep it local."""
import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

root = Path(__file__).resolve().parents[1]
build = root / "build"
out = root / "var/qa/showcase"
out.mkdir(parents=True, exist_ok=True)
target = out / "CardLab-local.zip"
for path in ["index.html", "studio/index.html", "proof/index.html", "previews/nba-local/masks"]:
    if not (build / path).exists():
        raise SystemExit("Run the local build first")
with ZipFile(target, "w", allowZip64=True) as bundle:
    for file in sorted(build.rglob("*")):
        if not file.is_file():
            continue
        path = file.relative_to(build).as_posix()
        method = ZIP_STORED if file.suffix.lower() in {".jpg", ".webp", ".png"} else ZIP_DEFLATED
        bundle.write(file, "CardLab/site/" + path, compress_type=method)
    bundle.write(root / "THIRD_PARTY_NOTICES.md", "CardLab/THIRD_PARTY_NOTICES.md")
    for file in (root / "LICENSES").rglob("*"):
        if file.is_file():
            bundle.write(file, "CardLab/" + file.relative_to(root).as_posix())
    bundle.writestr("CardLab/README.txt",
        "CardLab / 仅供本机使用，勿上传或公开分发。\n"
        "解压后在 CardLab 目录执行 python -m http.server 5281 --bind 127.0.0.1 --directory site\n"
        "浏览器打开 http://127.0.0.1:5281/ ，如已有同端口的开发服务，请先关闭该服务。\n"
        "工程、库存、收藏随浏览器及网址保存，换设备或端口前在创作室导出完整备份。\n"
        "这个安装包不含个人存档。生产玩家版不包含管理入口。\n")
with ZipFile(target) as bundle:
    bad = bundle.testzip()
    if bad is not None:
        raise RuntimeError("Archive corruption: " + bad)
    print(len(bundle.namelist()), "entries checked")
with target.open("rb") as stream:
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
target.with_suffix(".zip.sha256").write_text(digest + "  " + target.name + "\n", encoding="utf-8")
print(target.name, target.stat().st_size, digest)
