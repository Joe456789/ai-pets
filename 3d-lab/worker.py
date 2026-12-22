"""「從此有你」3D 紀念工作站：向網站領任務，把照片做成 3D 模型，再傳回去。

飼主選了 AI 畫的四視圖（左側、正面、右側、背面，同一個站姿）：先用這台電腦 Docker 裡的舊版 TRELLIS 四張一起做，貼圖 4096。
2026-12-16 實測，四視圖用舊版做，比一張照片用 TRELLIS.2 完整、乾淨很多（舊版怕的是姿勢不同，四視圖姿勢都一樣）。
四視圖做壞了、或沒有四視圖，就用微軟放在 Hugging Face 上的 TRELLIS.2 做單張側面照（需要 Hugging Face PRO）。
TRELLIS.2 失敗時不改用舊版做飼主的照片（姿勢不同會混成一團），而是把任務放回網站排隊：
額度用完就等到 Hugging Face 說的恢復時間，其他錯誤 30 分鐘後再試；網站試超過 5 次會標成失敗。

用法（在 3d-lab 資料夾）：
  python worker.py          一直執行，每 30 秒看有沒有新任務（Ctrl+C 結束）
  python worker.py --once   只處理一個任務就結束（測試用）
  python worker.py --prod   連正式站（讀 worker.prod.env）
  python worker.py --old    改用這台電腦 Docker 裡的舊版 TRELLIS（可用多張照片，品質較差）

設定放在同資料夾的 worker.env（不要放進版本控制）：
  SERVER=https://你的網站網址
  WORKER_TOKEN=和網站 Cloud Run 上設定的 WORKER_TOKEN 相同
  HF_TOKEN=Hugging Face 的 Read token（TRELLIS.2 用；正式站也是讀 worker.env 裡的這一行）

第一次處理沒有去背的照片時，TRELLIS 會自動下載去背模型（rembg 的 u2net，約 170 MB）到 models/u2net。
"""
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
JOBS = HERE / "jobs"
IMAGE = "langlang-trellis"


def read_env(f: Path) -> dict:
    env = {}
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


def hf_token() -> str:
    return os.environ.get("HF_TOKEN") or read_env(HERE / "worker.env").get("HF_TOKEN", "")


def load_env():
    # --prod：連正式站，讀 worker.prod.env；平常（本機測試站）讀 worker.env
    env = read_env(HERE / ("worker.prod.env" if "--prod" in sys.argv else "worker.env"))
    server = (os.environ.get("SERVER") or env.get("SERVER", "")).rstrip("/")
    token = os.environ.get("WORKER_TOKEN") or env.get("WORKER_TOKEN", "")
    if not server or not token:
        sys.exit("請先在 worker.env 設定 SERVER 和 WORKER_TOKEN")
    return server, token


def call(server, token, method, path, data=None, ctype="application/json"):
    req = urllib.request.Request(f"{server}{path}", data=data, method=method, headers={"Authorization": f"Bearer {token}", "Content-Type": ctype})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.status, r.read()


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def ensure_docker():
    if subprocess.run(["docker", "info"], capture_output=True).returncode == 0:
        return
    log("啟動 Docker Desktop…")
    # Docker 被強制關掉時會留下兩個壞掉的連線檔，下次啟動刪不掉就直接當掉（2026-12-16 遇過），先清掉
    run = Path(os.environ.get("LOCALAPPDATA", "")) / "Docker" / "run"
    for name in ("dockerInference", "userAnalyticsOtlpHttp.sock"):
        try:
            (run / name).unlink(missing_ok=True)
        except OSError:
            pass
    subprocess.Popen([r"C:\Program Files\Docker\Docker\Docker Desktop.exe"])
    for _ in range(60):
        time.sleep(5)
        if subprocess.run(["docker", "info"], capture_output=True).returncode == 0:
            return
    raise RuntimeError("Docker 沒有啟動")


def make_model_t2(job_dir: Path, photo: str = "p0.jpg") -> Path:
    """用 Hugging Face 上微軟官方的 TRELLIS.2 Space 做一張照片（預設第一張），再把貼圖改 JPEG、減面，跟阿福的示範模型同一套處理。"""
    from gradio_client import Client, handle_file  # 只有用 TRELLIS.2 時才需要

    token = hf_token()
    if not token:
        raise RuntimeError("worker.env 裡沒有 HF_TOKEN")
    c = Client("microsoft/TRELLIS.2", token=token, verbose=False, httpx_kwargs={"timeout": 120})  # 預設只等幾秒，網路慢時會逾時
    c.predict(api_name="/start_session")
    img = c.predict(handle_file(str(job_dir / photo)), api_name="/preprocess_image")
    # 2026-12-02 起 Space 把「生成」和「匯出 GLB」合成 /generate_glb；參數照官方網頁的預設值，面數 15 萬、貼圖 2048
    r = c.predict(
        image=handle_file(img), seed=0, resolution="1024",
        ss_guidance_strength=7.5, ss_guidance_rescale=0.7, ss_sampling_steps=12, ss_rescale_t=5.0,
        shape_slat_guidance_strength=7.5, shape_slat_guidance_rescale=0.5, shape_slat_sampling_steps=12, shape_slat_rescale_t=3.0,
        tex_slat_guidance_strength=1.0, tex_slat_guidance_rescale=0.0, tex_slat_sampling_steps=12, tex_slat_rescale_t=3.0,
        decimation_target=150000, texture_size=2048, api_name="/generate_glb")
    raw = job_dir / "raw2.glb"
    shutil.copy(r[0] if isinstance(r, (list, tuple)) else r, raw)
    slim = job_dir / "slim.glb"
    env = {**os.environ, "PYTHONUTF8": "1"}
    p = subprocess.run([sys.executable, str(HERE / "slim_glb.py"), str(raw), str(slim)], capture_output=True, encoding="utf-8", errors="replace", env=env)
    if p.returncode != 0 or not slim.exists():
        raise RuntimeError("TRELLIS.2 模型整理失敗")
    if is_flat(slim):
        raise BadPhoto("這張照片沒辦法把牠和背景分開，請換一張背景單純、全身清楚的照片再做一次")
    if is_slab(slim):
        raise BadPhoto("做出來的 3D 是扁的，請蹲低到和牠一樣高、從正旁邊拍一張站著的全身照再做一次")
    final = job_dir / "final.glb"
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if npx:
        # 減到約 3 成的面，手機載入比較快（gltf-transform 會改成交錯排列的頂點，網站讀取時已處理）
        subprocess.run([npx, "-y", "@gltf-transform/cli@4.2.1", "simplify", str(slim), str(final), "--ratio", "0.3", "--error", "0.002"],
                       capture_output=True, encoding="utf-8", errors="replace")
    if not final.exists():
        shutil.copy(slim, final)
    return final


class BadPhoto(Exception):
    """照片本身做不出來，再試幾次都一樣：直接告訴飼主換照片，不要重新排隊。"""


def is_flat(glb: Path) -> bool:
    """去背失敗時，TRELLIS.2 會把整張照片做成一片薄板。看三個方向的長度，最薄的不到最長的 8% 就是壞的（正常的貓狗至少兩成）。"""
    from fix_glb import read_glb

    j, _ = read_glb(str(glb))
    pos = [j["accessors"][p["attributes"]["POSITION"]] for m in j["meshes"] for p in m["primitives"]]
    size = [max(a["max"][k] for a in pos) - min(a["min"][k] for a in pos) for k in range(3)]
    return min(size) < max(size) * 0.08


def is_slab(glb: Path) -> bool:
    """從斜角或高處拍的照片，TRELLIS.2 常做成一塊扁板，或兩片中間空的薄片，轉一下就穿幫。
    扁板的兩側是平的：身體那一段（高度 30%～80%）的表面，有一半以上幾乎正對左右。
    真的身體是圓的，實測正常的貓狗都在 35% 以下；壞的兩個是 55%、94%（2026-12-15，馬爾濟斯的照片）。"""
    import numpy as np
    from fix_glb import read_glb

    j, b = read_glb(str(glb))
    p = j["meshes"][0]["primitives"][0]
    ia, pa = j["accessors"][p["indices"]], j["accessors"][p["attributes"]["POSITION"]]
    view = lambda a: j["bufferViews"][a["bufferView"]]
    if view(pa).get("byteStride", 12) != 12:
        return False  # 不是 TRELLIS.2 平常的格式就不判斷
    pos = np.frombuffer(b, np.float32, pa["count"] * 3, view(pa).get("byteOffset", 0) + pa.get("byteOffset", 0)).reshape(-1, 3)
    dt = {5125: np.uint32, 5123: np.uint16}[ia["componentType"]]
    idx = np.frombuffer(b, dt, ia["count"], view(ia).get("byteOffset", 0) + ia.get("byteOffset", 0)).astype(np.int64).reshape(-1, 3)
    if np.ptp(pos[:, 2]) > np.ptp(pos[:, 0]):
        pos = pos[:, [2, 1, 0]]  # 身體沿 Z 時轉成沿 X，「左右」就是 Z
    a, b2, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    n = np.cross(b2 - a, c - a)
    area = np.linalg.norm(n, axis=1)
    y = ((a + b2 + c)[:, 1] / 3 - pos[:, 1].min()) / np.ptp(pos[:, 1])
    m = (y > 0.3) & (y < 0.8) & (area > 0)
    side = np.abs(n[m, 2]) / area[m] > 0.95
    return float((area[m] * side).sum() / area[m].sum()) > 0.45


class TryLater(Exception):
    """這個任務現在做不了，請網站晚點再派（until 是 datetime）。"""

    def __init__(self, until, reason):
        super().__init__(reason)
        self.until = until


def quota_until(msg: str):
    """額度什麼時候恢復：錯誤訊息通常會寫「Try again in 3:21:05」；沒寫就 6 小時後再試。
    （額度是從第一次使用起算 24 小時後恢復，不是固定時間。）"""
    now = datetime.datetime.now(datetime.timezone.utc)
    m = re.search(r"in (?:(\d+) days?, )?(\d+):(\d\d):(\d\d)", msg)
    if not m:
        return now + datetime.timedelta(hours=6)
    d, h, mi, sec = (int(x or 0) for x in m.groups())
    return now + min(datetime.timedelta(days=d, hours=h, minutes=mi + 2, seconds=sec), datetime.timedelta(hours=25))


def side_photos(n: int, sides: int, views: int) -> list:
    """可以單張交給 TRELLIS.2 的側面照，最適合的在前，最多 3 張。
    有四視圖時：第一張是 AI 畫的左側，接著是排在四視圖後面的飼主側面照。"""
    if views:
        return ["p0.jpg", *[f"p{views + i}.jpg" for i in range(max(0, min(sides - 1, n - views)))]][:3]
    return [f"p{i}.jpg" for i in range(max(1, min(sides, n, 3)))]


def make_model(job_dir: Path, n: int, sides: int = 1, views: int = 0):
    """回傳 (模型檔, 用的模型)。TRELLIS.2 失敗就丟 TryLater，不改用舊版做飼主的照片。
    views：開頭幾張是 AI 畫的四視圖，先用舊版一起做。
    sides：側面照有幾張（網站已經把最適合的排第一）。做出來是扁的就換下一張側面照，最多試 3 張。"""
    if "--old" in sys.argv:
        ensure_docker()
        return make_model_old(job_dir, n), "trellis"
    if views:
        log(f"用 AI 畫的四視圖，在這台電腦用舊版 TRELLIS 一起做（約 6～10 分鐘）…")
        try:
            ensure_docker()
            return make_model_views(job_dir, views), "trellis-mv"
        except Exception as e:  # noqa: BLE001
            log(f"四視圖沒做成（{str(e)[:80]}），改用 TRELLIS.2 做單張側面照")
    photos = side_photos(n, sides, views)
    tries = len(photos)
    error = None  # TRELLIS.2 出錯（不是照片做壞）的最後一次
    for i, photo in enumerate(photos):
        log(f"用 TRELLIS.2（Hugging Face）製作，第 {i + 1} 張側面照（{photo}）…")
        try:
            return make_model_t2(job_dir, photo), "trellis2"
        except BadPhoto as e:
            if i == tries - 1 and not error:
                raise
            log(f"第 {i + 1} 張做不好（{e}），換下一張側面照")
        except Exception as e:  # noqa: BLE001
            if is_quota(e):
                raise_retry(e)
            # 有些照片（例如 AI 畫的淺灰背景圖）TRELLIS.2 每次都會出錯：先換下一張，全部都不行才放回排隊
            error = e
            log(f"第 {i + 1} 張 TRELLIS.2 出錯（{str(e)[:80]}），換下一張側面照")
    raise_retry(error)


def is_quota(e: Exception) -> bool:
    return any(k in str(e).lower() for k in ("quota", "zerogpu", "gpu duration", "exceeded", "rate limit"))


def raise_retry(e: Exception):
    """TRELLIS.2 本身出錯（額度、連線）：放回排隊晚點再做。"""
    msg = str(e)
    if is_quota(e):
        raise TryLater(quota_until(msg), f"TRELLIS.2 的額度用完了：{msg[:120]}") from e
    raise TryLater(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=30), f"TRELLIS.2 這次沒成功：{msg[:120]}") from e


def run_old(job_dir: Path, photos: list, extra: list, texture: int) -> Path:
    """在 Docker 裡用舊版 TRELLIS 做 raw.glb（photos 是 job_dir 裡的檔名，第一張是主要的那張）。"""
    rel = job_dir.relative_to(HERE).as_posix()
    paths = [f"{rel}/{p}" for p in photos]
    raw = f"{rel}/raw.glb"
    args = ["python", "/work/make3d.py", paths[0], raw, "--lowvram", "--seed", "1", "--steps", "25", "--simplify", "0.85", "--texture", str(texture)]
    if len(paths) > 1:
        args += ["--more", *paths[1:], *extra]
    cmd = ["docker", "run", "--rm", "--gpus", "all", "-e", "HF_HUB_OFFLINE=1", "-e", "ATTN_BACKEND=sdpa", "-e", "SPARSE_ATTN_BACKEND=xformers",
           "-v", f"{HERE}:/work", "-v", f"{HERE / 'models'}:/models", IMAGE, *args]
    with open(job_dir / "make3d.log", "w", encoding="utf-8") as lf:
        r = subprocess.run(cmd, stdout=lf, stderr=subprocess.STDOUT)
    if r.returncode != 0 or not (HERE / raw).exists():
        raise RuntimeError("3D 重建失敗，請換一張站著、看得到全身的側面照再試一次")
    return HERE / raw


def make_model_views(job_dir: Path, views: int) -> Path:
    """AI 畫的四視圖姿勢都一樣，四張一起決定形狀和外觀（multidiffusion）。貼圖 4096，毛色和花紋比較清楚。"""
    raw = run_old(job_dir, [f"p{i}.jpg" for i in range(views)], ["--mode", "multidiffusion"], 4096)
    final = job_dir / "final.glb"
    r = subprocess.run([sys.executable, str(HERE / "fix_glb.py"), str(raw), str(final)], capture_output=True,
                       encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"})
    if r.returncode != 0 or not final.exists():
        raise RuntimeError("模型整理失敗")
    if is_flat(final):
        raise RuntimeError("四視圖做出來是扁的")
    return final


def make_model_old(job_dir: Path, n: int) -> Path:
    # 影片測試的結論：形狀只看第一張（側面全身），其他角度只用來補臉和毛色
    run_old(job_dir, [f"p{i}.jpg" for i in range(n)], ["--shape-from-first", "--mode", "multidiffusion"], 2048)
    raw = f"{job_dir.relative_to(HERE).as_posix()}/raw.glb"
    final = job_dir / "final.glb"
    r = subprocess.run([sys.executable, str(HERE / "fix_glb.py"), str(HERE / raw), str(final)], capture_output=True,
                       encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"})
    if r.returncode != 0 or not final.exists():
        raise RuntimeError("模型整理失敗")
    return final


def run_one(server, token) -> bool:
    status, body = call(server, token, "POST", "/api/worker/next", b"{}")
    if status == 204:
        return False
    job = json.loads(body)
    jid, n = job["id"], int(job["photos"])
    log(f"新任務 {jid}：{n} 張照片")
    job_dir = JOBS / jid
    shutil.rmtree(job_dir, ignore_errors=True)
    job_dir.mkdir(parents=True)
    try:
        for i in range(n):
            _, img = call(server, token, "GET", f"/api/worker/photo?id={jid}&i={i}")
            (job_dir / f"p{i}.jpg").write_bytes(img)
        t0 = time.time()
        final, engine = make_model(job_dir, n, int(job.get("sides", 1)), int(job.get("views", 0)))
        call(server, token, "POST", f"/api/worker/done?id={jid}&engine={engine}", final.read_bytes(), "model/gltf-binary")
        name = {"trellis2": "TRELLIS.2", "trellis-mv": "舊版 TRELLIS＋四視圖"}.get(engine, "舊版 TRELLIS")
        log(f"完成 {jid}（{name}），花了 {time.time() - t0:.0f} 秒，已上傳並通知飼主")
        shutil.rmtree(job_dir, ignore_errors=True)  # 照片是私人資料，做完就刪
    except TryLater as e:
        shutil.rmtree(job_dir, ignore_errors=True)  # 照片是私人資料，之後會重新下載
        when = e.until.astimezone(datetime.timezone(datetime.timedelta(hours=8))).strftime("%m/%d %H:%M")
        log(f"{e}；放回排隊，{when}（台灣時間）之後再做")
        try:
            call(server, token, "POST", f"/api/worker/retry?id={jid}", json.dumps({"until": e.until.isoformat()}).encode())
        except urllib.error.URLError:
            pass  # 回報不到網站也沒關係：一小時沒消息，網站會自己把它放回排隊
    except Exception as e:  # noqa: BLE001
        if isinstance(e, urllib.error.HTTPError) and e.code == 404:
            # 下載照片或上傳模型時網站說找不到：飼主在製作途中按了取消
            shutil.rmtree(job_dir, ignore_errors=True)
            log(f"飼主已經取消 {jid}，丟掉這份")
            return True
        msg = str(e) if any("\u4e00" <= ch <= "\u9fff" for ch in str(e)) else "製作時發生錯誤，請稍後再試"
        log(f"失敗 {jid}：{e}（記錄留在 {job_dir / 'make3d.log'}）")
        for p in job_dir.glob("p*.jpg"):
            p.unlink(missing_ok=True)  # 照片是私人資料，失敗也不留
        try:
            call(server, token, "POST", f"/api/worker/fail?id={jid}", json.dumps({"error": msg}).encode())
        except urllib.error.URLError:
            pass
    return True


def main():
    server, token = load_env()
    once = "--once" in sys.argv
    log(f"工作站啟動，連到 {server}")
    while True:
        try:
            got = run_one(server, token)
        except urllib.error.HTTPError as e:
            log(f"網站回應 {e.code}，{'請確認 WORKER_TOKEN' if e.code == 401 else '稍後再試'}")
            got = False
        except urllib.error.URLError as e:
            log(f"連不到網站：{e.reason}")
            got = False
        if once:
            break
        if not got:
            time.sleep(30)


if __name__ == "__main__":
    main()
