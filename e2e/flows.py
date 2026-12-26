"""完整使用流程測試：像真的飼主一樣操作網頁（本機測試帳號），每一步都檢查畫面上有沒有出現該有的東西。

用法（先用離線模式開網站：npm run dev:offline）：
    python e2e/flows.py [網址，預設 http://localhost:3100]
每個流程獨立記錄通過或失敗，結果在 e2e/out/flows.json；有任何流程失敗，結束代碼是 1。
測試會建立名字開頭是「測試」的毛孩，最後把它們刪掉。
"""
import json
import os
import re
import sys
import time
import traceback
from playwright.sync_api import Page, expect, sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)
LINE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.0.0"
SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
STAMP = time.strftime("%H%M%S")
PET = f"測試{STAMP}"

results: list[dict] = []
FLOWS = []


def flow(name):
    def deco(fn):
        FLOWS.append((name, fn))
        return fn
    return deco


def shot(page: Page, name: str):
    page.screenshot(path=os.path.join(OUT, f"flow-{name}.png"), full_page=True)


def pet_id(page: Page, name: str) -> str:
    """從「我的毛孩」找到這隻毛孩的 ID（醫療紀錄連結裡有）。"""
    page.goto(BASE + "/me")
    item = page.locator(".item", has_text=name).first
    href = item.locator("a[href*='/records']").first.get_attribute("href") or ""
    m = re.search(r"/pets/([^/]+)/records", href)
    assert m, f"找不到 {name} 的連結"
    return m.group(1)


# ---------- 流程 ----------

@flow("新增毛孩")
def f_add_pet(page: Page):
    page.goto(BASE + "/pets/new")
    page.get_by_label("名字").fill(PET)
    page.get_by_label("種類").select_option("貓")
    page.get_by_role("button", name="儲存").click()
    page.wait_for_url(re.compile(r"/me\?added="))
    expect(page.locator(".item", has_text=PET)).to_be_visible()
    expect(page.get_by_text(f"已新增{PET}！")).to_be_visible()


@flow("還沒有醫療紀錄時，可以先看示範的看診摘要（標明是虛構的）")
def f_visit_example(page: Page):
    pid = pet_id(page, PET)
    page.goto(BASE + f"/pets/{pid}/records")
    page.get_by_role("link", name="看看示範的摘要").click()
    page.wait_for_url(re.compile(r"/pets/demo-mochi/visit$"))
    expect(page.get_by_text("這是示範的看診摘要，資料是虛構的")).to_be_visible()
    expect(page.get_by_role("heading", name="麻糬的看診摘要")).to_be_visible()
    # 示範毛孩的醫療紀錄本身還是看不到
    page.goto(BASE + "/pets/demo-mochi/records")
    expect(page.get_by_text("找不到這個頁面")).to_be_visible()


@flow("生活變動檢查：只有一隻毛孩不用再選，AI 暫停也拿得到清單，存下來的可以刪")
def f_change(page: Page):
    page.goto(BASE + "/change")
    expect(page.get_by_text("第 1 題，共 6 題")).to_be_visible()
    expect(page.get_by_role("heading", name=f"{PET}接下來會遇到什麼變動？")).to_be_visible()
    page.get_by_role("button", name="搬家", exact=True).click()
    page.get_by_role("button", name="已經發生", exact=True).click()
    page.get_by_role("button", name="還不確定", exact=True).click()
    page.get_by_role("button", name="家人或室友", exact=True).click()
    page.get_by_role("button", name="有點擔心", exact=True).click()
    page.get_by_role("button", name="看我的準備清單").click()
    expect(page.get_by_role("heading", name=f"{PET}・搬家")).to_be_visible(timeout=30000)
    expect(page.get_by_text("這份清單已存到你的帳號")).to_be_visible()
    # 可以用 LINE 先問家人朋友，訊息先寫好
    ask = page.get_by_role("link", name="用 LINE 先問問家人朋友").get_attribute("href") or ""
    assert "line.me/R/share" in ask and "%E6%90%AC%E5%AE%B6" in ask, ask  # 「搬家」
    # 回到生活變動檢查，上面列出存過的清單
    page.goto(BASE + "/change")
    expect(page.locator("a[href^='/change/']", has_text=f"{PET}・搬家")).to_be_visible()
    # 存下來的清單可以刪掉，刪完回「我的毛孩」
    page.goto(BASE + "/me")
    page.locator("a[href^='/change/']", has_text="搬家").first.click()
    page.wait_for_url(re.compile(r"/change/[0-9a-f-]{36}$"))
    page.once("dialog", lambda d: d.accept())
    page.get_by_role("button", name="刪除這份準備清單").click()
    page.wait_for_url(BASE + "/me")
    expect(page.locator("a[href^='/change/']", has_text="搬家")).to_have_count(0)


@flow("飼養前評估（登入）：報告存到帳號，第二次會跟上次比，可以刪除")
def f_assess(page: Page):
    def take(fund: str):
        page.goto(BASE + "/assess")
        answers = ["貓", "4～8 小時", "1 小時以上", "很少", "4,000～6,000 元", fund, "自有住宅", "公寓或大樓",
                   None, "沒有", None, "養過貓或狗", "家人或室友", "應該可以", "想了很久"]
        for a in answers:
            if a is None:
                page.locator(".choices .btn.primary").click()
            else:
                page.get_by_role("button", name=a, exact=True).click()
        page.get_by_role("button", name="看我的評估報告").click()
        expect(page.get_by_text("這份報告已存到你的帳號")).to_be_visible(timeout=20000)
    take("沒有")
    expect(page.locator(".readiness-change")).to_have_count(0)
    # 回到評估頁，上面先放上次的結果
    page.goto(BASE + "/assess")
    expect(page.get_by_text(re.compile(r"上次是 \d+ 分"))).to_be_visible()
    # 存了預備金再做一次：看得到比上次多了幾分
    take("1～3 萬元")
    expect(page.locator(".readiness-change.up")).to_contain_text("比上次")
    expect(page.locator(".readiness-change.up")).to_contain_text("多了")
    shot(page, "assess-again")
    # 可以用 LINE 和一起住的人討論：分數和評估網址都在訊息裡
    talk = page.get_by_role("link", name=re.compile("用 LINE 和一起住的人討論")).get_attribute("href") or ""
    assert "line.me/R/share" in talk and "%2Fassess" in talk, talk
    page.goto(BASE + "/me")
    expect(page.locator(".score-diff.up").first).to_contain_text("比上次 +")
    page.locator("a[href^='/assess/']").filter(has_not_text="評估的依據").first.click()
    page.wait_for_url(re.compile(r"/assess/[0-9a-f-]{36}$"))
    expect(page.locator(".readiness-change.up")).to_contain_text("多了")
    url = page.url
    page.once("dialog", lambda d: d.accept())
    page.get_by_role("button", name="刪除這份評估").click()
    page.wait_for_url(BASE + "/me")
    page.goto(url)
    expect(page.get_by_role("heading", name="找不到這個頁面")).to_be_visible()


@flow("簽飼養承諾書（登入）")
def f_promise(page: Page):
    pid = pet_id(page, PET)
    page.goto(BASE + f"/promise?pet={pid}")
    expect(page.get_by_role("button", name=PET)).to_have_attribute("aria-pressed", "true")
    page.get_by_label("名字或稱呼").fill("姊姊")
    page.get_by_text("我已經問過對方，對方答應了").click()
    page.get_by_text("先請家人或朋友暫時幫忙").click()
    page.get_by_label("想對牠說的話").fill("歡迎回家")
    page.get_by_label("簽名（打上你的名字）").fill("測試飼主")
    page.get_by_role("button", name="簽下承諾").click()
    page.wait_for_url(re.compile(r"/promise/[0-9a-f-]{36}$"))
    expect(page.get_by_text(f"我會照顧{PET}一輩子")).to_be_visible()
    expect(page.get_by_text("已經說好")).to_be_visible()
    shot(page, "promise")
    # 情況變了可以重新簽
    expect(page.get_by_role("heading", name="情況變了嗎？")).to_be_visible()
    # 回清單看得到
    page.goto(BASE + "/promise")
    expect(page.locator(".item", has_text=PET)).to_be_visible()


@flow("還沒養時簽的承諾書，接回家後可以連到牠")
def f_promise_link(page: Page):
    page.goto(BASE + "/promise")
    page.get_by_role("button", name="還沒養，給未來的毛孩").click()
    page.get_by_role("checkbox", name="我有可以託付的人").uncheck()
    page.get_by_label("簽名（打上你的名字）").fill("測試飼主")
    page.get_by_role("button", name="簽下承諾").click()
    page.wait_for_url(re.compile(r"/promise/[0-9a-f-]{36}$"))
    url = page.url
    page.goto(BASE + "/me")
    page.get_by_text("把承諾書連到你的毛孩").click()
    page.wait_for_url(url)
    page.get_by_role("button", name=f"這是給{PET}的").click()
    expect(page.get_by_text(f"我會照顧{PET}一輩子")).to_be_visible()
    expect(page.get_by_role("heading", name="已經接牠回家了嗎？")).to_have_count(0)


@flow("承諾書少勾核心條文不能簽")
def f_promise_core(page: Page):
    page.goto(BASE + "/promise")
    page.get_by_text("絕不棄養", exact=True).click()
    expect(page.get_by_text("要勾選才能簽")).to_be_visible()
    expect(page.get_by_role("button", name="簽下承諾")).to_be_disabled()


@flow("養前準備清單：勾選會存起來")
def f_prepare(page: Page):
    page.goto(BASE + "/prepare")
    page.get_by_role("button", name="狗", exact=True).click()
    page.get_by_role("button", name="大型", exact=True).click()
    rent = page.get_by_role("button", name="租屋", exact=True)
    if rent.get_attribute("aria-pressed") != "true":
        rent.click()
    # 上次測試可能已經勾過：反過來勾，再確認重新整理後還是一樣
    box = page.locator("label.prep-item", has_text="請房東書面同意").locator("input")
    want = not box.is_checked()
    box.set_checked(want)
    expect(page.get_by_text("已存到你的帳號")).to_be_visible(timeout=10000)
    page.reload()
    expect(page.get_by_role("button", name="大型", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(page.locator("label.prep-item", has_text="請房東書面同意").locator("input")).to_be_checked(checked=want)
    expect(page.get_by_text("儲存中…")).to_have_count(0)
    # 傳給家人分工：勾過的就不在訊息裡
    import urllib.parse
    msg = urllib.parse.unquote(page.get_by_role("link", name="用 LINE 和家人分工").get_attribute("href").split("text=")[1])
    assert ("請房東書面同意" in msg) != want, msg
    shot(page, "prepare")


def receipt_photo() -> str:
    """畫一張假的單據照片（只用來測上傳，內容是虛構的）。"""
    from PIL import Image, ImageDraw
    path = os.path.join(OUT, "fake-receipt.jpg")
    img = Image.new("RGB", (600, 800), "white")
    d = ImageDraw.Draw(img)
    for i, t in enumerate(["TEST CLINIC", "2026-12-20", "VACCINE 900", "CHECK 300", "TOTAL 1200"]):
        d.text((40, 60 + i * 60), t, fill="black")
    img.save(path, quality=85)
    return path


@flow("醫療紀錄：AI 暫停時拍單據自己填")
def f_record_photo(page: Page):
    pid = pet_id(page, PET)
    page.goto(BASE + f"/pets/{pid}/records")
    page.locator("section.upload input[type=file]").set_input_files(receipt_photo())
    expect(page.get_by_role("heading", name="照著單據填重點")).to_be_visible(timeout=20000)
    expect(page.get_by_text("照片已經先放著")).to_be_visible()
    page.get_by_label("看診日期").fill("2026-12-20")
    page.get_by_label("項目（一行一個）").fill("疫苗（三合一）\n健康檢查")
    page.get_by_label("金額（元）").fill("1200")
    page.get_by_role("button", name="存檔", exact=True).click()
    expect(page.get_by_text("已經存到下面的紀錄了")).to_be_visible()
    rec = page.locator("article.rec", has_text="疫苗（三合一）")
    expect(rec).to_contain_text("1,200 元")
    expect(rec.locator("img.thumb")).to_be_visible()
    shot(page, "record-manual")


@flow("醫療紀錄：不拍照自己填、可以修改；回診日會出現在照顧日曆")
def f_record_blank(page: Page):
    pid = pet_id(page, PET)
    page.goto(BASE + f"/pets/{pid}/records")
    page.get_by_role("button", name="不拍照，自己填一筆").click()
    page.get_by_role("button", name="存檔", exact=True).click()
    expect(page.get_by_text("請至少填看診日期")).to_be_visible()
    page.get_by_label("看診日期").fill("2099-01-01")
    page.get_by_role("button", name="存檔", exact=True).click()
    expect(page.get_by_text("看診日期不能是未來")).to_be_visible()
    page.get_by_label("看診日期").fill("")
    page.get_by_label("醫院").fill("測試動物醫院")
    page.get_by_label("藥品（一行一個，「藥名：用法」）").fill("心絲蟲預防藥：每月一次")
    page.get_by_role("button", name="存檔", exact=True).click()
    rec = page.locator("article.rec", has_text="心絲蟲預防藥")
    expect(rec).to_contain_text("自己填的紀錄")
    expect(rec).to_contain_text("測試動物醫院")
    # 打錯字可以改：醫院名稱改掉、補上金額
    rec.get_by_role("button", name="修改").click()
    rec.get_by_label("醫院").fill("測試第二動物醫院")
    rec.get_by_label("金額（元）").fill("350")
    rec.get_by_role("button", name="存檔", exact=True).click()
    rec = page.locator("article.rec", has_text="心絲蟲預防藥")
    expect(rec).to_contain_text("測試第二動物醫院")
    expect(rec).to_contain_text("350 元")
    # 補上回診日：照顧日曆的「接下來的回診」會出現
    import datetime
    follow = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
    rec.get_by_role("button", name="修改").click()
    rec.get_by_label("回診日期（選填，前一天用 LINE 提醒你）").fill(follow)
    rec.get_by_role("button", name="存檔", exact=True).click()
    expect(page.locator("article.rec", has_text="心絲蟲預防藥")).to_contain_text("回診")
    page.goto(BASE + "/care")
    expect(page.get_by_role("heading", name="接下來的回診")).to_be_visible()
    expect(page.locator(".item", has_text=f"{PET}回診")).to_contain_text("測試第二動物醫院")


@flow("看診摘要：紀錄和用藥整理成一頁，想問醫生的事會留著")
def f_visit(page: Page):
    pid = pet_id(page, PET)
    page.goto(BASE + f"/pets/{pid}/records")
    page.get_by_role("link", name="看診摘要", exact=True).click()
    page.wait_for_url(re.compile(r"/visit$"))
    expect(page.get_by_role("heading", name=f"{PET}的看診摘要")).to_be_visible()
    expect(page.locator(".visit-entry")).to_have_count(2)
    expect(page.locator(".visit-entry", has_text="疫苗（三合一）")).to_contain_text("2026/12/20")
    expect(page.locator(".visit-list")).to_contain_text("心絲蟲預防藥：每月一次")
    expect(page.get_by_role("button", name="列印或存成 PDF")).to_be_visible()
    note = page.get_by_label(re.compile("這次想問醫生的事"))
    note.fill("最近比較常抓耳朵")
    page.reload()
    expect(page.get_by_label(re.compile("這次想問醫生的事"))).to_have_value("最近比較常抓耳朵")
    shot(page, "visit")


@flow("照顧日曆加到手機行事曆：訂閱網址、內容、重新產生後舊的失效")
def f_calendar(page: Page):
    page.goto(BASE + "/care")
    # 先幫測試毛孩加一個照顧項目，行事曆裡才看得到
    which = page.get_by_label("哪一隻")  # 只有一隻毛孩時不會出現
    if which.count():
        which.select_option(label=PET)
    page.get_by_label("項目名稱").fill("測試驅蟲")
    page.get_by_label("上次做的日期").fill("2026-12-01")
    page.get_by_role("button", name="加入", exact=True).click()
    expect(page.get_by_text(f"已加入：{PET}的測試驅蟲")).to_be_visible()
    gen = page.get_by_role("button", name="產生我的行事曆網址")
    if gen.count():
        gen.click()
    link = page.get_by_role("link", name="打開訂閱頁")
    expect(link).to_be_visible()
    href = link.get_attribute("href") or ""
    assert re.fullmatch(r"/cal/[\w-]{22}\?openExternalBrowser=1", href), href
    page.goto(BASE + href)
    expect(page.get_by_role("heading", name="加到手機行事曆")).to_be_visible()
    webcal = page.get_by_role("link", name="訂閱行事曆").get_attribute("href") or ""
    assert webcal.startswith("webcal://") and webcal.endswith(".ics"), webcal
    feed = page.locator("input.copy-field").input_value()
    r = page.request.get(feed)
    assert r.status == 200 and "text/calendar" in r.headers.get("content-type", ""), (r.status, r.headers)
    ics = r.text().replace("\r\n ", "")
    assert f"SUMMARY:{PET}：測試驅蟲" in ics and "DTSTART;VALUE=DATE:20270101" in ics, ics[:600]
    shot(page, "calendar-subscribe")
    # 不小心傳出去：重新產生，舊的馬上失效
    page.goto(BASE + "/care")
    page.once("dialog", lambda d: d.accept())
    page.get_by_role("button", name=re.compile("重新產生網址")).click()
    expect(page.get_by_text("已經換成新的網址")).to_be_visible()
    new_href = page.get_by_role("link", name="打開訂閱頁").get_attribute("href") or ""
    assert new_href != href, new_href
    assert page.request.get(feed).status == 404
    token = re.search(r"/cal/([\w-]+)", new_href).group(1)
    assert page.request.get(f"{BASE}/api/cal/{token}.ics").status == 200


@flow("照顧項目：可以改完成日期、改間隔；斷線時有提示")
def f_care_done_date(page: Page):
    page.goto(BASE + "/care")
    item = page.locator(".item", has_text="測試驅蟲").filter(has_text=PET).first
    item.get_by_role("button", name="改日期").click()
    item.get_by_label("哪一天做的").fill("2026-11-30")
    item.get_by_role("button", name="記下").click()
    expect(item.get_by_text("比上次（2026/12/01）還早")).to_be_visible()
    item.get_by_label("哪一天做的").fill("2026-12-20")
    item.get_by_role("button", name="記下").click()
    expect(page.locator(".item", has_text="測試驅蟲").filter(has_text="上次 2026/12/20")).to_be_visible()
    expect(page.locator(".item", has_text="測試驅蟲").get_by_text("記下了，下次是")).to_be_visible()
    # 獸醫說這種藥三個月一次：改間隔
    item = page.locator(".item", has_text="測試驅蟲").filter(has_text=PET).first
    item.get_by_role("button", name="修改").click()
    item.get_by_label("每幾個月").fill("3")
    item.get_by_role("button", name="存檔").click()
    expect(page.locator(".item", has_text="測試驅蟲").filter(has_text="每 3 個月")).to_be_visible()
    # 手機網路斷掉時按「完成了」：顯示看得懂的訊息，不會整頁變成錯誤畫面
    item = page.locator(".item", has_text="測試驅蟲").filter(has_text=PET).first
    page.context.set_offline(True)
    try:
        item.get_by_role("button", name="完成了").click()
        expect(item.get_by_text("連線不穩，沒有送出")).to_be_visible()
    finally:
        page.context.set_offline(False)
    expect(page.get_by_role("heading", name="照顧日曆")).to_be_visible()


@flow("家人共同照顧：邀請、加入、看得到、移除")
def f_family(page: Page):
    page.goto(BASE + "/family")
    page.get_by_role("button", name="產生邀請連結").click()
    url = page.get_by_label(re.compile("邀請連結")).input_value()
    assert "/join/" in url, url
    fctx = page.context.browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, user_agent=LINE_UA)
    fp = fctx.new_page()
    fp.set_default_timeout(15000)
    fp.on("dialog", lambda d: d.accept())
    try:
        fp.request.post(BASE + "/api/auth/dev?as=family")
        fp.goto(url)
        fp.get_by_role("button", name="加入，一起照顧").click()
        fp.wait_for_url(re.compile(r"/family/[\w-]+$"))
        expect(fp.get_by_role("heading", name="本機測試飼主的毛孩")).to_be_visible()
        expect(fp.get_by_text(PET, exact=True)).to_be_visible()
        fam_url = fp.url
        shot(fp, "family-view")
        # 家人帶牠去看醫生：打得開看診摘要
        fp.locator("section.card", has=fp.get_by_text(PET, exact=True)).get_by_role("link", name=re.compile("看診摘要")).click()
        fp.wait_for_url(re.compile(r"/visit\?f=[\w-]+$"))
        expect(fp.get_by_role("heading", name=f"{PET}的看診摘要")).to_be_visible()
        expect(fp.locator(".visit-entry", has_text="疫苗（三合一）")).to_be_visible()
        visit_url = fp.url
        # 同一個連結再打開：已經加入，直接帶過去
        fp.goto(url)
        expect(fp.get_by_text("你已經在一起照顧了")).to_be_visible()
        # 飼主的 LINE 收到「家人加入了」（離線模式寫進本機寄件匣）
        page.goto(BASE + "/dev/outbox")
        expect(page.locator("main")).to_contain_text("加入了家人共同照顧")
        page.goto(BASE + "/family")
        # 家人在「我的毛孩」也看得到
        fp.goto(BASE + "/me")
        expect(fp.get_by_text("本機測試飼主的毛孩")).to_be_visible()
        # 飼主移除家人之後，家人就看不到了
        page.on("dialog", lambda d: d.accept())
        page.reload()
        item = page.locator(".item", has_text="本機測試家人")
        expect(item).to_be_visible()
        item.get_by_role("button", name="移除").click()
        expect(page.locator(".item", has_text="本機測試家人")).to_have_count(0)
        fp.goto(fam_url)
        expect(fp.get_by_role("heading", name="找不到這個頁面")).to_be_visible()
        fp.goto(visit_url)
        expect(fp.get_by_role("heading", name="找不到這個頁面")).to_be_visible()
        # 清掉第二個測試帳號
        fp.goto(BASE + "/me")
        fp.get_by_role("button", name="刪除帳號").click()
        fp.get_by_label("請打「刪除帳號」確認").fill("刪除帳號")
        fp.get_by_role("button", name="永久刪除").click()
        fp.wait_for_url(re.compile(r"/me\?deleted=1$"))
    finally:
        fctx.close()


@flow("還沒有紀念的人可以先看示範的 3D 紀念（標明是虛構的）")
def f_memorial_example(page: Page):
    page.goto(BASE + "/memorial")
    page.get_by_text("先看看完成的樣子").click()
    page.wait_for_url(re.compile(r"/memorial/demo-memorial-afu$"))
    expect(page.get_by_text("這是示範用的 3D 紀念，資料是虛構的")).to_be_visible()
    page.get_by_role("link", name="打開鏡頭，讓阿福陪你").click()
    page.wait_for_url(re.compile(r"/memorial/demo-memorial-afu/ar$"))
    expect(page.get_by_role("button", name="打開鏡頭")).to_be_visible()


@flow("營運數據看得到自己剛建立的資料")
def f_ops(page: Page):
    page.goto(BASE + "/ops")
    funnel = page.locator("section", has_text="責任飼養漏斗")
    expect(funnel.locator(".meter", has_text="新增了毛孩")).to_contain_text("1")
    expect(page.get_by_text("示範帳號")).to_be_visible()
    shot(page, "ops")


@flow("小學堂的主動推播可以關掉、再打開")
def f_lesson_off(page: Page):
    page.goto(BASE + "/me")
    row = page.locator(".row", has_text="LINE 小學堂推播")
    expect(row).to_contain_text("每月一課")
    row.get_by_role("button", name="不要主動推").click()
    expect(row).to_contain_text("已關閉")
    page.reload()
    expect(page.locator(".row", has_text="LINE 小學堂推播")).to_contain_text("已關閉")
    # 小學堂頁也說得出怎麼重新開啟
    page.goto(BASE + "/learn")
    expect(page.get_by_text("你已經關掉 LINE 主動推課")).to_be_visible()
    page.goto(BASE + "/me")
    page.locator(".row", has_text="LINE 小學堂推播").get_by_role("button", name="重新開啟").click()
    expect(page.locator(".row", has_text="LINE 小學堂推播")).to_contain_text("每月一課")


@flow("下載我的資料")
def f_export(page: Page):
    page.goto(BASE + "/me")
    with page.expect_download() as dl:
        page.get_by_role("link", name="下載我的資料").click()
    path = dl.value.path()
    data = json.load(open(path, encoding="utf-8"))
    assert data["owner"]["uid"] == "dev-owner", data["owner"]
    assert any(p["name"] == PET for p in data["pets"]), "下載的資料裡沒有測試毛孩"
    assert "shareToken" not in json.dumps(data), "不該包含分享連結的密碼"


@flow("毛孩離開了：選離開的日子，照顧提醒取消，接著建立紀念")
def f_passed(page: Page):
    # 另外建一隻（名字也是「測試＋6 位數」，最後會一起刪掉），不影響前面的流程
    name = f"測試{(int(STAMP) + 1) % 1000000:06d}"
    page.goto(BASE + "/pets/new")
    page.get_by_label("名字").fill(name)
    page.get_by_role("button", name="儲存").click()
    page.wait_for_url(re.compile(r"/me\?added="))
    pid = pet_id(page, name)
    page.goto(BASE + "/care")
    page.get_by_label("哪一隻").select_option(label=name)
    page.get_by_role("button", name=re.compile("體內外寄生蟲預防")).click()
    page.get_by_label("上次做的日期").fill("2026-11-20")
    page.get_by_role("button", name="加入", exact=True).click()
    expect(page.locator(".care-item", has_text=name)).to_have_count(1)
    page.goto(BASE + f"/pets/{pid}")
    page.get_by_label("狀態").select_option("已離開")
    page.get_by_label("離開的日子").fill("2026-12-01")
    page.get_by_role("button", name="儲存").click()
    page.wait_for_url(re.compile(rf"/memorial/new\?pet={pid}"))
    page.goto(BASE + "/care")
    expect(page.locator(".care-item", has_text=name)).to_have_count(0)
    page.goto(BASE + f"/pets/{pid}")
    expect(page.get_by_label("離開的日子")).to_have_value("2026-12-01")
    page.goto(BASE + "/memorial")
    expect(page.get_by_role("link", name=f"為{name}建立紀念")).to_be_visible()


@flow("刪除測試毛孩")
def f_cleanup(page: Page):
    """刪掉這次和之前沒跑完留下的測試毛孩（連同牠們的承諾書和提醒）。"""
    page.goto(BASE + "/me")
    names = sorted(set(re.findall(r"測試\d{6}", page.locator(".list").first.inner_text())))
    assert PET in names, f"找不到 {PET}"
    for name in names:
        pid = pet_id(page, name)
        page.goto(BASE + f"/pets/{pid}")
        page.get_by_role("button", name=f"刪除{name}的資料").click()
        page.get_by_role("button", name="確定刪除").click()
        page.wait_for_url(BASE + "/me", timeout=20000)
        expect(page.locator(".item", has_text=name)).to_have_count(0)
    page.goto(BASE + "/promise")
    expect(page.locator(".item", has_text="測試")).to_have_count(0)


@flow("刪除帳號（要打字確認，刪完會登出）")
def f_delete_account(page: Page):
    page.goto(BASE + "/me")
    page.get_by_role("button", name="刪除帳號").click()
    go = page.get_by_role("button", name="永久刪除")
    expect(go).to_be_disabled()
    page.get_by_label("請打「刪除帳號」確認").fill("刪除帳號")
    go.click()
    page.wait_for_url(re.compile(r"/me\?deleted=1$"), timeout=20000)
    expect(page.get_by_text("你的帳號和所有資料都已經刪除")).to_be_visible()
    expect(page.get_by_role("heading", name=re.compile("^登入後就能"))).to_be_visible()
    # 再登入是全新的帳號：沒有毛孩、沒有準備清單
    page.request.post(BASE + "/api/auth/dev")
    page.goto(BASE + "/me")
    expect(page.get_by_role("heading", name="從這裡開始")).to_be_visible()
    expect(page.get_by_text("接回家前、第一週、第一個月要做的事和花費")).to_be_visible()


GUEST_FLOWS = []


def guest(name):
    def deco(fn):
        GUEST_FLOWS.append((name, fn))
        return fn
    return deco


@guest("沒登入也能簽承諾書並列印")
def g_promise(page: Page):
    page.goto(BASE + "/promise")
    page.get_by_label("牠的名字（還沒取名可以空著）").fill("小白")
    page.get_by_role("checkbox", name="我有可以託付的人").uncheck()
    page.get_by_label("簽名（打上你的名字）").fill("路人")
    page.get_by_role("button", name="簽下承諾").click()
    expect(page.get_by_text("我會照顧小白一輩子")).to_be_visible()
    expect(page.get_by_role("button", name="列印或存成 PDF")).to_be_visible()
    expect(page.get_by_text("這份還沒有存起來")).to_be_visible()


@guest("飼養前評估：AI 暫停時也有建議和下一步")
def g_assess(page: Page):
    page.goto(BASE + "/assess")
    answers = ["狗", "8～10 小時", "30 分鐘～1 小時", "很少", "2,000～4,000 元", "沒有", "租屋，還沒問房東", "公寓或大樓",
               None, "沒有", None, "第一次養", "還沒想過", "應該可以", "想了很久"]
    for a in answers:
        if a is None:
            page.locator(".choices .btn.primary").click()  # 複選題：都沒有
        else:
            page.get_by_role("button", name=a, exact=True).click()
    page.get_by_role("button", name="看我的評估報告").click()
    expect(page.get_by_text("依你的答案整理")).to_be_visible(timeout=20000)
    expect(page.get_by_text("給你的建議")).to_be_visible()
    expect(page.get_by_text("請房東在租約或書面上寫明")).to_be_visible()
    shot(page, "assess-rules")
    page.get_by_role("link", name=re.compile("養前準備清單")).click()
    expect(page.get_by_text("已經帶入你在飼養前評估填的條件")).to_be_visible()
    expect(page.get_by_role("button", name="租屋", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(page.locator("label.prep-item", has_text="請房東書面同意")).to_be_visible()


@guest("方案頁：登記等候名單")
def g_waitlist(page: Page):
    page.goto(BASE + "/plans")
    expect(page.get_by_text("每月 49 元")).to_be_visible()
    page.locator(".plan", has_text="3D 紀念").get_by_role("link", name="開放時通知我").click()
    expect(page.get_by_role("button", name="3D 紀念", exact=True)).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="登記", exact=True).click()
    expect(page.get_by_text("請留下 Email、電話或 LINE ID")).to_be_visible()
    page.get_by_label("Email、電話或 LINE ID").fill(f"test{STAMP}@example.com")
    page.get_by_role("button", name="登記", exact=True).click()
    expect(page.get_by_text("登記好了！「3D 紀念」開放時會通知你。")).to_be_visible()
    page.get_by_role("button", name="登記", exact=True).click()
    expect(page.get_by_text("你已經登記過「3D 紀念」")).to_be_visible()


@guest("頁尾找得到隱私權政策和使用條款")
def g_legal(page: Page):
    page.goto(BASE + "/")
    page.get_by_role("link", name="隱私權政策").click()
    expect(page.get_by_role("heading", name="隱私權政策")).to_be_visible()
    expect(page.get_by_text("個人資料保護法第 3 條")).to_be_visible()
    page.get_by_role("link", name="使用條款").last.click()
    expect(page.get_by_role("heading", name="使用條款")).to_be_visible()
    expect(page.locator(".legal").get_by_text("不能取代獸醫師")).to_be_visible()


@guest("沒登入看不到營運數據")
def g_ops(page: Page):
    page.goto(BASE + "/ops")
    expect(page.get_by_role("heading", name="找不到這個頁面")).to_be_visible()
    expect(page.get_by_text("責任飼養漏斗")).to_have_count(0)


@guest("沒登入也能看準備清單")
def g_prepare(page: Page):
    page.goto(BASE + "/prepare")
    expect(page.get_by_text("開始養（用品＋第一次看醫生）")).to_be_visible()
    page.get_by_role("button", name="狗", exact=True).click()
    expect(page.locator("label.prep-item", has_text="項圈或胸背")).to_be_visible()
    expect(page.get_by_text("登入後勾選會自動存起來")).to_be_visible()


def run(page: Page, name: str, fn):
    t0 = time.time()
    try:
        fn(page)
        results.append({"flow": name, "ok": True, "sec": round(time.time() - t0, 1)})
        print(f"通過  {name}（{time.time() - t0:.1f} 秒）")
    except Exception as ex:  # noqa: BLE001
        shot(page, "fail-" + re.sub(r"\W+", "_", name))
        results.append({"flow": name, "ok": False, "error": str(ex)[:400]})
        print(f"失敗  {name}：{str(ex)[:300]}")
        traceback.print_exc(limit=1)


def main() -> int:
    only = os.environ.get("FLOWS_ONLY", "")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, user_agent=LINE_UA)
        page = ctx.new_page()
        page.set_default_timeout(15000)
        page.request.post(BASE + "/api/auth/dev")
        for name, fn in FLOWS:
            if not only or only in name or name == "新增毛孩" or name == "刪除測試毛孩":
                run(page, name, fn)
        ctx.close()
        gctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, user_agent=SAFARI_UA)
        gpage = gctx.new_page()
        gpage.set_default_timeout(15000)
        for name, fn in GUEST_FLOWS:
            if not only or only in name:
                run(gpage, name, fn)
        gctx.close()
        browser.close()
    json.dump(results, open(os.path.join(OUT, "flows.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    bad = [r for r in results if not r["ok"]]
    print(f"\n共 {len(results)} 個流程，通過 {len(results) - len(bad)}，失敗 {len(bad)}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
