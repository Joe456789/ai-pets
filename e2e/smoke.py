"""逐頁冒煙測試：用手機大小的瀏覽器打開每一頁，檢查狀態碼、瀏覽器錯誤、畫面有沒有被撐破，並截圖。

用法（先用離線模式開網站：npm run dev:offline）：
    python e2e/smoke.py [網址，預設 http://localhost:3100]
結果：e2e/out/smoke.json 和每頁截圖 e2e/out/<身分>-<頁面>.png。有任何一頁不通過，結束代碼是 1。
"""
import json
import os
import re
import sys
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)

LINE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.0.0"
SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

# (身分, 頁面)。身分：guest＝沒登入的手機瀏覽器；demo＝示範帳號（在 LINE 裡）；owner＝本機測試飼主（在 LINE 裡）；desktop＝沒登入的電腦
PAGES = {
    "guest": ["/", "/assess", "/assess/basis", "/learn", "/learn/before-promise", "/me", "/memorial", "/care", "/change", "/pets/new",
              "/promise", "/prepare", "/plans", "/privacy", "/terms", "/family", "/join/not-a-real-token-123"],
    "demo": ["/me", "/assess/demo-assess-1", "/change/demo-change-1", "/care", "/learn", "/pets/demo-mochi/records", "/pets/demo-mochi/visit", "/memorial",
             "/memorial/demo-memorial-afu", "/memorial/demo-memorial-afu/ar", "/memorial/new", "/promise", "/promise/demo-promise-mochi",
             "/prepare", "/family", "/family/demo-preview", "/plans", "/ops"],
    "owner": ["/me", "/pets/new", "/care", "/change", "/memorial", "/memorial/new", "/learn", "/promise", "/prepare", "/plans",
              "/family", "/ops", "/assess", "/privacy", "/terms"],
    # 電腦大小的螢幕（沒登入）
    "desktop": ["/", "/assess", "/plans", "/promise", "/prepare", "/privacy", "/learn"],
}
# 還沒做的頁面先略過（做好後移出這個集合）
SKIP = set(os.environ.get("SMOKE_SKIP", "").split(",")) - {""}


def slug(path: str) -> str:
    return re.sub(r"[^0-9a-zA-Z]+", "_", path).strip("_") or "home"


def main() -> int:
    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for who, paths in PAGES.items():
            if who == "desktop":
                ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            else:
                ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True,
                                          user_agent=SAFARI_UA if who == "guest" else LINE_UA)
            page = ctx.new_page()
            errors: list[str] = []
            # 換頁時，上一頁收尾發出的錯誤（例如正在讀的 3D 被中斷）會晚一點才送到；
            # 新頁面真的開始（主框架換到新網址）之後的錯誤才算這一頁的
            started = {"on": True}
            def on_nav(frame):
                if frame == page.main_frame:
                    started["on"] = True
            page.on("framenavigated", on_nav)
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" and started["on"] else None)
            page.on("pageerror", lambda ex: errors.append(str(ex)) if started["on"] else None)
            if who == "demo":
                page.goto(BASE + "/demo")
            elif who == "owner":
                page.request.post(BASE + "/api/auth/dev")
            for path in paths:
                if path in SKIP:
                    continue
                errors.clear()
                started["on"] = False
                status = 0
                try:
                    res = page.goto(BASE + path, wait_until="networkidle", timeout=60000)
                    status = res.status if res else 0
                    page.wait_for_timeout(500)
                    overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                    title = page.evaluate("(document.querySelector('h1')?.innerText || '').slice(0, 40)")
                    page.screenshot(path=os.path.join(OUT, f"{who}-{slug(path)}.png"), full_page=True)
                except Exception as ex:  # noqa: BLE001 — 任何錯誤都記下來，不中斷其他頁
                    errors.append(f"開頁失敗：{ex}")
                    overflow, title = 0, ""
                # 忽略開發模式才有的雜訊（React DevTools 提示、HMR 連線）
                errs = [e for e in errors if "Download the React DevTools" not in e and "[HMR]" not in e and "webpack-hmr" not in e]
                ok = status == 200 and overflow <= 1 and not errs
                results.append({"who": who, "path": path, "status": status, "overflow": overflow, "h1": title, "errors": errs[:5], "ok": ok})
                print(f"{'通過' if ok else '失敗'}  {who:7} {path:36} {status} 溢出={overflow} {title} {'；'.join(errs[:2])}")
            ctx.close()
        browser.close()
    json.dump(results, open(os.path.join(OUT, "smoke.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    bad = [r for r in results if not r["ok"]]
    print(f"\n共 {len(results)} 頁，通過 {len(results) - len(bad)}，失敗 {len(bad)}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
