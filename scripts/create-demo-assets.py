"""Build original demo cards from four attributed CC photographs, not Topps scans.
Run manually with --download once. No image-generation API is called.
"""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
from urllib.request import Request, urlopen
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'static' / 'demo'
PHOTOS = [
    ('james', 'LeBron James', 'LEBRON', 'JAMES', '勒布朗 · 詹姆斯', '#e9b8ff', 'Erik Drost', 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0/', 'Lebron_James_2022small.jpg', 'https://upload.wikimedia.org/wikipedia/commons/1/13/Lebron_James_2022small.jpg'),
    ('curry', 'Stephen Curry', 'STEPHEN', 'CURRY', '斯蒂芬 · 库里', '#bde8ff', 'Erik Drost', 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0/', 'Steph_Curry_(51913911497).jpg', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1e/Steph_Curry_%2851913911497%29.jpg/1280px-Steph_Curry_%2851913911497%29.jpg'),
    ('tatum', 'Jayson Tatum', 'JAYSON', 'TATUM', '杰森 · 塔图姆', '#b9edbc', 'Erik Drost; crop: Shakeydeal33', 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0/', 'Jayson_Tatum_(cropped).jpg', 'https://upload.wikimedia.org/wikipedia/commons/d/da/Jayson_Tatum_%28cropped%29.jpg'),
    ('wembanyama', 'Victor Wembanyama', 'VICTOR', 'WEMBY', '维克托 · 文班亚马', '#f2cba5', 'Thomas S', 'CC BY-SA 2.0', 'https://creativecommons.org/licenses/by-sa/2.0/', 'Victor_Wembanyama_Mets_92.jpg', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5e/Victor_Wembanyama_Mets_92.jpg/1280px-Victor_Wembanyama_Mets_92.jpg'),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    variants = [('chrome', 'CHROME STUDY', '#dce1df'), ('refractor', 'REFRACTOR STUDY', '#bbd4ff'), ('prism', 'PRISM STUDY', '#dcc2ff')]
    manifest = []
    for person_index, (key, name, first, last, label, accent, author, license, license_url, source, url) in enumerate(PHOTOS):
        photo_path = OUT / f'{key}.webp'
        if not photo_path.exists() and args.download:
            request = Request(url, headers={'User-Agent': 'CardLab/0.1 (attributed open-source visual demo)'})
            with urlopen(request, timeout=45) as response:
                raw = response.read(50_000_000)
            image = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
            ImageOps.fit(image, (640, 800), centering=(0.5, 0.35)).save(photo_path, 'WEBP', quality=86)
        source_url = 'https://commons.wikimedia.org/wiki/File:' + source
        if photo_path.exists():
            photo = base64.b64encode(photo_path.read_bytes()).decode('ascii')
            artwork = f'<image href="data:image/webp;base64,{photo}" x="16" y="56" width="468" height="585" preserveAspectRatio="xMidYMid slice"/>'
        else:
            # A deliberately abstract, original athlete silhouette. No real
            # player's portrait, card art, name or card number is fabricated.
            name = ['The Playmaker', 'Beyond the Arc', 'Above the Rim', 'New Orbit'][person_index]
            first = 'FIELD STUDIES'
            last = ['PACE', 'ARC', 'FLIGHT', 'ORBIT'][person_index]
            label = ['节奏掌控', '弧线之外', '腾空时刻', '全新轨道'][person_index]
            author, license, license_url, source_url = 'CardLab', 'Original artwork', '', '/demo/'
            artwork = f'''<g><rect x="16" y="16" width="468" height="668" fill="#17272f"/><circle cx="280" cy="255" r="190" fill="{accent}" opacity=".08"/><path d="M0 440L500 180M0 500L500 240M0 560L500 300" stroke="{accent}" stroke-opacity=".13"/><circle cx="246" cy="210" r="36" fill="{accent}"/><path d="M218 246l68-6 44 122-66 59-63-88z" fill="{accent}"/><path d="M217 267l-70 71-36-46M282 260l62-73 20-80" fill="none" stroke="{accent}" stroke-width="27" stroke-linecap="round" stroke-linejoin="round"/><path d="M235 381l-40 110-49 24M281 386l55 66 47-13" fill="none" stroke="{accent}" stroke-width="37" stroke-linecap="round" stroke-linejoin="round"/><circle cx="365" cy="78" r="38" fill="none" stroke="{accent}" stroke-width="4"/><path d="M329 78h72M365 40c-26 15-26 59 0 76M365 40c26 15 26 59 0 76" fill="none" stroke="{accent}" stroke-width="2"/><text x="54" y="460" transform="rotate(-90 54 460)" fill="{accent}" fill-opacity=".4" font-family="Arial,sans-serif" font-size="12" letter-spacing="5">THE ART OF THE GAME</text></g>'''
        for variant, title, color in variants:
            number = f'CL-{len(manifest) + 1:03d}'
            file = OUT / f'{key}-{variant}.svg'
            svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="500" height="700" viewBox="0 0 500 700">
<title>CardLab original demo: {name} — {title}</title><desc>Not a Topps card scan. Photo: {author}; {license}; {source_url}. Changes: crop, resize, graphic layout.</desc>
<defs><linearGradient id="edge" x2="1" y2="1"><stop stop-color="#f5ffff"/><stop offset=".25" stop-color="{color}"/><stop offset=".5" stop-color="#747f8d"/><stop offset=".75" stop-color="{accent}"/><stop offset="1" stop-color="#ebfbf8"/></linearGradient><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#121a25" stop-opacity=".03"/><stop offset=".5" stop-color="#121a25" stop-opacity="0"/><stop offset="1" stop-color="#10151c"/></linearGradient><clipPath id="clip"><rect x="16" y="16" width="468" height="668" rx="12"/></clipPath></defs>
<rect width="500" height="700" rx="20" fill="#b7bfc9"/><rect x="4" y="4" width="492" height="692" rx="18" fill="url(#edge)"/>
<g clip-path="url(#clip)"><rect x="16" y="16" width="468" height="668" fill="#10151c"/>{artwork}<rect x="16" y="16" width="468" height="668" fill="url(#shade)"/>
<path d="M16 160L320 16h164v33L16 310z" fill="{color}" opacity=".09"/><path d="M16 504l468-220v6L16 510z" fill="{color}" opacity=".55"/>
<rect x="32" y="32" width="87" height="25" rx="3" fill="#edf3e6"/><text x="42" y="49" font-family="Arial,sans-serif" font-size="13" font-weight="800" letter-spacing="1.4" fill="#151b1b">CARDLAB</text>
<text x="465" y="48" text-anchor="end" font-family="Arial,sans-serif" font-size="10" letter-spacing="1.8" fill="#fff">COURTSIDE / 001</text>
<text x="38" y="540" font-family="Arial,sans-serif" font-size="17" font-weight="600" letter-spacing="6" fill="{color}">{first}</text>
<text x="33" y="601" font-family="Arial,sans-serif" font-size="65" font-weight="900" letter-spacing="-3" fill="#fff">{last}</text>
<path d="M37 624h426" stroke="#fff" stroke-opacity=".3"/><text x="38" y="649" font-family="Arial,sans-serif" font-size="11" letter-spacing="2" fill="{color}">{title}</text><text x="462" y="649" text-anchor="end" font-family="Arial,sans-serif" font-size="11" fill="#fff">{number}</text><text x="38" y="674" font-family="Arial,sans-serif" font-size="8" letter-spacing="1.3" fill="#c7ccd1">ORIGINAL DEMO · NOT AN OFFICIAL CARD SCAN</text></g>
<rect x="16" y="16" width="468" height="668" rx="12" fill="none" stroke="#fff" stroke-opacity=".65"/></svg>'''
            file.write_text(svg, encoding='utf-8')
            manifest.append({'id': f'demo-{key}-{variant}', 'name': name, 'label': label, 'number': number, 'variant': variant, 'accent': accent, 'imageUrl': f'/demo/{file.name}', 'sha256': hashlib.sha256(file.read_bytes()).hexdigest(), 'sourceUrl': source_url, 'author': author, 'license': license, 'licenseUrl': license_url})
    (OUT / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    (OUT / 'back.svg').write_text('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 700"><defs><pattern id="p" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M0 34L34 0M-17 17L17-17M17 51L51 17" stroke="#b4f16f" stroke-opacity=".1"/></pattern></defs><rect width="500" height="700" rx="20" fill="#18221e"/><rect x="16" y="16" width="468" height="668" rx="12" fill="url(#p)" stroke="#b4f16f" stroke-opacity=".6"/><circle cx="250" cy="310" r="111" fill="none" stroke="#b4f16f"/><circle cx="250" cy="310" r="93" fill="none" stroke="#b4f16f" stroke-opacity=".3"/><text x="250" y="315" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="42" letter-spacing="-2" fill="#e8f1df">CARDLAB</text><text x="250" y="347" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" letter-spacing="4" fill="#b4f16f">THE JOY OF DISCOVERY</text><text x="250" y="594" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" letter-spacing="3" fill="#b4f16f">COURTSIDE STUDIES 001</text><text x="250" y="620" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" fill="#adbaaf">Original demo back · Not an official NBA card</text></svg>''', encoding='utf-8')
    print(f'Built {len(manifest)} labeled original demo cards.')


if __name__ == '__main__':
    main()
