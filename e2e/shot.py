"""截單一頁的手機畫面：python e2e/shot.py /plans [guest|demo|owner] [輸出檔名]"""
import os, sys
from playwright.sync_api import sync_playwright
BASE = os.environ.get("BASE", "http://localhost:3100")
path, who = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "guest")
out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "shot.png")
UA = {"guest": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"}.get(who, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.0.0")
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, user_agent=UA)
    pg = ctx.new_page()
    if who == "demo": pg.goto(BASE + "/demo")
    if who == "owner": pg.request.post(BASE + "/api/auth/dev")
    pg.goto(BASE + path, wait_until="networkidle")
    pg.wait_for_timeout(600)
    pg.evaluate("document.querySelectorAll('nextjs-portal').forEach(e=>e.remove())")
    pg.screenshot(path=out, full_page=True)
    print(out, pg.evaluate("document.documentElement.scrollWidth - innerWidth"))
    b.close()
