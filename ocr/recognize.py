#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TimeMate · 课表截图识别

思路（为什么能做到"准确"）：
  1. 表格的"骨架"用几何算，不靠 OCR —— 星期由列的位置决定，节次由行的位置决定，
     这两件最容易出错的事情根本不经过 OCR。
  2. OCR 只负责单元格里的文字，而且是把整页文本框按"列 + 竖直间隔"归到各自的格子里，
     不会把隔壁格子的字串进来。
  3. 识别出来的文字再做一层教务领域修正（全角转半角、教—303→教一303 之类）。
  4. 最后交给 TimeMate 自己的课表解析器（已用手写用例测过）去拆字段，
     所以这里不重复实现"课程名/老师/地点/周次"的拆分逻辑。

OCR 引擎：
  rapidocr（默认，PP-OCR，准确率高，需要 ocr/vendor 里的依赖）
  winocr  （可选，调用 Windows 自带中文 OCR，零安装但准确率低一些）
  auto    （有 rapidocr 就用 rapidocr，否则退回 winocr）

用法：
  python recognize.py 截图.png                 # 生成 识别结果.html / .txt / 识别结果_标注.png
  python recognize.py 截图.png --engine winocr
  python recognize.py 截图.png --debug         # 打印每个格子的识别原文
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time

from PIL import Image, ImageDraw, ImageFont

def _setup_stdout():
    """让输出编码跟"用户实际看到的那个控制台"保持一致。

    中文 Windows 的控制台代码页是 936(GBK)，而 .bat 里的中文也是 GBK——两边必须
    一致，否则会出现"一半正常一半乱码"。注意这里用 GetConsoleOutputCP() 而不是
    isatty()：输出被重定向到文件时 isatty() 为假，但控制台代码页依然是 936。
    测试时可以用 PYTHONIOENCODING 强制指定，跳过这套推断。
    """
    enc = None
    if not os.environ.get("PYTHONIOENCODING") and os.name == "nt":
        try:
            import ctypes
            cp = ctypes.windll.kernel32.GetConsoleOutputCP()
            if cp and cp not in (0, 65001):
                enc = "cp%d" % cp
        except Exception:
            enc = None
    if enc is None:
        enc = "utf-8"
    try:
        sys.stdout.reconfigure(encoding=enc, errors="replace")
        sys.stderr.reconfigure(encoding=enc, errors="replace")
    except Exception:
        pass


_setup_stdout()

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(HERE, "vendor")
WINOCR_PS1 = os.path.join(HERE, "winocr.ps1")

DAY_CHARS = "一二三四五六日天"
DAY_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7}
DAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

RE_DAY = re.compile(r"(?:周|星期|礼拜)\s*([%s])" % DAY_CHARS)
RE_BAND = re.compile(r"第?\s*(\d{1,2})\s*[-~—–－.．·]\s*(\d{1,2})\s*节")
RE_BAND1 = re.compile(r"第?\s*(\d{1,2})\s*节")
# 强智等系统：「[01-02]节」
RE_BAND_BRACKET = re.compile(r"\[\s*(\d{1,2})\s*[-~—–－]\s*(\d{1,2})\s*\]\s*节?")
# 中文数字：「第一二节」「第三四节」「第十一十二节」（OCR 常把它拆成「第三四」+「节」）
RE_BAND_CN = re.compile(r"第?\s*([一二三四五六七八九十]{2,6})\s*节")
RE_NUM = re.compile(r"^\s*(\d{1,2})\s*$")
RE_TIME = re.compile(r"(\d{1,2})\s*[:：]\s*(\d{2})")

_CN_DIGITS = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
              "六": 6, "七": 7, "八": 8, "九": 9}


def cn_numbers(s):
    """「一二」→[1,2]，「十一十二」→[11,12]，「十二」→[12]

    「九十」有歧义：可以读成 90，也可以是「第9、10节」。
    课表节次不可能有 90 节，所以 >15 的整十数按"两个节次"处理。
    """
    out, i = [], 0
    while i < len(s):
        ch = s[i]
        nx = s[i + 1] if i + 1 < len(s) else ""
        if ch == "十":
            if nx in _CN_DIGITS:
                out.append(10 + _CN_DIGITS[nx]); i += 2
            else:
                out.append(10); i += 1
            continue
        if nx == "十":
            n = _CN_DIGITS.get(ch, 0) * 10
            nx2 = s[i + 2] if i + 2 < len(s) else ""
            if nx2 in _CN_DIGITS:
                n += _CN_DIGITS[nx2]; i += 3
            else:
                i += 2
            out.append(n)
            continue
        if ch in _CN_DIGITS:
            out.append(_CN_DIGITS[ch]); i += 1
            continue
        break
    if len(out) == 1 and out[0] > 15 and out[0] % 10 == 0:
        tens = out[0] // 10
        if 1 <= tens <= 9:
            return [tens, 10]
    return out


def parse_band_label(s):
    """一段文字 → (起始节次, 跨几节, 命中的原文)，认不出返回 None"""
    m = RE_BAND_BRACKET.search(s)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        return (min(a, b), abs(b - a) + 1, m.group(0))
    m = RE_BAND.search(s)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        return (min(a, b), abs(b - a) + 1, m.group(0))
    m = RE_BAND_CN.search(s)
    if m:
        nums = cn_numbers(m.group(1))
        if len(nums) >= 2:
            return (min(nums[0], nums[1]), abs(nums[1] - nums[0]) + 1, m.group(0))
        if len(nums) == 1:
            return (nums[0], 1, m.group(0))
    m = RE_BAND1.search(s)
    if m:
        return (int(m.group(1)), 1, m.group(0))
    m = RE_NUM.match(s)
    if m:
        return (int(m.group(1)), 1, m.group(0))
    return None

# ---------------------------------------------------------------- 文本修正
# 只放"这个领域里几乎一定是错的"替换，不做通用纠错，避免把对的改错。
FIXUPS = [
    (re.compile(r"计[簋算箅機机]机"), "计算机"),
    # "教一303" 里的“一”经常被识别成各种横线
    (re.compile(r"教\s*[-—–－~〜·.．]\s*(?=\d)"), "教一"),
    (re.compile(r"教\s*[-—–－~〜·.．]\s*(?=[一二三四五六七八九十])"), "教"),
    (re.compile(r"机\s*房"), "机房"),
    (re.compile(r"体\s*育\s*馆"), "体育馆"),
    (re.compile(r"外\s*语\s*楼"), "外语楼"),
    # 房间号里的字母数字混淆
    (re.compile(r"(?<=\d)[Oo](?=\d)"), "0"),
    (re.compile(r"(?<=\d)[lI](?=\d)"), "1"),
    (re.compile(r"(?<=\d)[Ss](?=\d)"), "5"),
    (re.compile(r"(?<=\d)[Bb](?=\d)"), "8"),
]


def normalize_text(s):
    if not s:
        return ""
    s = s.replace("　", " ").replace("\u00a0", " ")
    # 全角转半角（数字、冒号、括号、减号）
    s = s.translate(str.maketrans("０１２３４５６７８９：（）－，．", "0123456789:()-.,"))
    # 数字之间的各种"点/破折号"其实是连字符：1.16周 / 1·16周 / 1—16周 → 1-16周
    s = re.sub(r"(?<=\d)\s*[.．·•—–－~〜]\s*(?=\d)", "-", s)
    # 数字之间的全角顿号/斜杠保持原样
    for pat, rep in FIXUPS:
        s = pat.sub(rep, s)
    # 「高等数学Ⅰ」的罗马数字常被认成竖线：中文结尾的 "|" 当成 1
    s = re.sub(r"([\u4e00-\u9fa5])\|\s*$", r"\g<1>1", s, flags=re.M)
    # 去掉行首行尾
    s = "\n".join(x.strip() for x in s.split("\n"))
    s = re.sub(r"[ \t]{2,}", " ", s).strip()
    return s


# ---------------------------------------------------------------- OCR 引擎
_RAPID = None


def rapid_engine():
    global _RAPID
    if _RAPID is None:
        if VENDOR not in sys.path:
            sys.path.insert(0, VENDOR)
        from rapidocr_onnxruntime import RapidOCR
        _RAPID = RapidOCR()
    return _RAPID


def _boxes_from_result(res, scale=1.0):
    out = []
    for item in (res or []):
        box, text, score = item[0], item[1], float(item[2])
        xs = [float(p[0]) / scale for p in box]
        ys = [float(p[1]) / scale for p in box]
        out.append({
            "text": text, "x": min(xs), "y": min(ys),
            "w": max(xs) - min(xs), "h": max(ys) - min(ys), "score": score,
        })
    return out


def boxes_from_rapidocr(path, scale=1.0):
    src = path
    tmp = None
    if scale > 1.001:
        # 手机截图的字号往往只有 10~13px，检测框会切字、识别会漏字。
        # 先放大再识别，坐标再除回来——这是小字号场景最有效的一招。
        im = Image.open(path).convert("RGB")
        big = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
        tmp = os.path.join(os.environ.get("TEMP", HERE), "tm_ocr_scaled.png")
        big.save(tmp)
        src = tmp
    try:
        res, _elapse = rapid_engine()(src)
    finally:
        if tmp and os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
    return _boxes_from_result(res, scale)


def recheck_suspect_cells(src, cells, engine_name, min_scale_note=""):
    """对"看起来不对"的格子换个尺度重认一次。

    OCR 会有尺度相关的偶发错误：同一张图，放大 2 倍把「大学英语（四）」认成
    「大学英语(」，1 倍和 3 倍却是对的。这类错误的特征是**括号不成对**，
    正好可以用来当触发条件——只对可疑格子重认，正常情况不多花时间。
    """
    if engine_name != "rapidocr":
        return 0
    import numpy as np
    fixed = 0
    for c in cells:
        if c["text"].count("(") == c["text"].count(")"):
            continue
        xs0 = min(b["x"] for b in c["boxes"])
        ys0 = min(b["y"] for b in c["boxes"])
        xs1 = max(b["x"] + b["w"] for b in c["boxes"])
        ys1 = max(b["y"] + b["h"] for b in c["boxes"])
        pad = 6
        box = (max(0, int(xs0) - pad), max(0, int(ys0) - pad),
               int(xs1) + pad, int(ys1) + pad)
        if box[2] - box[0] < 8 or box[3] - box[1] < 8:
            continue
        im = Image.open(src).convert("RGB").crop(box)
        im = im.resize((im.width * 2, im.height * 2), Image.LANCZOS)
        try:
            got = _boxes_from_result(rapid_engine()(np.asarray(im))[0], 2.0)
        except Exception:
            continue
        if not got:
            continue
        got.sort(key=lambda b: (round(b["y"]), b["x"]))
        txt = "\n".join(normalize_text(b["text"]) for b in got)
        txt = "\n".join(x for x in txt.split("\n") if x)
        if txt and txt.count("(") == txt.count(")") and len(txt) >= len(c["text"]) - 2:
            c["text"] = txt
            c["score"] = min(b["score"] for b in got)
            fixed += 1
    return fixed


def auto_scale(path, forced):
    """手机截图（较窄）自动放大 2 倍；电脑截图原尺寸就够。"""
    if forced and forced != "auto":
        return float(forced)
    with Image.open(path) as im:
        small = min(im.width, im.height)
    if small >= 1000:
        return 1.0
    if small >= 700:
        return 2.0
    return 2.5


def boxes_from_winocr(path):
    tmp = os.path.join(os.environ.get("TEMP", HERE), "tm_winocr.json")
    if os.path.exists(tmp):
        os.remove(tmp)
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", WINOCR_PS1,
         "-Image", os.path.abspath(path), "-OutJson", tmp, "-Scale", "3"],
        capture_output=True)
    if not os.path.exists(tmp):
        raise RuntimeError("Windows OCR 调用失败")
    data = json.load(open(tmp, encoding="utf-8"))
    return [{"text": l["text"], "x": l["x"], "y": l["y"], "w": l["w"], "h": l["h"],
             "score": 1.0} for l in data["lines"]]


def get_boxes(path, engine, scale="auto"):
    if engine in ("auto", "rapidocr"):
        try:
            s = auto_scale(path, scale)
            return boxes_from_rapidocr(path, s), "rapidocr"
        except Exception as e:
            if engine == "rapidocr":
                raise
            print("  [i] rapidocr 不可用（%s），退回 Windows OCR" % type(e).__name__)
    return boxes_from_winocr(path), "winocr"


# ---------------------------------------------------------------- 结构还原
def center_x(b):
    return b["x"] + b["w"] / 2.0


def center_y(b):
    return b["y"] + b["h"] / 2.0


def find_day_headers(boxes):
    """找出星期表头，返回 {day: box}。横排/竖排都能拿到，靠坐标判断朝向。"""
    found = {}
    for b in boxes:
        m = RE_DAY.search(b["text"])
        if not m:
            continue
        if len(b["text"].strip()) > 6:      # 排除正文里出现的"周一"
            continue
        d = DAY_NUM.get(m.group(1))
        if d and d not in found:
            found[d] = b
    return found


def find_band_labels(boxes, col_left, header_bottom):
    """左侧节次/时间标签 → 按 y 聚成"行"。返回 [{y0,y1,start,span,text}]

    col_left 是"节次列"和"第一列星期"的分界，由列几何算出（不是表头文字的左边缘，
    因为表头文字是居中的，正文可能比它更靠左）。

    ⚠ 不能只用「x < col_left」来筛：教务系统截图左边还有一整条侧边栏
    （我的课表 / 培养方案 / 学业进度 …），它也在列左边，于是被当成节次标签，
    行就切错了 —— 实测会把好几门课并进同一格，还把"人才培养方案"当成了第一行的标签。
    节次标签一定**紧贴**节次列，所以再收一道：右边缘要落在 col_left 附近。
    """
    BAND_MAX_LEFT = 130          # 节次列大致宽度；再往左的属于侧边栏
    cand = [b for b in boxes
            if center_x(b) < col_left
            and center_y(b) > header_bottom
            and (b["x"] + b["w"]) >= (col_left - BAND_MAX_LEFT)]
    if not cand:
        return []

    heights = sorted(b["h"] for b in cand)
    med_h = heights[len(heights) // 2]

    def is_primary(b):
        t = normalize_text(b["text"])
        return bool(RE_BAND.search(t) or RE_BAND1.search(t) or RE_NUM.match(t))

    # 优先用"第N节 / N"这类标签切行——每行只有一个，不会把同一行的时间标签切开。
    # 没有这类标签时才退回用时间标签，这时阈值要放宽（同一行有上下两个时间）。
    primaries = [b for b in cand if is_primary(b)]
    if primaries:
        use, thresh = primaries, med_h * 1.6
    else:
        use, thresh = cand, med_h * 3.0

    use = sorted(use, key=center_y)
    groups, cur = [], [use[0]]
    for b in use[1:]:
        if center_y(b) - center_y(cur[-1]) <= thresh:
            cur.append(b)
        else:
            groups.append(cur)
            cur = [b]
    groups.append(cur)

    # 把次要标签（时间等）并到最近的一行
    if primaries and len(cand) > len(primaries):
        for b in cand:
            if b in primaries:
                continue
            cy = center_y(b)
            best, bestd = 0, 1e9
            for i, g in enumerate(groups):
                gc = sum(center_y(x) for x in g) / len(g)
                if abs(cy - gc) < bestd:
                    best, bestd = i, abs(cy - gc)
            if bestd <= (groups[best][0]["h"] + med_h) * 3:
                groups[best].append(b)

    bands = []
    for g in groups:
        y0 = min(b["y"] for b in g)
        y1 = max(b["y"] + b["h"] for b in g)
        start, span, label = None, 1, ""
        texts = [b["text"] for b in g]
        for t in texts:
            m = RE_BAND.search(t)
            if m:
                a, bb = int(m.group(1)), int(m.group(2))
                start, span, label = min(a, bb), abs(bb - a) + 1, t
                break
        if start is None:
            for t in texts:
                m = RE_BAND1.search(t)
                if m:
                    start, span, label = int(m.group(1)), 1, t
                    break
        if start is None:
            for t in texts:
                m = RE_NUM.match(t)
                if m:
                    start, span, label = int(m.group(1)), 1, t
                    break
        if start is None:
            for t in texts:
                m = RE_TIME.search(t)
                if m:
                    start, span, label = None, 1, t      # 只有时间，节次靠顺序推断
                    break
        bands.append({"y0": y0, "y1": y1, "start": start, "span": span, "label": label,
                      "texts": texts})

    # 用相邻行的中点作为行边界
    for i, bd in enumerate(bands):
        cy = (bd["y0"] + bd["y1"]) / 2.0
        if i == 0:
            nxt = (bands[1]["y0"] + bands[1]["y1"]) / 2.0 if len(bands) > 1 else cy + (bd["y1"] - bd["y0"])
            bd["top"] = cy - (nxt - cy)
        else:
            prev = (bands[i - 1]["y0"] + bands[i - 1]["y1"]) / 2.0
            bd["top"] = (prev + cy) / 2.0
        if i == len(bands) - 1:
            bd["bottom"] = bd["y1"] + (bd["y1"] - bd["y0"])
        else:
            nxt = (bands[i + 1]["y0"] + bands[i + 1]["y1"]) / 2.0
            bd["bottom"] = (cy + nxt) / 2.0
    # 首行的上边界不能跑到表头上面去（否则标注图画不出、也不好解释）
    if bands:
        bands[0]["top"] = max(bands[0]["top"], 0)
    # 节次缺失时按顺序补
    seq = 1
    for bd in bands:
        if bd["start"] is None:
            bd["start"] = seq
            bd["inferred"] = True
        seq = bd["start"] + max(1, bd["span"])
    return bands


def cluster_column(items, gap, order="y"):
    """把一列里的文本框按竖直间隔切成"课程块"。

    切块永远沿 y 轴（行方向）——课与课之间的空白就在这里。
    order 只决定**同一块内部**文字怎么读：
      "y"：横排课表，格子里的文字上下排；
      "x"：竖排课表（已转置），格子里的文字在转置空间里左右排。
    """
    items = sorted(items, key=lambda b: (round(b["y"]), b["x"]))
    clusters, cur = [], [items[0]]
    for b in items[1:]:
        prev_bottom = max(x["y"] + x["h"] for x in cur)
        if b["y"] - prev_bottom > gap:
            clusters.append(cur)
            cur = [b]
        else:
            cur.append(b)
    clusters.append(cur)
    if order == "x":
        for cl in clusters:
            cl.sort(key=lambda b: (round(b["x"]), b["y"]))
    return clusters


def _peaks(frac, thresh, merge=6):
    """把"比例超阈值"的连续位置合成一条线。

    merge 给得比较宽（6px）：同一条边框常常被检出两条——
    真表格线，紧挨着还可能有课程色块自己的描边。它们其实是同一条边界，
    不合并的话会切出一堆 3px 宽的假"列"，把内容分到错误的列里去。
    """
    idx = [i for i, v in enumerate(frac) if v > thresh]
    groups = []
    for i in idx:
        if groups and i - groups[-1][-1] <= merge:
            groups[-1].append(i)
        else:
            groups.append([i])
    return [int(round(sum(g) / len(g))) for g in groups]


def _max_run(flags, tol=0):
    """最长"连续"段的长度，允许中间有最多 tol 个 False。

    必须容忍小断裂：横线在穿过每一条竖线的地方会断 6~10px，
    不容忍的话一条完整的表格线会被算成只有 200px 长，和课程块的边框分不开。
    """
    best = cur = gap = 0
    for v in flags:
        if v:
            cur += gap + 1
            gap = 0
            if cur > best:
                best = cur
        else:
            gap += 1
            if gap > tol:
                cur = 0
                gap = 0
    return best


def detect_grid_lines(img, table_w=None, table_h=None):
    """检测表格线。

    判据（缺一不可）：
      1. 比上下（左右）各 5px 都暗的"凹槽"——不依赖线的绝对颜色，
         彩色填充的格子不会被误判；
      2. 连续长度要接近整张表。
         同一行课程的标题会在同一个 y 上排成一行，按占比看能有 68% 像线；
         课程色块的上下边框也是一条 200px 的深色线。
         但真正的表格线是**跨过整张表**的（只在穿过竖线处断几像素），
         所以"带容差的最长连续段 > 半个表宽"能把它俩分开。
    """
    import numpy as np
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    lum = a.mean(2)
    H, W = lum.shape
    table_w = table_w or W
    table_h = table_h or H
    up = np.roll(lum, 5, axis=0)
    dn = np.roll(lum, -5, axis=0)
    lf = np.roll(lum, 5, axis=1)
    rt = np.roll(lum, -5, axis=1)
    # 表格线要么比两侧暗（浅色主题），要么比两侧亮（深色主题），两种都算。
    # 只看"暗"的话，深色主题的课表会一条线都找不到。
    hgroove = ((lum < up - 4) & (lum < dn - 4)) | ((lum > up + 4) & (lum > dn + 4))
    vgroove = ((lum < lf - 4) & (lum < rt - 4)) | ((lum > lf + 4) & (lum > rt + 4))
    hfrac = hgroove.mean(1)
    vfrac = vgroove.mean(0)

    # 竖线先算出来，用它确定"表格到底占多宽"——整屏截图里表格可能只占中间一段，
    # 用整张图的宽度当分母，横线覆盖率永远到不了阈值（真机上就是这么漏掉所有横线的）。
    col_lines = [j for j in range(W)
                 if vfrac[j] > 0.45 and _max_run(vgroove[:, j], 45) >= 0.35 * table_h]
    x0, x1 = (min(col_lines), max(col_lines)) if len(col_lines) >= 2 else (0, W - 1)
    span_w = max(40, x1 - x0)
    hfrac_in = hgroove[:, x0:x1 + 1].mean(1)

    row_lines = [i for i in range(H)
                 if hfrac_in[i] > 0.85
                 and _max_run(hgroove[i, x0:x1 + 1], 12) >= 0.5 * span_w]

    return {
        "rows": _peaks([1.0 if i in set(row_lines) else 0.0 for i in range(H)], 0.5),
        "cols": _peaks([1.0 if j in set(col_lines) else 0.0 for j in range(W)], 0.5),
        "hgroove": hgroove,
        "vgroove": vgroove,
        "hfrac": hfrac,
        "vfrac": vfrac,
    }


def line_present(groove, y, x0, x1, min_ratio=0.7, tol=3):
    """在 [x0,x1) 这段里，y 附近存不存在一条真正的线（连续段够长）。

    tol 要小：这段区间里可能有文字（比如节次格里的"第1-2节"），
    笔画之间的空隙只有 2~4px，容差给大了文字就会被当成线。
    """
    need = max(8, (x1 - x0) * min_ratio)
    lo = max(0, int(y) - 2)
    hi = min(groove.shape[0], int(y) + 3)
    for yy in range(lo, hi):
        if _max_run(groove[yy, int(x0) + 1:int(x1)], tol) >= need:
            return True
    return False


def transpose_grid(grid):
    return {
        "rows": grid["cols"],
        "cols": grid["rows"],
        "hgroove": grid["hgroove"].T,
        "hfrac": grid["vfrac"],
        "vfrac": grid["hfrac"],
    }


def transpose_boxes(boxes):
    return [{"text": b["text"], "x": b["y"], "y": b["x"],
             "w": b["h"], "h": b["w"], "score": b["score"]} for b in boxes]


def build_structure(boxes, image_w, image_h, grid=None):
    days = find_day_headers(boxes)
    if len(days) < 2:
        raise RuntimeError("没找到星期表头（需要至少 2 个「周X / 星期X」），"
                           "请确认截图里包含课表表头")

    day_boxes = [days[d] for d in sorted(days)]
    xs = [center_x(b) for b in day_boxes]
    ys = [center_y(b) for b in day_boxes]
    vertical = (max(xs) - min(xs)) < (max(ys) - min(ys)) * 0.4 and (max(ys) - min(ys)) > 40

    # 竖排课表：把"框点云"整体转置，后面的横向逻辑就全部适用了
    if vertical:
        boxes = transpose_boxes(boxes)
        image_w, image_h = image_h, image_w
        if grid:
            grid = transpose_grid(grid)
        days = find_day_headers(boxes)
        day_boxes = [days[d] for d in sorted(days)]
        # 转置后星期应该变成横排；万一还是竖的说明判断错了，退回不转置
        xs2 = [center_x(b) for b in day_boxes]
        ys2 = [center_y(b) for b in day_boxes]
        if (max(xs2) - min(xs2)) < (max(ys2) - min(ys2)) * 0.4:
            boxes = transpose_boxes(boxes)
            image_w, image_h = image_h, image_w
            grid = transpose_grid(grid) if grid else None
            vertical = False
            days = find_day_headers(boxes)
            day_boxes = [days[d] for d in sorted(days)]

    header_top = min(b["y"] for b in day_boxes)
    header_bottom = max(b["y"] + b["h"] for b in day_boxes)
    first_day_left = min(b["x"] for b in day_boxes)

    day_sorted = sorted(days.items(), key=lambda kv: center_x(kv[1]))
    centers = [center_x(b) for _d, b in day_sorted]
    edges = [(centers[i] + centers[i + 1]) / 2.0 for i in range(len(centers) - 1)]

    # ---------- 有表格线：行列都用线来定，最准 ----------
    col_segments = None      # [(x0,x1)] 每个星期列的实际范围
    band_rects = None        # [(top,bottom)] 每一行的实际范围
    label_col_left = None
    if grid and len(grid["rows"]) >= 2 and len(grid["cols"]) >= 2:
        # 表头下边界：星期文字中线以下的第一条横线。
        # （不能用"文字框底部以下"——OCR 的文字框比字形高，会把真正的那条线跳过去）
        day_center = sorted(center_y(b) for b in day_boxes)[len(day_boxes) // 2]

        col_lines = grid["cols"]
        segs = [(col_lines[i], col_lines[i + 1]) for i in range(len(col_lines) - 1)]
        picked = []
        for d, b in day_sorted:
            cx = center_x(b)
            best, bestd = None, 1e9
            for k, (x0, x1) in enumerate(segs):
                if x0 - 2 <= cx <= x1 + 2:
                    best, bestd = k, 0
                    break
                mid = (x0 + x1) / 2
                if abs(cx - mid) < bestd:
                    best, bestd = k, abs(cx - mid)
            picked.append(best)
        if all(p is not None for p in picked):
            col_segments = [segs[p] for p in picked]
            label_col_left = min(s[0] for s in col_segments)
            # 参考列：左侧"节次"列。合并单元格只影响星期列，
            # 节次列的每一行边界都还在，所以拿它当行网格的基准最稳。
            first_day_seg = min(picked)
            if first_day_seg > 0:
                ref_seg = segs[first_day_seg - 1]
            else:
                ref_seg = None
        else:
            col_segments = None

        if col_segments:
            def is_boundary(y):
                # 参考列里可能就有"第1-2节"这样的文字，所以判定要严：
                # 覆盖率 85% 以上、笔画间隙容差只有 3px。
                if ref_seg:
                    return line_present(grid["hgroove"], y, ref_seg[0], ref_seg[1], 0.85, 3)
                # 没有节次列时：只要任意一个星期列里有这条线就算一行边界
                return any(line_present(grid["hgroove"], y, x0, x1, 0.8, 3)
                           for x0, x1 in col_segments)

            groups = []
            for y in range(int(day_center) + 3, image_h):
                if is_boundary(y):
                    if groups and y - groups[-1][-1] <= 4:
                        groups[-1].append(y)
                    else:
                        groups.append([y])
            boundaries = [int(round(sum(g) / len(g))) for g in groups]
            if os.environ.get("TM_DEBUG_GRID"):
                print("    [debug] vertical=%s image=%dx%d day_center=%.0f ref_seg=%s" % (
                    vertical, image_w, image_h, day_center, ref_seg))
                print("    [debug] grid.rows=%s grid.cols=%s" % (grid["rows"][:12], grid["cols"][:12]))
                print("    [debug] col_segments=%s" % [(round(a), round(b)) for a, b in col_segments])
                print("    [debug] boundaries=%s" % boundaries)
            if len(boundaries) >= 2:
                header_bottom = boundaries[0]
                row_lines = boundaries
                band_rects = [(row_lines[i], row_lines[i + 1])
                              for i in range(len(row_lines) - 1)]

        col_lines = grid["cols"]
        if len(col_lines) >= 2:
            segs = [(col_lines[i], col_lines[i + 1]) for i in range(len(col_lines) - 1)]
            # 每个星期表头落在哪一段里
            picked = []
            for d, b in day_sorted:
                cx = center_x(b)
                best, bestd = None, 1e9
                for k, (x0, x1) in enumerate(segs):
                    if x0 - 2 <= cx <= x1 + 2:
                        best, bestd = k, 0
                        break
                    mid = (x0 + x1) / 2
                    if abs(cx - mid) < bestd:
                        best, bestd = k, abs(cx - mid)
                picked.append(best)
            if all(p is not None for p in picked):
                col_segments = [segs[p] for p in picked]
                label_col_left = min(s[0] for s in col_segments)

    # ---------- 没有表格线：用节次标签 + 列宽外推（原来的办法） ----------
    if col_segments is None:
        if len(centers) > 1:
            col_left = 2 * centers[0] - edges[0]
        else:
            col_left = centers[0] - 80
        label_col_left = col_left
        col_segments = []
        for i in range(len(centers)):
            x0 = col_left if i == 0 else edges[i - 1]
            x1 = edges[i] if i < len(edges) else image_w
            col_segments.append((x0, x1))

    # ---------- 正文框（表头下方、节次列右边） ----------
    content = []
    for b in boxes:
        if center_y(b) <= header_bottom:
            continue
        if center_x(b) < label_col_left:
            continue
        if b["h"] < 6 or b["w"] < 4:
            continue
        content.append(b)

    if not content:
        raise RuntimeError("表头下面没有识别到任何课程文字")

    bands = []
    if band_rects:
        for i, (top, bottom) in enumerate(band_rects):
            bands.append({"top": top, "bottom": bottom, "y0": top, "y1": bottom,
                          "start": None, "span": 1, "label": "", "texts": []})
        # 把左侧节次/时间标签塞进对应的行。
        # 必须"整段落在这一行里"才算——否则像标题这种横跨好几行的文字
        # 会被塞进某一行，被当成节次（"2026-2027" 曾一度被读成第20-26节）。
        for b in boxes:
            if center_x(b) >= label_col_left:
                continue
            top_b = b["y"]
            bot_b = b["y"] + b["h"]
            for bd in bands:
                if bd["top"] - 4 <= top_b and bot_b <= bd["bottom"] + 4:
                    bd["texts"].append(b["text"])
                    break
    else:
        bands = find_band_labels(boxes, label_col_left, header_bottom)
        if bands:
            bands[0]["top"] = max(bands[0]["top"], header_bottom)

    for i, bd in enumerate(bands):
        # 同一行的标签可能被 OCR 拆成好几段（「第三四」+「节」），所以拼起来也试一次
        cands = list(bd["texts"])
        if len(cands) > 1:
            cands.append("".join(cands))
        for s in cands:
            t = parse_band_label(s)
            if t:
                bd["start"], bd["span"] = t[0], t[1]
                # 只留命中的那一小段当标签，别把整行拼出来的长字符串写进去
                bd["label"] = t[2]
                # 靠"拼起来"才认出来的标签不可靠（OCR 把「第十一十二节」读成了
                # 「一十巢」+「十二节」），这种就当没标签，让格子里的文字说话
                if s != bd["texts"][0]:
                    bd["unreliable"] = True
                break
        if bd["start"] is None and not bd["label"]:
            bd["label"] = bd["texts"][0] if bd["texts"] else ""

    # 丢掉"既没有节次、也没有任何课程"的行——比如上午/下午/晚上这种分组标题行
    if band_rects:
        kept = []
        for bd in bands:
            has_content = any(bd["top"] <= center_y(b) < bd["bottom"] for b in content)
            if bd["start"] is not None or has_content:
                kept.append(bd)
        bands = kept

    # 没识别到节次的行：不硬猜具体第几节，交给格子里的文字决定
    seq = 1
    for bd in bands:
        if bd["start"] is None:
            bd["start"] = seq
            bd["inferred"] = True
        seq = bd["start"] + max(1, bd["span"])
    if bands:
        bands[0]["top"] = max(bands[0]["top"], header_bottom)

    if not bands:
        raise RuntimeError("没能确定课表的行结构")

    col_count = len(day_sorted)

    def col_of(b):
        cx = center_x(b)
        best, bestd = 0, 1e9
        for i, (x0, x1) in enumerate(col_segments):
            if x0 - 1 <= cx <= x1 + 1:
                return i
            mid = (x0 + x1) / 2
            if abs(cx - mid) < bestd:
                best, bestd = i, abs(cx - mid)
        return min(best, col_count - 1)

    def band_of(b):
        cy = center_y(b)
        for i, bd in enumerate(bands):
            if bd["top"] <= cy < bd["bottom"]:
                return i
        return 0 if cy < bands[0]["top"] else len(bands) - 1

    columns = [[] for _ in range(col_count)]
    for b in content:
        columns[col_of(b)].append(b)

    median_band_h = sorted(bd["bottom"] - bd["top"] for bd in bands)
    median_band_h = median_band_h[len(median_band_h) // 2]
    gap_threshold = max(10.0, median_band_h * 0.30)

    def grid_span(col_i, band_i):
        """靠表格线判断这一格跨了几行：格子里那条横线如果不存在，就是合并单元格"""
        if not band_rects or not grid:
            return None
        x0, x1 = col_segments[col_i]
        span = 1
        k = band_i + 1
        while k < len(band_rects):
            y = band_rects[k][0]
            if line_present(grid["hgroove"], y, x0, x1):
                break
            span += 1
            k += 1
            if span > 12:
                break
        return span

    cells = []
    read_order = "x" if vertical else "y"
    for c, items in enumerate(columns):
        if not items:
            continue
        for cl in cluster_column(items, gap_threshold, read_order):
            b0 = min(band_of(b) for b in cl)
            b1 = max(band_of(b) for b in cl)
            text = "\n".join(normalize_text(b["text"]) for b in cl)
            text = "\n".join(x for x in text.split("\n") if x)
            if not text:
                continue
            span = grid_span(c, b0)
            if span is None:
                span = max(1, b1 - b0 + 1)
            cells.append({
                "col": c,
                "band": b0,
                "span": span,
                "text": text,
                "score": min(b["score"] for b in cl),
                "trusted_period": not bands[b0].get("inferred"),
                "boxes": cl,
            })

    day_order = [d for d, _b in day_sorted]
    return {
        "days": day_order,
        "bands": bands,
        "cells": cells,
        "vertical": vertical,
        "header_bottom": header_bottom,
        "header_top": header_top,
        "col_left": label_col_left,
        "col_segments": col_segments,
        "edges": edges,
        "centers": centers,
        "gap_threshold": gap_threshold,
    }


_KEY_CHARS = re.compile(r"[\d周节楼室馆场栋幢号期]|星期|第|老师|教师")


def drop_watermark_boxes(img, boxes):
    """去掉水印/装饰性文字。

    真实截图里常有学生姓名、学号、班级的水印压在课表上（我校这张就是粉色的），
    OCR 会把它当成课表内容，最后变成一堆假课程。
    判据：这个文字框的"墨色"如果是高饱和的彩色（真课表正文基本都是黑/灰），
    并且文字里没有任何关键信息（周次/节次/楼室/数字），就当水印丢掉。
    """
    import numpy as np
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    kept, dropped = [], 0
    for b in boxes:
        x0, y0 = max(0, int(b["x"])), max(0, int(b["y"]))
        x1 = min(a.shape[1], int(b["x"] + b["w"]) + 1)
        y1 = min(a.shape[0], int(b["y"] + b["h"]) + 1)
        if x1 - x0 < 3 or y1 - y0 < 3:
            kept.append(b)
            continue
        crop = a[y0:y1, x0:x1]
        lum = crop.mean(2)
        med = float(np.median(lum))
        mask = np.abs(lum - med) > 25          # 与背景差异大的像素 = 笔画（含抗锯齿边）
        if mask.sum() < 6:
            kept.append(b)
            continue
        # 只看"墨芯"：取笔画里最暗的那 30%。
        # 不能对整片笔画取均值——抗锯齿的过渡像素会被浅色背景染上颜色，
        # 结果把普通的深色文字也算成"彩色"（这个坑踩过一次，课程名全没了）。
        vals = lum[mask]
        core = mask & (lum <= np.percentile(vals, 30))
        px = crop[core] if core.sum() >= 4 else crop[mask]
        mx = float(px.max(1).mean())
        mn = float(px.min(1).mean())
        sat = (mx - mn) / max(1.0, mx)
        # 水印的墨色是"偏亮的彩色"（我校那张是粉的）；正文墨色偏暗。
        if sat > 0.25 and mx > 150 and not _KEY_CHARS.search(b["text"]):
            dropped += 1
            continue
        kept.append(b)
    return kept, dropped


# ---------------------------------------------------------------- 统一入口
def recognize_image(path, engine="auto", scale="auto"):
    """完整识别管线：OCR → 去水印 → 表格结构还原 → 可疑格子重认。

    命令行和本地服务都走这一个函数，避免两边各写一套、改了一边忘了另一边
    （build_structure 需要表格线参数，漏传就会丢掉"跨几节"的判断）。
    """
    boxes, eng = get_boxes(path, engine, scale)
    if not boxes:
        raise RuntimeError("图片里没识别到任何文字")
    img = Image.open(path)
    boxes, dropped = drop_watermark_boxes(img, boxes)
    grid = detect_grid_lines(img)
    st = build_structure(boxes, img.width, img.height, grid)
    st["engine"] = eng
    st["n_boxes"] = len(boxes)
    st["watermark_dropped"] = dropped
    st["grid_lines"] = (len(grid["rows"]), len(grid["cols"]))
    st["repaired"] = recheck_suspect_cells(path, st["cells"], eng)
    return st


# ---------------------------------------------------------------- 输出
def write_overlay(src, st, cells, out_path):
    img = Image.open(src).convert("RGB")
    # 竖排课表是在"转置坐标系"里分析的：把图也转置过来画，画完再转回去，
    # 这样坐标不用换算（转置是对合的，做两次回到原样）。
    if st.get("vertical"):
        img = img.transpose(Image.Transpose.TRANSPOSE)
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 15)
        font_s = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 12)
    except Exception:
        font = font_s = None

    # 行线
    for i, bd in enumerate(st["bands"]):
        d.line([(0, bd["top"]), (img.width, bd["top"])], fill=(255, 80, 80), width=2)
        d.line([(0, bd["bottom"]), (img.width, bd["bottom"])], fill=(255, 80, 80), width=2)
        tag = "第%d节" % bd["start"] + ("?" if bd.get("inferred") else "")
        d.text((4, bd["top"] + 2), tag, fill=(200, 0, 0), font=font_s)
    # 列线
    segs = st.get("col_segments") or []
    for (x0, x1) in segs:
        d.line([(x0, st["header_bottom"]), (x0, img.height)], fill=(0, 140, 255), width=2)
        d.line([(x1, st["header_bottom"]), (x1, img.height)], fill=(0, 140, 255), width=2)
    if not segs:
        d.line([(st["col_left"], st["header_bottom"]), (st["col_left"], img.height)],
               fill=(0, 140, 255), width=2)
        for e in st["edges"]:
            d.line([(e, st["header_bottom"]), (e, img.height)], fill=(0, 140, 255), width=2)
    # 每个格子的框 + 序号
    for i, c in enumerate(cells):
        xs = [b["x"] for b in c["boxes"]]
        ys = [b["y"] for b in c["boxes"]]
        x2 = [b["x"] + b["w"] for b in c["boxes"]]
        y2 = [b["y"] + b["h"] for b in c["boxes"]]
        box = (min(xs) - 3, min(ys) - 3, max(x2) + 3, max(y2) + 3)
        d.rectangle(box, outline=(0, 170, 90), width=2)
        d.text((box[0] + 3, box[1] - 16), "%d" % (i + 1), fill=(0, 120, 60), font=font)
        if c.get("span", 1) > 1:
            d.text((box[0] + 3, box[3] + 2), "跨%d节" % c["span"], fill=(0, 90, 200), font=font_s)
    if st.get("vertical"):
        img = img.transpose(Image.Transpose.TRANSPOSE)
    img.save(out_path)


def write_html(st, cells, out_path, title="课表识别结果"):
    """输出成一张标准 HTML 表格：第一列节次、表头星期。
    这样下游直接用 TimeMate 已有的表格解析器，不重复实现字段拆分。"""
    n_bands = len(st["bands"])
    col_count = len(st["days"])
    grid = {}
    extras = []
    for c in cells:
        key = (c["band"], c["col"])
        if key in grid:
            extras.append(c)
            grid[key]["text"] += "\n" + c["text"]
            grid[key]["span"] = max(grid[key]["span"], c["span"])
        else:
            grid[key] = c

    rows_html = []
    for bi, bd in enumerate(st["bands"]):
        # 节次是靠顺序猜出来的、或者标签本身不可靠的行，就不要在表里写死一个数字——
        # 留空让 App 用格子里的文字（时间/节次）来定，这才是准的。
        if bd.get("inferred") or bd.get("unreliable"):
            label = bd["label"] if not bd.get("unreliable") else ""
        else:
            label = bd["label"] or ("第%d节" % bd["start"])
        tds = ['<td>%s</td>' % label]
        for ci in range(col_count):
            cell = grid.get((bi, ci))
            if cell is None:
                tds.append("<td></td>")
            elif cell.get("skip"):
                continue
            elif cell["span"] > 1 and bi + cell["span"] - 1 < n_bands:
                tds.append('<td rowspan="%d">%s</td>' % (
                    cell["span"], "<br>".join(x for x in cell["text"].split("\n") if x)))
                for k in range(1, cell["span"]):
                    grid[(bi + k, ci)] = {"skip": True}
            else:
                tds.append("<td>%s</td>" % "<br>".join(x for x in cell["text"].split("\n") if x))
        rows_html.append("<tr>" + "".join(tds) + "</tr>")

    head = "".join("<td>%s</td>" % DAY_NAMES[d - 1] for d in st["days"])
    html = (
        "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>%s</title></head><body>\n"
        "<p>由 TimeMate 截图识别生成 · 引擎 %s · 请核对后再导入</p>\n"
        "<table border=\"1\">\n<tr><td>节次</td>%s</tr>\n%s\n</table>\n</body></html>\n"
    ) % (title, st.get("engine", ""), head, "\n".join(rows_html))
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(html)
    return extras


def write_text(st, cells, out_path):
    """兜底格式：一行一门课，位置信息写在行尾，交给 App 的自由文本解析器。"""
    lines = []
    for c in cells:
        bd = st["bands"][c["band"]]
        day = st["days"][c["col"]]
        a = bd["start"]
        span = max(bd["span"], c["span"])
        period = ("第%d节" % a) if span <= 1 else ("第%d-%d节" % (a, a + span - 1))
        flat = " ".join(x for x in c["text"].split("\n") if x)
        lines.append("%s %s %s" % (flat, DAY_NAMES[day - 1], period))
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


# ---------------------------------------------------------------- main
def print_usage():
    print("")
    print("  用法：把课表截图拖到「识别课表截图.bat」上，然后松开鼠标（可以一次拖多张）。")
    print("       也可以直接命令行跑：")
    print("         python ocr\\recognize.py \"D:\\你的截图.png\"")
    print("")
    print("  识别完会生成：")
    print("    xxx_识别结果.html   → 在 TimeMate「导入课表 → 选择文件」里选它")
    print("    xxx_识别标注.png    → 先看这张图核对：红线=行 蓝线=列 绿框=识别到的格子")
    print("    xxx_识别结果.txt    → 纯文本兜底")
    print("    xxx_识别结构.json   → 每个格子的原文和置信度")
    print("")
    print("  在浏览器里直接识别（推荐，手机也能用）：")
    print("    双击 start-server.bat → 打开它打印的地址 → 课表页 → 导入课表 → 识别课表截图")
    print("")


def main():
    ap = argparse.ArgumentParser(description="TimeMate 课表截图识别")
    ap.add_argument("image", nargs="?", help="课表截图路径")
    ap.add_argument("--engine", default="auto", choices=["auto", "rapidocr", "winocr"])
    ap.add_argument("--scale", default="auto",
                    help="识别前放大倍数，auto 会按图片大小自动决定（小图放大能显著提高准确率）")
    ap.add_argument("--usage", action="store_true", help="只打印用法")
    ap.add_argument("--outdir", default=None, help="输出目录（默认跟截图同目录）")
    ap.add_argument("--debug", action="store_true", help="打印每个格子的识别原文")
    args = ap.parse_args()

    if args.usage or not args.image:
        print_usage()
        return 0

    src = os.path.abspath(args.image)
    if not os.path.isfile(src):
        print("找不到文件：%s" % src)
        return 2
    outdir = args.outdir or os.path.dirname(src)
    base = os.path.splitext(os.path.basename(src))[0]
    os.makedirs(outdir, exist_ok=True)

    t0 = time.time()
    print("识别：%s" % src)
    try:
        st = recognize_image(src, args.engine, args.scale)
    except RuntimeError as e:
        print("  [x] %s" % e)
        return 1
    engine = st["engine"]
    print("  OCR 引擎 %s，得到 %d 个文本框（%.1fs）" % (engine, st["n_boxes"], time.time() - t0))
    print("  表格线：横 %d 条、竖 %d 条" % st["grid_lines"])
    print("  识别到 %d 个星期列、%d 行%s" % (
        len(st["days"]), len(st["bands"]), "（竖排课表，已转正）" if st["vertical"] else ""))
    if st.get("repaired"):
        print("  有 %d 个格子辨识可疑，已换尺度重认并修正" % st["repaired"])
    inferred = [bd for bd in st["bands"] if bd.get("inferred")]
    if inferred:
        print("  [!] 有 %d 行的节次是猜的（没识别到节次标签），导入后请核对" % len(inferred))
    n_cells = len(st["cells"])
    print("  解析出 %d 个课程格" % n_cells)

    html_path = os.path.join(outdir, "%s_识别结果.html" % base)
    txt_path = os.path.join(outdir, "%s_识别结果.txt" % base)
    png_path = os.path.join(outdir, "%s_识别标注.png" % base)
    json_path = os.path.join(outdir, "%s_识别结构.json" % base)

    extras = write_html(st, st["cells"], html_path)
    write_text(st, st["cells"], txt_path)
    write_overlay(src, st, st["cells"], png_path)
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump({
            "engine": engine, "days": st["days"],
            "bands": [{"start": b["start"], "span": b["span"], "label": b["label"],
                       "inferred": bool(b.get("inferred"))} for b in st["bands"]],
            "cells": [{"col": c["col"], "band": c["band"], "span": c["span"],
                       "text": c["text"], "score": round(c["score"], 3)} for c in st["cells"]],
        }, f, ensure_ascii=False, indent=2)

    low = [c for c in st["cells"] if c["score"] < 0.85]
    if low:
        print("  [!] 有 %d 个格子置信度偏低，导入预览时会标出来" % len(low))
    if extras:
        print("  [!] 有 %d 个格子塞了两门课，已合并在一格里" % len(extras))

    if args.debug:
        print("\n--- 行（节次）---")
        for i, bd in enumerate(st["bands"]):
            print("  #%d  start=%s span=%d  y=%.0f..%.0f  label=%r  %s" % (
                i + 1, bd["start"], bd["span"], bd["top"], bd["bottom"], bd["label"],
                "（猜的）" if bd.get("inferred") else ""))
        print("  列分界 x=%.0f  列中心=%s  行内间隔阈值=%.0f" % (
            st["col_left"], [round(c) for c in st["centers"]], st["gap_threshold"]))
        print("\n--- 每个格子 ---")
        for i, c in enumerate(st["cells"]):
            print("  #%d  %s 第%s节  span=%d  score=%.2f" % (
                i + 1, DAY_NAMES[st["days"][c["col"]] - 1],
                st["bands"][c["band"]]["start"], c["span"], c["score"]))
            for line in c["text"].split("\n"):
                print("        | %s" % line)

    print("\n输出：")
    print("  %s   ← 在 TimeMate「导入课表」里选这个文件" % html_path)
    print("  %s   ← 纯文本兜底" % txt_path)
    print("  %s   ← 打开看看识别对不对（红=行 蓝=列 绿=识别到的格子）" % png_path)
    print("  %s" % json_path)
    print("")
    print("接下来：")
    print("  1. 先打开「%s」核对红/蓝/绿框套得对不对" % os.path.basename(png_path))
    print("  2. 打开 TimeMate.html → 课表页 → 导入课表 → 选择文件")
    print("  3. 选「%s」，核对预览后点「追加导入」" % os.path.basename(html_path))
    print("总耗时 %.1fs" % (time.time() - t0))
    return 0


if __name__ == "__main__":
    sys.exit(main())
