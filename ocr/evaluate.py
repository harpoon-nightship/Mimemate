#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端准确率评估：截图 → OCR → HTML → TimeMate 解析器 → 课程
再跟 make_sample.py 生成的标准答案逐字段比对（含"跨几节"）。

用法:
  python evaluate.py                    # 全部变体
  python evaluate.py --variants pc phone
  python evaluate.py --engine winocr    # 指定引擎
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLES = os.path.join(HERE, "samples")
RECOGNIZE = os.path.join(HERE, "recognize.py")
PARSE_JS = os.path.join(HERE, "parse_with_app.js")

FIELDS = ["name", "teacher", "location", "day", "period", "span", "weeks"]

# 样例图是按哪张作息表画的（make_sample.py 里那份，会写进 ground_truth.json）。
# 必须把它喂给 App 解析器：App 默认是广财作息（第 1 节 08:30），而样例画的是
# 08:00 起、45 分钟一节 —— 差 30 分钟会让"格子里的时间"匹配不上作息表，
# 于是退回按行号猜节次，"跨几节"被算成 1 节。那是两张表不一致，不是解析器的错。
PERIODS = []


def norm(s):
    s = str(s or "").replace("（", "(").replace("）", ")")
    return re.sub(r"\s+", "", s)


def week_expr(text):
    t = norm(text)
    m = re.match(r"^第?(\d{1,2}(?:-\d{1,2})?(?:,\d{1,2}(?:-\d{1,2})?)*)周?", t)
    if not m:
        return t
    expr = m.group(1)
    if "单" in t:
        expr += "单"
    elif "双" in t:
        expr += "双"
    return expr


def find_node():
    p = shutil.which("node") or shutil.which("node.exe")
    if p:
        return p
    for c in (os.path.expanduser(r"~\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"),
              r"C:\Program Files\nodejs\node.exe"):
        if os.path.exists(c):
            return c
    return None


def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return p.returncode, (p.stdout or ""), (p.stderr or "")


def evaluate(variant, meta, engine, node):
    png = os.path.join(SAMPLES, variant + ".png")
    rc, out, err = run([sys.executable, RECOGNIZE, png, "--engine", engine])
    html_path = os.path.join(SAMPLES, "%s_识别结果.html" % variant)
    if not os.path.exists(html_path):
        return {"variant": variant, "fatal": "识别没有产出结果", "log": out[-1200:] + err[-600:]}

    rc, out, err = run([node, PARSE_JS, html_path] + (
        ["--periods", json.dumps(PERIODS, ensure_ascii=False)] if PERIODS else []))
    if rc != 0:
        return {"variant": variant, "fatal": "App 解析器报错", "log": out[-800:] + err[-800:]}
    got = json.loads(out)

    expect = []
    for c in meta["courses"]:
        expect.append({
            "name": c["name"], "teacher": c["teacher"], "location": c["location"],
            "day": c["col"] + 1, "period": c["expect_start"], "span": c["expect_span"],
            "weeks": week_expr(c["weeks"]),
        })

    used = set()
    matched = 0
    field_ok = {f: 0 for f in FIELDS}
    problems = []
    for e in expect:
        best = None
        for i, g in enumerate(got["courses"]):
            if i in used or g["day"] != e["day"]:
                continue
            d = abs(g["startPeriod"] - e["period"])
            if best is None or d < best[0]:
                best = (d, i, g)
        if not best or best[0] > 1:
            problems.append("漏识别/位置不对：%s（周%s 第%s节起）" % (e["name"], e["day"], e["period"]))
            continue
        used.add(best[1])
        g = best[2]
        matched += 1
        pairs = {
            "name": (g["name"], e["name"]), "teacher": (g["teacher"], e["teacher"]),
            "location": (g["location"], e["location"]), "day": (g["day"], e["day"]),
            "period": (g["startPeriod"], e["period"]), "span": (g["span"], e["span"]),
            "weeks": (g["weekExpr"], e["weeks"]),
        }
        for f in FIELDS:
            a, b = pairs[f]
            ok = (norm(a) == norm(b)) if f in ("name", "teacher", "location") else (a == b)
            if ok:
                field_ok[f] += 1
            else:
                problems.append("%s 的 %s = %r，应为 %r" % (e["name"], f, a, b))

    extra = [got["courses"][i]["name"] for i in range(len(got["courses"])) if i not in used]
    if extra:
        problems.append("多识别出：%s" % "、".join(extra))

    return {"variant": variant, "note": meta.get("note", ""), "expect": len(expect),
            "got": len(got["courses"]), "matched": matched, "field_ok": field_ok,
            "problems": problems, "warnings": got.get("warnings", []),
            "source": got.get("meta", {}).get("source", "?")}


def evaluate_real(engine, node):
    """真实截图回归：这张是广东财经大学的强智系统整屏截图（带侧边栏、水印、页脚），
    期望结果由人工逐格核对过一次，固化在 real_gdufe.expected.json 里。
    它没有 make_sample 那种"标准答案"，但能挡住"改一处崩一片"的回归。"""
    png = os.path.join(SAMPLES, "real_gdufe.png")
    exp_path = os.path.join(SAMPLES, "real_gdufe.expected.json")
    if not (os.path.exists(png) and os.path.exists(exp_path)):
        return None
    truth = json.load(open(exp_path, encoding="utf-8"))
    rc, out, err = run([sys.executable, RECOGNIZE, png, "--engine", engine])
    html_path = os.path.join(SAMPLES, "real_gdufe_识别结果.html")
    if not os.path.exists(html_path):
        return {"variant": "real_gdufe", "fatal": "识别未产出结果", "log": out[-1000:]}
    rc, out, err = run([node, PARSE_JS, html_path])
    if rc != 0:
        return {"variant": "real_gdufe", "fatal": "解析失败", "log": out[-600:] + err[-600:]}
    got = json.loads(out)["courses"]

    # 只比"结构 + 关键字段"，OCR 文字层面的个别瑕疵（多一个空格、断行）不算错
    def key_got(c):
        return (c["day"], c["startPeriod"])

    def key_exp(c):
        return (c["day"], c["period"])

    gmap = {}
    for c in got:
        gmap.setdefault(key_got(c), []).append(c)
    hit = 0
    missing = []
    for e in truth["courses"]:
        arr = gmap.get(key_exp(e), [])
        found = None
        for c in arr:
            if norm(c["name"])[:6] == norm(e["name"])[:6] or norm(e["name"])[:4] in norm(c["name"]):
                found = c
                break
        if found:
            arr.remove(found)
            hit += 1
        else:
            missing.append("%s（周%s 第%s节）" % (e["name"], e["day"], e["period"]))
    extra = [c["name"] for arr in gmap.values() for c in arr]
    return {"variant": "real_gdufe", "note": truth.get("note", ""),
            "expect": len(truth["courses"]), "got": len(got), "matched": hit,
            "field_ok": {"name": hit}, "problems": (
                (["漏识别：" + "、".join(missing)] if missing else []) +
                (["多识别：" + "、".join(extra)] if extra else [])),
            "warnings": [], "source": "html", "real": True}


def main():
    global PERIODS
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="auto")
    ap.add_argument("--variants", nargs="*", default=None)
    args = ap.parse_args()

    truth_path = os.path.join(SAMPLES, "ground_truth.json")
    if not os.path.exists(truth_path):
        print("先跑 python make_sample.py 生成测试图和标准答案")
        return 2
    gt = json.load(open(truth_path, encoding="utf-8"))
    data = gt["variants"]
    PERIODS = gt.get("periods") or []
    names = args.variants or list(data.keys())

    node = find_node()
    if not node:
        print("找不到 node（评估脚本需要它来跑 App 解析器）")
        return 2

    print("=" * 72)
    print("TimeMate 截图识别 · 端到端准确率（OCR + App 解析器 vs 标准答案）")
    print("=" * 72)

    reports = []
    for v in names:
        if v not in data or not os.path.exists(os.path.join(SAMPLES, v + ".png")):
            print("跳过：%s" % v)
            continue
        print("\n[%s] %s" % (v, data[v].get("note", "")))
        r = evaluate(v, data[v], args.engine, node)
        reports.append(r)
        if r.get("fatal"):
            print("  [x] %s" % r["fatal"])
            print(r.get("log", ""))
            continue
        n = r["expect"]
        print("  课程数：识别 %d / 应为 %d，配对成功 %d   解析来源=%s" % (
            r["got"], n, r["matched"], r["source"]))
        print("  " + "  ".join(
            "%s %d/%d%s" % (f, r["field_ok"][f], n, "" if r["field_ok"][f] == n else " ✗")
            for f in FIELDS))
        for p in r["problems"][:12]:
            print("    - %s" % p)
        if len(r["problems"]) > 12:
            print("    ... 还有 %d 条" % (len(r["problems"]) - 12))

    # 真实截图回归
    rr = evaluate_real(args.engine, node)
    if rr:
        print("\n[real_gdufe] %s" % rr.get("note", ""))
        if rr.get("fatal"):
            print("  [x] %s" % rr["fatal"])
        else:
            print("  课程数：识别 %d / 应为 %d，配对成功 %d" % (
                rr["got"], rr["expect"], rr["matched"]))
            for p in rr["problems"]:
                print("    - %s" % p)
            reports.append(rr)

    scored = [r for r in reports if not r.get("fatal")]
    synth = [r for r in scored if not r.get("real")]
    ok = sum(r["field_ok"][f] for r in synth for f in FIELDS)
    total = sum(r["expect"] for r in synth) * len(FIELDS)
    perfect = sum(1 for r in synth for f in FIELDS if r["field_ok"][f] == r["expect"])
    print("\n" + "=" * 72)
    print("合成样例字段准确率：%d/%d = %.1f%%" % (ok, total, 100.0 * ok / total if total else 0))
    print("整组字段全对：%d/%d 组" % (perfect, len(synth) * len(FIELDS)))
    bad = [r["variant"] for r in synth if any(r["field_ok"][f] != r["expect"] for f in FIELDS)]
    print("有问题的合成变体：" + ("、".join(bad) if bad else "无 ✅"))
    real = [r for r in scored if r.get("real")]
    for r in real:
        status = "✅" if r["matched"] == r["expect"] and not r["problems"] else "✗"
        print("真实截图 %s：配对 %d/%d %s" % (r["variant"], r["matched"], r["expect"], status))
    return 0


if __name__ == "__main__":
    sys.exit(main())
