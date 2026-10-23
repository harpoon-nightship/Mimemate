#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成"教务系统课表截图"测试图 + 标准答案。

为什么要造这么多变体：只在自己画的一种版式上测出 100% 说明不了什么。
真实教务系统/课程表 App 至少有这些结构差异，每一种都可能让识别翻车：

  pc         电脑网页截图（节次按 1-2 / 3-4 成对分行）—— 主场景
  phone      手机截屏，字号小得多 —— 最难的字号
  persingle  每一节单独一行，课程用合并单元格跨 2~4 行 —— 考"跨几节"
  grouped    上面带"上午/下午/晚上"分组行，表头带日期 —— 考"会不会把分组行当成一节"
  nolabels   没有节次列（不少手机 App 长这样）—— 只能靠格子里的文字
  vertical   星期竖着排、右边是节次 —— 完全不同的布局

输出：
  samples/<name>.png          测试图
  samples/ground_truth.json   所有变体的标准答案
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "samples")
FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"

DAYS = ["周一", "周二", "周三", "周四", "周五"]

PALETTE = [
    (232, 240, 254), (252, 235, 242), (255, 245, 230), (228, 246, 238),
    (238, 234, 254), (252, 236, 234), (226, 245, 248), (240, 242, 246),
]
EDGE = [(70, 120, 220), (214, 90, 130), (220, 150, 40), (40, 160, 110),
        (130, 100, 220), (200, 80, 70), (30, 150, 170), (130, 145, 165)]

# 浅色 / 深色两套配色。深色主题是真实截图里很常见的一种：
# 表格线比背景**亮**，靠"比周围暗"来找线的算法会完全失效——必须专门测。
THEMES = {
    "light": {
        "bg": (255, 255, 255), "head": (243, 246, 252), "border": (205, 213, 228),
        "labelbg": (248, 250, 253), "groupbg": (238, 242, 249),
        "text": (30, 40, 60), "title": (30, 40, 60), "dim": (95, 105, 125),
        "sub": (140, 150, 168), "head_text": (45, 60, 90), "group_text": (90, 110, 150),
        "cell_text": (25, 35, 55), "fills": PALETTE, "edges": EDGE, "solid": False,
    },
    "dark": {
        "bg": (24, 27, 33), "head": (38, 43, 52), "border": (86, 94, 110),
        "labelbg": (32, 36, 44), "groupbg": (44, 50, 60),
        "text": (230, 236, 245), "title": (235, 240, 250), "dim": (170, 180, 196),
        "sub": (140, 150, 168), "head_text": (225, 232, 245), "group_text": (170, 185, 215),
        "cell_text": (240, 245, 255),
        "fills": [(38, 48, 72), (62, 38, 50), (66, 54, 30), (30, 56, 46),
                  (48, 40, 70), (66, 40, 38), (28, 54, 60), (44, 48, 54)],
        "edges": [(90, 130, 220), (200, 100, 140), (200, 150, 60), (60, 170, 120),
                  (140, 115, 225), (200, 95, 85), (50, 160, 180), (120, 130, 150)],
        "solid": False,
    },
}

# (行号, 跨几行, 列号, 课程名, 老师, 地点, 周次)
COURSES = [
    (0, 1, 0, "高等数学A(2)", "张伟", "教三201", "1-16周"),
    (0, 1, 1, "线性代数", "刘敏", "教二108", "1-16周"),
    (0, 1, 2, "大学物理", "陈立", "教一303", "1-16周"),
    (0, 1, 4, "概率论与数理统计", "周涛", "教二210", "1-16周"),
    (1, 1, 0, "大学英语（四）", "Emily Chen", "外语楼305", "1-16周"),
    (1, 1, 3, "体育（羽毛球）", "孙老师", "体育馆", "1-16周"),
    (2, 1, 1, "数据结构与算法", "王强", "计算机楼402", "1-16周"),
    (2, 1, 2, "计算机网络", "赵鹏", "计算机楼401", "1-16周"),
    (2, 1, 3, "形势与政策", "李娜", "教三105", "1-16周(单)"),
    (3, 1, 1, "数据结构实验", "王强", "计算机楼机房A", "2-16周(双)"),
    (3, 1, 3, "计算机网络实验", "赵鹏", "计算机楼机房B", "3-15周(单)"),
]

# persingle：每节一行，课程跨多行
SINGLE_COURSES = [
    (0, 2, 0, "高等数学A(2)", "张伟", "教三201", "1-16周"),          # 第1-2节
    (0, 2, 1, "线性代数", "刘敏", "教二108", "1-16周"),
    (1, 2, 3, "大学英语（四）", "Emily Chen", "外语楼305", "1-16周"),  # 第2-3节
    (2, 2, 2, "大学物理", "陈立", "教一303", "1-16周"),              # 第3-4节
    (2, 2, 4, "概率论与数理统计", "周涛", "教二210", "1-16周"),
    (4, 4, 2, "计算机网络实验", "赵鹏", "计算机楼机房B", "3-15周(单)"),  # 第5-8节
    (4, 2, 3, "数据结构与算法", "王强", "计算机楼402", "1-16周"),
    (6, 2, 0, "形势与政策", "李娜", "教三105", "1-16周(单)"),
    (6, 2, 1, "数据结构实验", "王强", "计算机楼机房A", "2-16周(双)"),
    (8, 2, 4, "体育（羽毛球）", "孙老师", "体育馆", "1-16周"),
]

PAIRED = [
    {"label": "第1-2节", "sub": ["08:00", "09:40"]},
    {"label": "第3-4节", "sub": ["10:00", "11:40"]},
    {"label": "第5-6节", "sub": ["14:00", "15:40"]},
    {"label": "第7-8节", "sub": ["16:00", "17:40"]},
    {"label": "第9-10节", "sub": ["19:00", "20:40"]},
]

# 上面这些行是按这张作息表画的：每节 45 分钟、课间 10 分钟
# （"第1-2节 08:00-09:40" = 08:00-08:45 + 08:55-09:40）。
# 它会被写进 ground_truth.json，评估脚本再把它喂给 App 解析器 ——
# 格子里的时间是相对这张表换算的，用 App 默认的广财作息（08:30 起）去算
# 会匹配不上、退回按行号猜，"跨几节"就被误判成解析器的错。
SAMPLE_PERIODS = [
    {"start": "08:00", "end": "08:45"}, {"start": "08:55", "end": "09:40"},
    {"start": "10:00", "end": "10:45"}, {"start": "10:55", "end": "11:40"},
    {"start": "14:00", "end": "14:45"}, {"start": "14:55", "end": "15:40"},
    {"start": "16:00", "end": "16:45"}, {"start": "16:55", "end": "17:40"},
    {"start": "19:00", "end": "19:45"}, {"start": "19:55", "end": "20:40"},
]
PAIRED_GROUPED = ([{"group": "上午"}] + PAIRED[:2] + [{"group": "下午"}] + PAIRED[2:4] +
                  [{"group": "晚上"}] + PAIRED[4:])


def font(path, size):
    return ImageFont.truetype(path, max(8, int(round(size))))


class Sheet:
    def __init__(self, w, h, scale, theme="light"):
        self.W, self.H, self.k = w, h, scale
        self.t = THEMES[theme]
        self.img = Image.new("RGB", (w, h), self.t["bg"])
        self.d = ImageDraw.Draw(self.img)

    def f(self, base, bold=False):
        return font(FONT_BOLD if bold else FONT_REG, base * self.k)

    def text(self, xy, s, size, bold=False, fill=None, anchor=None):
        self.d.text(xy, s, font=self.f(size, bold), fill=fill or self.t["text"], anchor=anchor)


def render_rows_layout(name, w, h, scale, rows, courses, *, dated=False,
                       show_labels=True, title=None, with_time=False,
                       theme="light", borders=True):
    th = THEMES[theme]
    sh = Sheet(w, h, scale, theme)
    k = scale
    margin = int(18 * k)
    title_h = int(46 * k)
    head_h = int(40 * k)
    label_w = int(96 * k) if show_labels else 0
    top = margin + title_h
    grid_w = w - margin * 2
    body_h = h - top - margin - head_h
    col_w = (grid_w - label_w) / len(DAYS)

    group_rows = [r for r in rows if r.get("group")]
    data_rows = [r for r in rows if not r.get("group")]
    group_h = int(26 * k)
    row_h = (body_h - group_h * len(group_rows)) / len(data_rows)

    sh.text((margin, margin), title or "课表", 26, bold=True, fill=th["title"])

    outline = th["border"] if borders else None
    x0 = margin
    sh.d.rectangle([x0, top, x0 + label_w, top + head_h], fill=th["head"], outline=outline)
    if show_labels:
        sh.text((x0 + label_w / 2, top + head_h / 2), "节次", 16, fill=th["dim"], anchor="mm")
    for i, day in enumerate(DAYS):
        cx = margin + label_w + i * col_w
        sh.d.rectangle([cx, top, cx + col_w, top + head_h], fill=th["head"], outline=outline)
        sh.text((cx + col_w / 2, top + head_h / 2 - (6 * k if dated else 0)), day, 20, bold=True,
                fill=th["head_text"], anchor="mm")
        if dated:
            sh.text((cx + col_w / 2, top + head_h / 2 + 11 * k), "9/%d" % (28 + i - 2), 12,
                    fill=th["sub"], anchor="mm")

    y = top + head_h
    row_y = {}
    for ri, r in enumerate(rows):
        if r.get("group"):
            sh.d.rectangle([margin, y, margin + grid_w, y + group_h], fill=th["groupbg"],
                           outline=outline)
            sh.text((margin + 10 * k, y + group_h / 2), r["group"], 14,
                    fill=th["group_text"], anchor="lm")
            y += group_h
            continue
        row_y[ri] = y
        if show_labels:
            sh.d.rectangle([margin, y, margin + label_w, y + row_h], fill=th["labelbg"],
                           outline=outline)
            sh.text((margin + label_w / 2, y + row_h * (0.36 if r.get("sub") else 0.5)),
                    r["label"], 16, fill=th["text"], anchor="mm")
            for si, sub in enumerate(r.get("sub") or []):
                sh.text((margin + label_w / 2, y + row_h * 0.62 + si * 15 * k), sub, 13,
                        fill=th["sub"], anchor="mm")
        for c in range(len(DAYS)):
            cx = margin + label_w + c * col_w
            sh.d.rectangle([cx, y, cx + col_w, y + row_h], outline=outline)
        y += row_h

    order = sorted(row_y)
    for idx, (r, span, c, cname, teacher, room, weeks) in enumerate(courses):
        # 注意：这里的 r 是"数据行序号"（跳过上午/下午分组行），
        # 所以要先用 order 映射到 rows 里的真实下标。
        if r >= len(order):
            continue
        y0 = row_y[order[r]]
        y1 = row_y[order[min(r + span - 1, len(order) - 1)]] + row_h
        cx = margin + label_w + c * col_w
        pad = int(4 * k)
        fill = th["fills"][idx % len(th["fills"])]
        edge = th["edges"][idx % len(th["edges"])]
        sh.d.rectangle([cx + pad, y0 + pad, cx + col_w - pad, y1 - pad],
                       fill=fill, outline=edge if borders else None, width=max(1, int(k)))
        tx, ty = cx + pad + int(9 * k), y0 + pad + int(8 * k)
        lines = [(cname, 19, True, th["cell_text"]),
                 (teacher, 15, False, th["dim"]),
                 (room, 15, False, th["dim"]),
                 (weeks, 15, False, th["dim"])]
        if with_time:
            # 没有节次列的手机 App 通常把时间写在格子里，这样才可能还原出节次
            label = rows[[i for i, rr in enumerate(rows) if not rr.get("group")][r]].get("sub") or []
            if len(label) >= 2:
                lines.append(("%s-%s" % (label[0], label[1]), 14, False, th["dim"]))
        for txt, size, bold, col in lines:
            sh.text((tx, ty), txt, size, bold=bold, fill=col)
            ty += size * k + 7 * k

    path = os.path.join(OUT, name + ".png")
    sh.img.save(path)
    return path


def render_vertical(name, w, h, scale, courses):
    sh = Sheet(w, h, scale)
    k = scale
    margin = int(18 * k)
    title_h = int(46 * k)
    head_h = int(40 * k)
    label_w = int(84 * k)
    top = margin + title_h
    body_h = h - top - margin - head_h
    row_h = body_h / len(DAYS)
    per_cols = ["第1-2节", "第3-4节", "第5-6节", "第7-8节"]
    col_w = (w - margin * 2 - label_w) / len(per_cols)

    sh.text((margin, margin), "2026-2027学年第一学期 课表", 26, bold=True)
    sh.d.rectangle([margin, top, margin + label_w, top + head_h], fill=(243, 246, 252),
                   outline=(205, 213, 228))
    sh.text((margin + label_w / 2, top + head_h / 2), "星期", 16, fill=(90, 100, 120), anchor="mm")
    for i, p in enumerate(per_cols):
        cx = margin + label_w + i * col_w
        sh.d.rectangle([cx, top, cx + col_w, top + head_h], fill=(243, 246, 252),
                       outline=(205, 213, 228))
        sh.text((cx + col_w / 2, top + head_h / 2), p, 18, bold=True, fill=(45, 60, 90), anchor="mm")

    y = top + head_h
    for ri, day in enumerate(DAYS):
        sh.d.rectangle([margin, y, margin + label_w, y + row_h], fill=(248, 250, 253),
                       outline=(205, 213, 228))
        sh.text((margin + label_w / 2, y + row_h / 2), day, 20, bold=True, fill=(45, 60, 90), anchor="mm")
        for c in range(len(per_cols)):
            cx = margin + label_w + c * col_w
            sh.d.rectangle([cx, y, cx + col_w, y + row_h], outline=(205, 213, 228))
        y += row_h

    for idx, (r, c, cname, teacher, room, weeks) in enumerate(courses):
        y0 = top + head_h + r * row_h
        cx = margin + label_w + c * col_w
        pad = int(4 * k)
        sh.d.rectangle([cx + pad, y0 + pad, cx + col_w - pad, y0 + row_h - pad],
                       fill=PALETTE[idx % len(PALETTE)], outline=EDGE[idx % len(EDGE)],
                       width=max(1, int(k)))
        tx, ty = cx + pad + int(9 * k), y0 + pad + int(8 * k)
        for txt, size, bold, col in ((cname, 18, True, (25, 35, 55)),
                                     (teacher, 14, False, (95, 105, 125)),
                                     (room, 14, False, (95, 105, 125)),
                                     (weeks, 14, False, (95, 105, 125))):
            sh.text((tx, ty), txt, size, bold=bold, fill=col)
            ty += size * k + 6 * k

    path = os.path.join(OUT, name + ".png")
    sh.img.save(path)
    return path


def data_rows(rows):
    return [r for r in rows if not r.get("group")]


def start_span_of(rows, r, rowspan):
    """第 r 行起、跨 rowspan 行 → 实际是第几节到第几节"""
    data = data_rows(rows)
    import re
    def bounds(label):
        m = re.search(r"(\d+)\s*-\s*(\d+)", label)
        if m:
            return int(m.group(1)), int(m.group(2))
        m = re.search(r"(\d+)", label)
        if m:
            return int(m.group(1)), int(m.group(1))
        return None, None
    a0, a1 = bounds(data[r]["label"])
    b0, b1 = bounds(data[min(r + rowspan - 1, len(data) - 1)]["label"])
    if a0 is None or b0 is None:
        return r + 1, rowspan
    return a0, (b1 if b1 else b0) - a0 + 1


def truth_for(rows, courses, note=""):
    exp = []
    for (r, span, c, name, teacher, room, weeks) in courses:
        start, real_span = start_span_of(rows, r, span)
        exp.append({"row": r, "rowspan": span, "col": c, "name": name,
                    "teacher": teacher, "location": room, "weeks": weeks,
                    "expect_start": start, "expect_span": real_span})
    return {"rows": [{"label": r.get("label", r.get("group")), "sub": r.get("sub", []),
                      "group": r.get("group")} for r in rows],
            "courses": exp, "days": DAYS, "note": note, "vertical": False}


def main():
    os.makedirs(OUT, exist_ok=True)
    variants = {}

    render_rows_layout("pc", 1200, 900, 1.0, PAIRED, COURSES, title="2026-2027学年第一学期 课表")
    variants["pc"] = truth_for(PAIRED, COURSES, "电脑网页截图，节次成对分行")

    render_rows_layout("phone", 750, 1334, 0.78, PAIRED, COURSES, title="2026-2027学年第一学期 课表")
    variants["phone"] = truth_for(PAIRED, COURSES, "手机截屏，字号小")

    single_rows = [{"label": "第%d节" % i} for i in range(1, 11)]
    render_rows_layout("persingle", 1150, 1050, 0.95, single_rows, SINGLE_COURSES,
                       title="2026-2027学年第一学期 课表")
    variants["persingle"] = truth_for(single_rows, SINGLE_COURSES, "每节一行，课程跨 2~4 行")

    render_rows_layout("grouped", 1200, 1000, 1.0, PAIRED_GROUPED, COURSES, dated=True,
                       title="2026-2027学年第一学期 课表")
    variants["grouped"] = truth_for(PAIRED_GROUPED, COURSES, "含上午/下午/晚上分组行 + 表头带日期")

    render_rows_layout("nolabels", 1100, 900, 0.95, PAIRED, COURSES, show_labels=False,
                       title="我的课表", with_time=True)
    variants["nolabels"] = truth_for(PAIRED, COURSES, "没有节次列，格子里的时间决定节次")

    # 深色主题：表格线比背景**亮**，"比周围暗才算线"的判据会失效
    render_rows_layout("dark", 1200, 900, 1.0, PAIRED, COURSES, theme="dark",
                       title="2026-2027学年第一学期 课表")
    variants["dark"] = truth_for(PAIRED, COURSES, "深色主题（表格线比背景亮）")

    # 完全没有表格线：只有彩色块（超级课程表那类 App 的样子）
    render_rows_layout("nogrid", 1150, 900, 1.0, PAIRED, COURSES, borders=False,
                       title="我的课表")
    variants["nogrid"] = truth_for(PAIRED, COURSES, "完全没有表格线，只有彩色块")

    vcourses = [
        (0, 0, "高等数学A(2)", "张伟", "教三201", "1-16周"),
        (1, 1, "线性代数", "刘敏", "教二108", "1-16周"),
        (2, 2, "大学物理", "陈立", "教一303", "1-16周"),
        (0, 3, "大学英语（四）", "Emily Chen", "外语楼305", "1-16周"),
        (3, 1, "数据结构与算法", "王强", "计算机楼402", "1-16周"),
        (4, 2, "计算机网络", "赵鹏", "计算机楼401", "1-16周"),
    ]
    render_vertical("vertical", 900, 1100, 0.95, vcourses)
    vt = truth_for([{"label": p} for p in ["第1-2节", "第3-4节", "第5-6节", "第7-8节"]], [])
    vt["courses"] = []
    for (r, c, n, t, loc, w) in vcourses:
        start, span = start_span_of([{"label": p} for p in ["第1-2节", "第3-4节", "第5-6节", "第7-8节"]], c, 1)
        vt["courses"].append({"row": c, "rowspan": 1, "col": r, "name": n, "teacher": t,
                              "location": loc, "weeks": w,
                              "expect_start": start, "expect_span": span})
    vt["note"] = "星期竖排（星期是行、节次是列）"
    vt["vertical"] = True
    variants["vertical"] = vt

    with open(os.path.join(OUT, "ground_truth.json"), "w", encoding="utf-8") as f:
        json.dump({"periods": SAMPLE_PERIODS, "variants": variants}, f,
                  ensure_ascii=False, indent=2)

    print("生成完成：")
    for v in variants:
        p = os.path.join(OUT, v + ".png")
        sz = os.path.getsize(p) if os.path.exists(p) else 0
        print("  %-14s %8d bytes  %2d 门课  %s" % (
            v + ".png", sz, len(variants[v]["courses"]), variants[v]["note"]))


if __name__ == "__main__":
    main()
