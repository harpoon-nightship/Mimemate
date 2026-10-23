#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MANIFEST.sha256 的生成器 + 校验器

它是"存证"用的：记录每个文件在生成那一刻的 SHA-256。
单独一份哈希清单**不能证明时间**，它只能证明"内容是什么"——
必须和一个第三方时间证据绑在一起才有意义（git 提交历史 / 邮件接收时间 /
可信时间戳服务）。详见 版权归属与存证.md。

几条刻意的设计：

  * 只算 **git 跟踪的文件**。清单本身是要发出去、发到邮箱的，
    绝不能让 class-seed.json、我的课表-*.json 这类个人数据出现在里面。
  * **不把 MANIFEST.sha256 自己列进去**：哈希不可能包含自己。
    老版本把自己也算了（一行 "hash  MANIFEST.sha256"），
    结果是"永远校验不通过"，等于这份清单没人能验。
  * 输出保持老格式（CRLF、相同表头、末尾整体摘要 + 文件数），
    只是整体摘要的算法这次写清楚了，可以复现。

用法：
  python tools/make-manifest.py           # 生成 / 更新 MANIFEST.sha256
  python tools/make-manifest.py --check   # 只校验不写文件；不一致时退出码 1

提醒：重新构建（build.py）之后 dist/ 和 TimeMate.html 会变，
所以"改完代码、要拿它当存证"时请重新生成一次。
"""
import hashlib
import io
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "MANIFEST.sha256")
SELF = "MANIFEST.sha256"
GIT = os.environ.get("GIT_EXE", "git")

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def tracked_files():
    """git 跟踪的文件列表（用 -z：中文路径不会被转义成八进制）"""
    r = subprocess.run([GIT, "-C", ROOT, "ls-files", "-z"], capture_output=True)
    if r.returncode != 0:
        raise SystemExit("读不到 git 文件列表 —— 这个脚本要求项目是一个 git 仓库")
    names = [n for n in r.stdout.decode("utf-8", "surrogateescape").split("\0") if n]
    return sorted(n for n in names if n != SELF)


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_lines():
    lines = []
    for rel in tracked_files():
        full = os.path.join(ROOT, rel)
        if os.path.isfile(full):
            lines.append("%s  %s" % (sha256_of(full), rel))
    return lines


def overall(lines):
    """整体摘要 = 逐行 "<hash>  <path>\\n" 拼接后的 SHA-256（顺序即清单顺序）"""
    h = hashlib.sha256()
    for line in lines:
        h.update((line + "\n").encode("utf-8"))
    return h.hexdigest()


def render(lines):
    out = [
        "# TimeMate 文件摘要清单（SHA-256）",
        "# 生成时间: " + time.strftime("%Y-%m-%d %H:%M:%S") + "（本地时区）",
        "# 生成器: tools/make-manifest.py；校验: python tools/make-manifest.py --check",
        "# 范围: 只列 git 跟踪的文件（个人数据不入清单）；不含本文件自己",
        "",
    ]
    out.extend(lines)
    out.append("")
    out.append("# 整体摘要: " + overall(lines))
    out.append("# 文件数: %d" % len(lines))
    out.append("")
    # 老清单就是 CRLF，保持一致（用 newline="" 落盘，别让 Python 再翻译一次）
    return "\r\n".join(out)


def parse_manifest():
    want = {}
    for line in io.open(OUT, encoding="utf-8").read().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if len(line) > 66 and line[64:66] == "  ":
            want[line[66:]] = line[:64]
    return want


def check():
    if not os.path.isfile(OUT):
        print("  没有 MANIFEST.sha256 —— 先跑一次 python tools/make-manifest.py")
        return 1

    want = parse_manifest()
    have = {}
    for rel in tracked_files():
        full = os.path.join(ROOT, rel)
        if os.path.isfile(full):
            have[rel] = sha256_of(full)

    changed = sorted(p for p in want if p in have and want[p] != have[p])
    gone = sorted(p for p in want if p not in have)
    added = sorted(p for p in have if p not in want)

    print("")
    print("MANIFEST.sha256 校验")
    print("  ---------------------------------------------")
    print("  清单里 %d 个文件；工作区里 %d 个被跟踪的文件" % (len(want), len(have)))
    if not (changed or gone or added):
        print("  ✓ 完全一致（%d 个文件）" % len(want))
        print("")
        return 0
    if changed:
        print("  [!!] 内容变过 %d 个：" % len(changed))
        for p in changed[:10]:
            print("       " + p)
        if len(changed) > 10:
            print("       ...还有 %d 个" % (len(changed) - 10))
    if gone:
        print("  [!!] 清单里有、但现在不在 %d 个：" % len(gone))
        for p in gone[:10]:
            print("       " + p)
    if added:
        print("  [!!] 现在有、但清单里没有 %d 个（清单生成后又提交了新文件）：" % len(added))
        for p in added[:10]:
            print("       " + p)
    print("")
    print("  这种情况说明清单已经过期 —— 重新生成一份：")
    print("    python tools/make-manifest.py")
    print("  （存证意义上，旧清单仍然能证明它那一刻的内容；重新生成时别把旧的那份丢了）")
    print("")
    return 1


def main():
    if "--check" in sys.argv:
        return check()

    lines = build_lines()
    with io.open(OUT, "w", encoding="utf-8", newline="") as f:
        f.write(render(lines))

    print("")
    print("MANIFEST.sha256 已生成")
    print("  ---------------------------------------------")
    print("  文件数  %d" % len(lines))
    print("  整体摘要 %s" % overall(lines))
    print("  路径    %s" % OUT)
    print("")
    print("  下一步（可选，但这就是它存在的意义）：")
    print("    把存证发到自己邮箱.bat   —— 邮件服务器的接收时间你改不了")
    print("")
    return 0


if __name__ == "__main__":
    sys.exit(main())
