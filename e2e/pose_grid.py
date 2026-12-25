"""靜態姿勢、多個角度：打開 /dev/pet3d，把每個姿勢從側面、斜前方、正前方各截一張，拼成一張圖。

用法（先開開發伺服器 npm run dev:offline）：
    python e2e/pose_grid.py <模型> "down=1" "side=1,sideDir=-1" ...
結果：e2e/out/anim/<模型>-poses.jpg
"""
import base64
import io
import os
import sys

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:3100").rstrip("/")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "anim")
VIEWS = [("側面", 0.0), ("斜前方", -0.75), ("正前方", -1.5708), ("斜後方", 2.3)]
SCALE = 0.5


def parse(spec: str) -> dict:
    out = {}
    for kv in filter(None, spec.split(",")):
        k, v = kv.split("=")
        out[k.strip()] = float(v)
    return out


def main() -> int:
    model = sys.argv[1]
    specs = sys.argv[2:]
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 900, "height": 1200})
        errors: list[str] = []
        page.on("pageerror", lambda ex: errors.append(str(ex)))
        page.goto(f"{BASE}/dev/pet3d?f={model}", wait_until="networkidle", timeout=120000)
        page.wait_for_function("window.__lab && window.__lab.model", timeout=120000)
        rows = []
        for spec in specs:
            row = []
            for _, yaw in VIEWS:
                url = page.evaluate("([o, y]) => window.__lab.snap(o, y)", [parse(spec), yaw])
                row.append(Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))).convert("RGB"))
            rows.append((spec, row))
        w, h = int(rows[0][1][0].width * SCALE), int(rows[0][1][0].height * SCALE)
        img = Image.new("RGB", (len(VIEWS) * w, len(rows) * h), (250, 248, 242))
        d = ImageDraw.Draw(img)
        for r, (spec, row) in enumerate(rows):
            for c, f in enumerate(row):
                img.paste(f.resize((w, h)), (c * w, r * h))
                d.text((c * w + 4, r * h + 3), f"{spec}  [{VIEWS[c][1]:+.2f}]", fill=(60, 60, 60))
        path = os.path.join(OUT, f"{model}-poses.jpg")
        img.save(path, quality=85)
        print(path)
        browser.close()
        if errors:
            print("頁面錯誤：", errors[:3])
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
