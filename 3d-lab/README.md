# 從此有你：3D 紀念工作站

「幫牠留下 3D」和「紀念與告別」的 3D 重建工作站：向網站領任務，把飼主上傳的照片做成 3D 模型（GLB），再傳回網站。網站程式就在這個專案的上一層資料夾。

做法：
1. 先用微軟放在 Hugging Face 上的 [TRELLIS.2](https://huggingface.co/spaces/microsoft/TRELLIS.2)，只看第一張照片，品質較好。免費帳號一天大約只能做一隻。
2. TRELLIS.2 失敗或額度用完時，改用這台電腦 Docker 裡的 [Microsoft TRELLIS](https://github.com/microsoft/TRELLIS)（舊版，可用多張照片，需要 NVIDIA 顯示卡）。

## 檔案

- `Dockerfile`、`Dockerfile.patch`：建立 TRELLIS 執行環境（CUDA 12.8、PyTorch 2.7，支援 RTX 50 系列）
- `fetch_models.py`：預先下載 TRELLIS 和 DINOv2 模型
- `make3d.py`：把去背照片做成 GLB，支援 8 GB 顯示卡；可加入多個角度（`--more`、`--shape-from-first`）
- `fix_glb.py`：整理 GLB：修掉貼圖上的綠色色塊，並把貼圖存成 JPEG 讓檔案變小
- `cutout.py`：從影片畫面把動物去背成透明 PNG（OpenCV GrabCut）
- `worker.py`：向網站領任務、產生模型、上傳結果（`--prod` 連正式站、`--once` 只做一個、`--old` 只用舊版）
- `slim_glb.py`：整理 TRELLIS.2 的 GLB：貼圖改 JPEG、拿掉金屬粗糙度貼圖
- `start-worker.bat`、`start-worker.ps1`：點兩下就開始接正式站的任務（會自動開 Docker）
- `overnight.ps1`、`regen.ps1`、`compare.ps1`：建置和比較用的腳本
- `preview.html`、`compare.html`：在瀏覽器檢視產出的模型

## 設定

`worker.py` 讀同資料夾的 `worker.env`（不在版本控制裡）：

```
SERVER=https://你的網站網址
WORKER_TOKEN=和網站上設定的 WORKER_TOKEN 相同
HF_TOKEN=Hugging Face 的 Read token（TRELLIS.2 用）
```

連正式站時讀 `worker.prod.env`（SERVER 和 WORKER_TOKEN），HF_TOKEN 一律從 `worker.env` 讀。

注意：TRELLIS.2 線上版的去背用 RMBG-2.0，不能商用；正式商用前要改成自己去背後再送，或改架自己的 GPU。

模型權重、照片、影片和產出的模型都沒有放進這個儲存庫。
