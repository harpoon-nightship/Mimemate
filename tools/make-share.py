#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成"可以发出去的"分享包，并做隐私闸门检查

打包前先扫一遍：真实姓名、学号、真实课程名、老师姓名、本机用户名路径……
扫到任何一处就**拒绝打包**（而不是打个警告继续），因为这种东西一旦发出去就收不回来了。

用法：
  python tools/make-share.py            # 检查 + 打包到 分享包/
  python tools/make-share.py --check    # 只检查，不打包
"""
import io
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "分享包")

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# ---------------------------------------------------------------------------
# 一、绝对不能进分享包的东西（个人数据 / 生成物 / 无关文件）
# ---------------------------------------------------------------------------
EXCLUDE_NAMES = {
    "我的课表-2026-2027-1.json", "我的课表-2026-2027-1.ics",
    "我的修正表.json",
}
EXCLUDE_PREFIXES = [
    "我的课表",          # 个人课表导出
    "分享给同学",        # 给同学的成品（含真实课表的 json）—— 不是分享包的输入
    "交接",            # 作者的交接文档（本机运维细节，不发给同学）
    "备份",            # 本地 git bundle 备份（每个几 MB）
    "logs",            # 识别服务的访问日志（本机文件，含来源 IP）
    "class-seed.json",   # /class/ 的种子：整份真实班级课表（已 gitignore，但走查会扫到）
    "real_gdufe",        # 真实课表截图的识别产物（含学号、真实课程）
    "上传用",            # 部署包（生成物）
    "分享包",            # 本脚本的输出
    ".git",              # 版本历史不用发
    "__pycache__",
    "vendor",            # OCR 的 Python 依赖（250MB，装了 pip 就有）
    "tmp-",             # 截图测试留下的无头浏览器配置目录（几十 MB 垃圾）
    "_",                # 测试/审计临时文件（_fin.html 这类，可能带着真实课表）
]
# 相对路径精确排除
EXCLUDE_PATHS = {
    "dist/class",                   # 内置课表版的构建产物：内嵌整份真实班级课表（与 dist/ 其余文件不同，不能外发）
    "tools/make-my-timetable.js",   # 里面有真实课程名和老师姓名（人工修正表）
    "tools/隐私词表.json",           # 私有词表本身绝对不能外发（仓库里只有模板）
    "tools/ui-audit-hook.js",       # 开发用，发出去只会让人困惑（可选保留）
    "版权归属与存证.md",             # 讲的是作者自己的权属，不必外发
    "MANIFEST.sha256",
}
EXCLUDE_EXT = {".pyc", ".log", ".tmp", ".zip", ".7z", ".rar", ".gz", ".bundle"}
#                  ⚠ 压缩包必须排掉：闸门只扫文本（TEXT_EXT），
#                    扫描器看不进 zip 里面 —— TimeMate-分享给同学.zip 这类
#                    成品里就装着真实课表，会被"扫不到"混进分享包（2026-10-10 实测发现）。

# ---------------------------------------------------------------------------
# 二、隐私闸门：这些字眼出现在任何文本文件里就拒绝打包
# ---------------------------------------------------------------------------
#   ⚠ 图片是二进制，扫描扫不出里面的文字。所以文档截图一律由
#     tools/make-previews.py 用**内置示例数据**生成，并用下面的
#     EXPECTED_PREVIEWS 清单核对"只允许出现这些图"。
#
#   ⚠ 词表本身也不能写在这里：这段代码会跟着仓库公开，
#     把真实姓名/老师名单写在代码里等于自己泄密。
#     真实词表放本机私有的 tools/隐私词表.json（已 gitignore），
#     仓库里只有 tools/隐私词表.示例.json 这个模板。
WORDS_LOCAL = os.path.join(HERE, "隐私词表.json")
WORDS_TEMPLATE = os.path.join(HERE, "隐私词表.示例.json")


def load_patterns():
    import json
    src = WORDS_LOCAL if os.path.isfile(WORDS_LOCAL) else WORDS_TEMPLATE
    try:
        data = json.load(io.open(src, encoding="utf-8"))
    except Exception:
        return {}
    out = {}
    for k, v in data.items():
        if k.startswith("_") or not v or "在这里写" in str(v):
            continue
        try:
            out[k] = re.compile(v)
        except re.error:
            pass
    return out


PRIVATE_PATTERNS = load_patterns()
TEXT_EXT = {".html", ".js", ".css", ".json", ".md", ".txt", ".py", ".ps1", ".bat", ".webmanifest", ".yml", ".yaml"}

# 文档截图只允许是这些（都由 make-previews.py 用示例数据生成）
EXPECTED_PREVIEWS = {
    "today-desktop.png", "today-mobile-dark.png", "schedule-desktop.png", "dark-schedule.png",
    "tasks-mobile.png", "planner-month.png", "editor-course.png", "import-wizard.png",
    "settings-narrow.png", "mobile-today.png", "mobile-schedule.png", "mobile-planner.png",
    "backup-nudge.png", "schedule-tasks.png", "exam-countdown.png", "jump-to-course.png",
    "mobile-swipe-week.png", "course-editor-info.png", "poster-light.png", "poster-dark.png",
    "import-mobile.png", "import-preview.png", "ocr-overlay.png", "render-failure.png",
}


def should_skip(rel):
    parts = rel.replace("\\", "/").split("/")
    for p in parts:
        if p in EXCLUDE_NAMES:
            return "个人数据文件"
        for pre in EXCLUDE_PREFIXES:
            if p.startswith(pre):
                return "排除项（" + pre + "）"
    if rel.replace("\\", "/") in EXCLUDE_PATHS:
        return "排除项（名单内）"
    if os.path.splitext(rel)[1].lower() in EXCLUDE_EXT:
        return "临时文件"
    return None


def collect_files():
    keep, skipped = [], []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if not should_skip(os.path.relpath(os.path.join(dirpath, d), ROOT))]
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, ROOT)
            why = should_skip(rel)
            if why:
                skipped.append((rel, why))
            else:
                keep.append(rel)
    return sorted(keep), skipped


# 扫描器自己：文件里写着这些正则字面量，扫自己必然命中，属于自指
SELF_EXEMPT = {"tools/make-share.py"}


def privacy_scan(files):
    """返回 [(相对路径, 问题描述), ...]"""
    bad = []
    for rel in files:
        if rel.replace("\\", "/") in SELF_EXEMPT:
            continue
        ext = os.path.splitext(rel)[1].lower()
        if ext not in TEXT_EXT:
            continue
        try:
            txt = io.open(os.path.join(ROOT, rel), encoding="utf-8", errors="ignore").read()
        except Exception:
            continue
        for label, pat in PRIVATE_PATTERNS.items():
            m = pat.search(txt)
            if m:
                bad.append((rel, label + "（匹配到 " + m.group(0)[:14] + "）"))
    # 图片：只允许清单里的那些（它们是用示例数据生成的）
    for rel in files:
        if os.path.splitext(rel)[1].lower() in (".png", ".jpg", ".jpeg"):
            if not rel.replace("\\", "/").startswith("docs/preview/"):
                continue
            if os.path.basename(rel) not in EXPECTED_PREVIEWS:
                bad.append((rel, "文档截图不在允许清单里（可能是用真实数据截的）"))
    return bad


def main():
    check_only = "--check" in sys.argv
    print("")
    print("分享包：隐私检查" + ("（只检查）" if check_only else " + 打包"))
    print("  ---------------------------------------------")

    files, skipped = collect_files()
    bad = privacy_scan(files)

    print("  待分享文件 %d 个；按名单排除 %d 个" % (len(files), len(skipped)))
    print("")

    if bad:
        print("  [!!] 发现 %d 处隐私问题，拒绝打包：" % len(bad))
        for rel, why in bad[:20]:
            print("       %s  →  %s" % (rel, why))
        print("")
        print("  处理办法：")
        print("    - 文档截图：python tools/make-previews.py 重新生成（用内置示例数据）")
        print("    - 代码/文档里的真实数据：删掉或换成示例数据")
        print("")
        return 1

    print("  隐私检查通过 ✓ 没有发现真实姓名/学号/真实课程/老师姓名/本机路径")
    print("")

    if check_only:
        return 0

    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    for rel in files:
        dst = os.path.join(OUT, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, rel), dst)

    total = sum(os.path.getsize(os.path.join(OUT, r)) for r in files)
    print("  已打包到：分享包/（%d 个文件，%.1f MB）" % (len(files), total / 1024 / 1024))
    print("")
    print("  里面包含：TimeMate.html（应用本体）、README、LICENSE、源码、")
    print("            docs/预览截图（示例数据）、ocr/ 识别服务脚本、构建脚本")
    print("  里面不含：你的课表导出、真实课表截图、个人化工具、版本历史、部署包")
    print("")
    return 0


if __name__ == "__main__":
    sys.exit(main())
