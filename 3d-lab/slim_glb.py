"""把 TRELLIS.2 做出來的 GLB 改成手機友善的格式：
- 顏色貼圖從 webp 改成 JPEG（iPhone 的 AR 快速查看讀不了 webp）
- 拿掉沒連在身體上的小碎塊（項圈吊牌、草屑會變成飄在旁邊的小黑點）
- 拿掉金屬/粗糙度貼圖（我們用不打光的方式畫，AR 裡改成不反光的毛）
減面另外用 gltf-transform simplify。

用法：python slim_glb.py in.glb out.glb [貼圖邊長，預設 2048]
"""
import io
import sys

import numpy as np
from PIL import Image

from fix_glb import read_glb, write_glb


def drop_bits(pos, idx):
    """回傳拿掉小碎塊後的三角形。碎塊：跟身體不相連，面數不到 1%，而且整塊小於全長的 8%。"""
    _, weld = np.unique(np.round(pos, 5), axis=0, return_inverse=True)  # 貼圖接縫會把同一點拆成好幾個，先合起來
    faces = idx.reshape(-1, 3)
    tri = weld.reshape(-1)[faces]
    label = np.arange(tri.max() + 1)
    while True:  # 相連的點一直取最小編號，直到不再變
        low = label[tri].min(axis=1)
        new = label.copy()
        for k in range(3):
            np.minimum.at(new, tri[:, k], low)
        new = new[new]
        if (new == label).all():
            break
        label = new
    part = label[tri[:, 0]]
    keep = np.ones(len(tri), bool)
    length = np.ptp(pos, axis=0).max()
    for i, n in zip(*np.unique(part, return_counts=True)):
        if n < len(tri) * 0.01 and np.ptp(pos[faces[part == i].reshape(-1)], axis=0).max() < length * 0.08:
            keep[part == i] = False
    return faces[keep].reshape(-1), int((~keep).sum())


def clean_mesh(j, views):
    p = j["meshes"][0]["primitives"][0]
    ia, pa = j["accessors"][p["indices"]], j["accessors"][p["attributes"]["POSITION"]]
    stride = j["bufferViews"][pa["bufferView"]].get("byteStride", 12)
    if ia["componentType"] != 5125 or ia.get("byteOffset") or pa.get("byteOffset") or stride != 12:
        return 0  # 不是 TRELLIS.2 平常的格式就不動
    pos = np.frombuffer(views[pa["bufferView"]], np.float32, pa["count"] * 3).reshape(-1, 3)
    idx, dropped = drop_bits(pos, np.frombuffer(views[ia["bufferView"]], np.uint32, ia["count"]))
    if dropped:
        views[ia["bufferView"]] = idx.astype(np.uint32).tobytes()
        ia["count"] = len(idx)
    return dropped


def main(src, dst, size=2048):
    j, bin_ = read_glb(src)
    views = [bytes(bin_[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]) for v in j["bufferViews"]]
    dropped = clean_mesh(j, views)
    mat = j["materials"][0]
    pbr = mat["pbrMetallicRoughness"]
    base_tex = j["textures"][pbr["baseColorTexture"]["index"]]
    src_img = base_tex.get("source", base_tex.get("extensions", {}).get("EXT_texture_webp", {}).get("source"))
    img = j["images"][src_img]
    im = Image.open(io.BytesIO(views[img["bufferView"]])).convert("RGB")
    if max(im.size) > size:
        im = im.resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=88)
    views[img["bufferView"]] = buf.getvalue()
    img["mimeType"] = "image/jpeg"

    # 只留顏色貼圖
    pbr.pop("metallicRoughnessTexture", None)
    pbr["metallicFactor"] = 0.0
    pbr["roughnessFactor"] = 0.9
    j["images"] = [img]
    j["textures"] = [{"source": 0, **({"sampler": base_tex["sampler"]} if "sampler" in base_tex else {})}]
    pbr["baseColorTexture"] = {"index": 0}
    for k in ("extensionsUsed", "extensionsRequired"):
        j[k] = [e for e in j.get(k, []) if e != "EXT_texture_webp"]
        if not j[k]:
            j.pop(k)

    # 拿掉沒人用的 bufferView（舊的金屬/粗糙度貼圖），重新編號
    used = {a["bufferView"] for a in j["accessors"] if "bufferView" in a} | {img["bufferView"]}
    keep = [i for i in range(len(views)) if i in used]
    remap = {old: new for new, old in enumerate(keep)}
    j["bufferViews"] = [j["bufferViews"][i] for i in keep]
    views = [views[i] for i in keep]
    for a in j["accessors"]:
        if "bufferView" in a:
            a["bufferView"] = remap[a["bufferView"]]
    img["bufferView"] = remap[img["bufferView"]]
    total = write_glb(dst, j, views)
    print(f"{dst}: {total // 1024} KB, 貼圖 {im.size}, 清掉碎塊 {dropped} 面")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 2048)
