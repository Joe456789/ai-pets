"""3D 動作連續截圖：打開開發用的 3D 實驗室（/dev/pet3d），用固定時間步長跑動作，
每隔一小段時間截一張，拼成一張圖，方便比較動作自不自然、腳有沒有滑、身體有沒有穿進地板。

用法（先開開發伺服器 npm run dev:offline）：
    python e2e/anim_sheet.py [模型，預設 lab-mv4] [場景…，預設全部]
例如：python e2e/anim_sheet.py lab-mv4 walk sit
結果：e2e/out/anim/<模型>-<場景>.jpg
"""
import base64
import io
import os
import sys

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:3100").rstrip("/")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "anim")

# 場景：script 是第幾秒改速度或觸發什麼動作；every 是幾秒截一張；yaw 0 是側面、-0.6 斜前方
SCENES = {
    "walk": {"script": [{"t": 0, "speed": 0.75}], "seconds": 2.4, "every": 0.1},
    "trot": {"script": [{"t": 0, "speed": 2.2}], "seconds": 1.8, "every": 0.075},
    "gallop": {"script": [{"t": 0, "speed": 4.5}], "seconds": 1.6, "every": 0.067},
    "sit": {"script": [{"t": 0.2, "act": "sit"}], "seconds": 3.8, "every": 0.2},
    "jump": {"script": [{"t": 0.1, "act": "jump"}], "seconds": 1.5, "every": 0.067},
    "idle": {"script": [], "seconds": 6, "every": 0.5, "yaw": -0.6},
    # 姿勢：站 → 坐 → 趴 → 側躺 → 翻肚，以及從側躺起來
    "down": {"script": [{"t": 0.2, "posture": "down"}], "seconds": 4.2, "every": 0.2, "look": 0},
    "side": {"script": [{"t": 0.2, "posture": "side"}], "seconds": 7.2, "every": 0.3, "look": 0, "yaw": -0.35},
    "belly": {"script": [{"t": 0.2, "posture": "belly"}], "seconds": 7.2, "every": 0.3, "look": 0, "yaw": -0.35},
    "getup": {"script": [{"t": 0, "posture": "side"}, {"t": 5, "posture": "stand"}], "seconds": 9, "every": 0.375, "look": 0},
    # 動作
    "rollover": {"script": [{"t": 0.2, "act": "rollover"}], "seconds": 6, "every": 0.2, "look": 0, "yaw": -0.35},
    "shake": {"script": [{"t": 0.2, "act": "shake"}], "seconds": 1.6, "every": 0.067, "look": 0, "yaw": -1.1},
    "spin": {"script": [{"t": 0.2, "act": "spin"}], "seconds": 2.4, "every": 0.1, "look": 0},
    "paw": {"script": [{"t": 0.2, "act": "paw"}], "seconds": 4.4, "every": 0.2, "yaw": -0.7},
    "beg": {"script": [{"t": 0.2, "act": "beg"}], "seconds": 4.4, "every": 0.2},
    "bow": {"script": [{"t": 0.2, "act": "bow"}], "seconds": 2.4, "every": 0.1, "look": 0},
    "stretch": {"script": [{"t": 0.2, "act": "stretch"}], "seconds": 4.6, "every": 0.2, "look": 0},
    "sniff": {"script": [{"t": 0.2, "act": "sniff"}], "seconds": 3.6, "every": 0.15, "look": 0},
    "scratch": {"script": [{"t": 0.2, "act": "scratch"}], "seconds": 5.4, "every": 0.2, "yaw": -0.75},
    "circle": {"script": [{"t": 0.2, "act": "circle", "then": "down"}], "seconds": 6.4, "every": 0.267, "look": 0, "yaw": -0.5},
    "wiggle": {"script": [{"t": 0.2, "act": "wiggle"}], "seconds": 9.6, "every": 0.4, "look": 0, "yaw": -0.35},
    # 沒人理牠時自己找事做（一分鐘）
    "brain": {"script": [], "seconds": 120, "every": 3, "yaw": -0.6, "idle": True},
}
COLS = 6
SCALE = 0.4


def sheet(shots: list[str], every: float, title: str) -> Image.Image:
    frames = [Image.open(io.BytesIO(base64.b64decode(s.split(",", 1)[1]))).convert("RGB") for s in shots]
    w, h = int(frames[0].width * SCALE), int(frames[0].height * SCALE)
    rows = (len(frames) + COLS - 1) // COLS
    img = Image.new("RGB", (COLS * w, rows * h + 24), (250, 248, 242))
    d = ImageDraw.Draw(img)
    d.text((6, 6), title, fill=(40, 40, 40))
    for i, f in enumerate(frames):
        x, y = (i % COLS) * w, (i // COLS) * h + 24
        img.paste(f.resize((w, h)), (x, y))
        d.text((x + 4, y + 3), f"{i * every:.2f}s", fill=(60, 60, 60))
    return img


def main() -> int:
    model = sys.argv[1] if len(sys.argv) > 1 else "lab-mv4"
    names = sys.argv[2:] or list(SCENES)
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 900, "height": 1200})
        errors: list[str] = []
        page.on("pageerror", lambda ex: errors.append(str(ex)))
        page.goto(f"{BASE}/dev/pet3d?f={model}", wait_until="networkidle", timeout=120000)
        page.wait_for_function("window.__lab && window.__lab.model", timeout=120000)
        for name in names:
            sc = SCENES[name]
            shots = page.evaluate("o => window.__lab.sim(o)", sc)
            path = os.path.join(OUT, f"{model}-{name}.jpg")
            sheet(shots, sc.get("every", 0.25), f"{model} / {name}").save(path, quality=85)
            print(f"{name}: {len(shots)} 張 → {path}")
        browser.close()
        if errors:
            print("頁面錯誤：", errors[:3])
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
