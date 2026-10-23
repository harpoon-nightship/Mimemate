#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
截图识别准确率实测

拿真实课表截图跑一遍识别，和人工核对过的基准逐字段对比：
课程名 / 老师 / 地点 / 周次，按（星期, 节次）对齐。

注：recognize_image() 返回的是「几何 + 单元格文本」（表头/行/列/格子），
真正把它解析成课程在网页端做。所以这里按同样的结构对齐比较，
先把格子文本按行拆成 课程名/老师/周次/地点，再和基准比。

用法：
  python tools/ocr-accuracy.py
"""
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "ocr"))
sys.path.insert(0, os.path.join(ROOT, "ocr", "vendor"))

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

RE_PLACE = re.compile(r"[楼室场馆苑区]|实验室|教室|中心")
RE_WEEK = re.compile(r"\d")
RE_TEACHER = re.compile(r"[老师教授讲师]{1,2}$|副教授|讲师|教授")


def split_cell(text):
    """把格子文本拆成 name / teacher / weeks / location（和网页端同思路）"""
    lines = [l.strip() for l in str(text or "").split("\n") if l.strip()]
    out = {"name": "", "teacher": "", "weeks": "", "location": ""}
    names = []
    for l in lines:
        if re.search(r"\[\d+\s*-\s*\d+\]节", l):       # [01-02]节 → 节次标记，跳过
            continue
        if "周" in l and RE_WEEK.search(l):
            if not out["weeks"]:
                out["weeks"] = l
            continue
        if RE_PLACE.search(l) and not names:
            out["location"] = l
            continue
        if RE_TEACHER.search(l) and names:
            out["teacher"] = re.sub(r"^[、,，\s]+", "", l)
            continue
        if not out["teacher"] and names and re.match(r"^[\u4e00-\u9fa5、,，]{2,}$", l) and "楼" not in l:
            out["teacher"] = l
            continue
        names.append(l)
    out["name"] = "".join(names).strip()
    return out


def norm_weeks(s):
    """周次写法归一：2-16(周) / 2-16周 → 2-16"""
    return re.sub(r"[()（）\s]|周", "", str(s or ""))


def main():
    img = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "ocr", "samples", "real_gdufe.png")
    base = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "ocr", "samples", "real_gdufe.expected.json")

    from recognize import recognize_image

    with io.open(base, encoding="utf-8") as f:
        expected = json.load(f)
    got = recognize_image(img)

    bands = got.get("bands", [])
    cells = got.get("cells", [])

    # 行 → 节次：优先用 label 里的数字，退而用顺序
    def band_start(b):
        if b.get("start"):
            return b["start"]
        m = re.search(r"(\d+)", str(b.get("label") or ""))
        return int(m.group(1)) if m else None

    parsed = []
    for c in cells:
        band = bands[c["band"]] if 0 <= c.get("band", -1) < len(bands) else {}
        f = split_cell(c.get("text", ""))
        period = band_start(band)
        if period is None:
            m = re.search(r"\[(\d+)", str(c.get("text") or ""))
            period = int(m.group(1)) if m else None
        parsed.append({
            "day": c.get("col", 0) + 1,
            "period": period,
            "name": f["name"], "teacher": f["teacher"],
            "weeks": norm_weeks(f["weeks"]), "location": f["location"],
            "raw": c.get("text", ""),
        })

    ec = expected.get("courses", [])
    def key(c):
        return (c.get("day"), c.get("period"))
    em = {}
    for c in ec:
        em.setdefault(key(c), c)
    gm = {}
    for c in parsed:
        gm.setdefault(key(c), c)

    print("")
    print("  截图识别准确率")
    print("  ---------------------------------------------")
    print("  基准 %d 门 / 识别 %d 格（能对齐 %d）" %
          (len(ec), len(parsed), len(set(em.keys()) & set(gm.keys()))))
    print("")

    fields = [("name", "课程名"), ("teacher", "老师"), ("weeks", "周次"), ("location", "地点")]
    tot = dict((f, 0) for f, _ in fields)
    bad = dict((f, []) for f, _ in fields)

    for k, e in em.items():
        g = gm.get(k)
        if not g:
            for f, _ in fields:
                bad[f].append((str(e.get(f) or ""), "【该格未对齐】"))
            continue
        for f, _ in fields:
            tot[f] += 1
            ev = norm_weeks(e.get(f)) if f == "weeks" else str(e.get(f) or "").strip()
            gv = str(g.get(f) or "").strip()
            if ev != gv:
                bad[f].append((ev, gv))

    for f, label in fields:
        n = tot[f]
        b = len(bad[f])
        pct = (n - b) * 100.0 / n if n else 0.0
        print("  %-6s 正确 %2d/%-2d  %5.1f%%" % (label, n - b, n, pct))

    print("")
    print("  ---- 错误明细（每项最多 6 条）----")
    for f, label in fields:
        if not bad[f]:
            continue
        print("  [%s] %d 处" % (label, len(bad[f])))
        for ev, gv in bad[f][:6]:
            print("      应为 %s" % ev)
            print("      实为 %s" % gv)
    print("")
    return 0


if __name__ == "__main__":
    sys.exit(main())
