"""用本机隐私词表扫描"将被公开的文件"。
只输出：文件路径 + 命中数量 + 命中的**类别**（不打印具体词，避免又把词打进日志）。

用法：
  python scan_public.py <文件1> <文件2> ...     # 指定文件
  python scan_public.py --tracked               # 扫 git ls-files 里所有被跟踪的文件
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WL = os.path.join(ROOT, "tools", "隐私词表.json")
WL_EXAMPLE = os.path.join(ROOT, "tools", "隐私词表.示例.json")

# 这些是"给人看的成品"，本来就不该进仓库；扫到就说明 .gitignore 漏了
FORBIDDEN_PATH_PARTS = ["dist/class/", "dist/u/", "个人页/", "交接/", "备份/", "上传用/", "分享给同学/", "分享包/"]
FORBIDDEN_FILES = ["class-seed.json", "ai.json", "tools/隐私词表.json"]


def load_words():
    """和 check-history.py 完全同一套语义：每个类别的值是一条**正则**，"_" 开头的是说明。"""
    import re
    path = WL if os.path.isfile(WL) else WL_EXAMPLE
    data = json.load(open(path, encoding="utf-8"))
    out = []
    for k, v in data.items():
        if k.startswith("_") or not v or "在这里写" in str(v):
            continue
        try:
            out.append((k, re.compile(v)))
        except re.error:
            continue
    return out, path


def git_exe():
    """和 check-history.py 一致：优先用环境里的 git，否则用本机的 MinGit。"""
    import shutil
    g = shutil.which("git")
    if g:
        return g
    for p in (os.path.expanduser(r"~\MinGit\cmd\git.exe"),):
        if os.path.isfile(p):
            return p
    return "git"


def tracked_files():
    # ⚠️ 必须显式 UTF-8 + core.quotepath=false：仓库里有中文文件名，
    #    subprocess 默认按系统编码（GBK）解码会直接抛 UnicodeDecodeError。
    r = subprocess.run([git_exe(), "-c", "core.quotepath=false", "ls-files"],
                       cwd=ROOT, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    out = r.stdout or ""
    return [x.strip() for x in out.split("\n") if x.strip()]


def main():
    words, path = load_words()
    args = sys.argv[1:]
    if args == ["--tracked"]:
        files = tracked_files()
    else:
        files = args
    print("词表：%s（%d 个类别）" % (os.path.basename(path), len(words)))
    print("要扫的文件：%d 个" % len(files))

    bad_path = [f for f in files
                if any(p in f.replace("\\", "/") for p in FORBIDDEN_PATH_PARTS)
                or os.path.basename(f) in FORBIDDEN_FILES]
    if bad_path:
        print("\n[!!] 这些路径本来就不该被公开：")
        for f in bad_path[:20]:
            print("     " + f)
    else:
        print("\n[ok] 没有被跟踪的成品文件（class/、个人页/、上传用/、交接/ 等都没混进来）")

    hits = []
    for f in files:
        p = os.path.join(ROOT, f)
        if not os.path.isfile(p):
            continue
        try:
            if os.path.getsize(p) > 8 * 1024 * 1024:
                continue
            text = open(p, "rb").read().decode("utf-8", "ignore")
        except Exception:
            continue
        n = 0
        cats = set()
        for cat, rx in words:
            found = rx.findall(text)
            if found:
                n += len(found)
                cats.add(cat)
        if n:
            hits.append((f, n, sorted(cats)))

    if hits:
        print("\n[!!] 内容命中词表的文件：")
        for f, n, cats in sorted(hits, key=lambda x: -x[1]):
            print("     %-44s 命中 %2d 处  类别：%s" % (f, n, "、".join(cats)))
    else:
        print("\n[ok] 文件内容里没有命中任何隐私词")
    return 1 if (bad_path or hits) else 0


if __name__ == "__main__":
    sys.exit(main())
