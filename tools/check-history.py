#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
扫描 git 历史里有没有混进过"带个人信息的临时文件"

为什么需要：.gitignore 只能挡住"以后的提交"。如果某个临时文件（比如界面审计时
生成的 _fin-light.html，里面带着真实课表）在某一刻被 git add -A 扫进去过，
它就会永远留在历史里 —— 就算后来删掉也没用，别人照样能从历史里翻出来。
工作区干净 ≠ 历史干净。

用法：python tools/check-history.py
"""
import io
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GIT = os.environ.get("GIT_EXE", "git")

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# 可疑文件名：临时/审计/测试产物，或个人数据文件
SUSPECT = re.compile(r"(^|/)(_|tmp-)|我的课表|课表-|class-seed|real_gdufe|\.tmp$", re.I)

# 内容特征（从私有词表读，读不到就用保守的通用规则）
WORDS = os.path.join(HERE, "隐私词表.json")


def load_words():
    import json
    src = WORDS if os.path.isfile(WORDS) else os.path.join(HERE, "隐私词表.示例.json")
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


def git(*args, binary=False):
    r = subprocess.run([GIT, "-C", ROOT] + list(args), capture_output=True)
    if binary:
        return r.stdout
    return r.stdout.decode("utf-8", "ignore")


def main():
    words = load_words()
    print("")
    print("git 历史扫描：有没有混进带个人信息的临时文件")
    print("  ---------------------------------------------")

    # 历史上出现过的所有路径
    out = git("log", "--all", "--pretty=format:", "--name-only", "--diff-filter=A")
    paths = sorted(set(p.strip() for p in out.split("\n") if p.strip()))
    suspects = [p for p in paths if SUSPECT.search(p)]

    print("  历史上出现过的文件 %d 个，其中可疑的 %d 个" % (len(paths), len(suspects)))
    if not suspects:
        print("  ✓ 没有可疑文件")
        return 0

    bad = []
    for p in suspects:
        # 这个文件在历史上出现过的所有版本
        revs = [r.strip() for r in git("log", "--all", "--format=%H", "--", p).split("\n") if r.strip()]
        for rev in revs:
            blob = git("show", "%s:%s" % (rev, p), binary=True)
            if not blob:
                continue
            text = blob.decode("utf-8", "ignore")
            for label, pat in words.items():
                m = pat.search(text)
                if m:
                    bad.append((p, rev[:8], label, m.group(0)[:12]))
                    break

    if not bad:
        print("  ✓ 可疑文件里没有命中隐私词表（可能只是普通临时文件）")
        for p in suspects[:8]:
            print("       " + p)
        return 0

    print("  [!!] 发现 %d 处：历史里的文件命中了隐私词表" % len(bad))
    seen = set()
    for p, rev, label, hit in bad:
        if p in seen:
            continue
        seen.add(p)
        print("       %s  （首次出现在 %s，命中：%s → %s）" % (p, rev, label, hit))
    print("")
    print("  处理办法：把这些文件从**全部历史**里抹掉，然后强制推送：")
    print("    git filter-branch --force --index-filter \\")
    print("      \"git rm --cached --ignore-unmatch <文件>\" --prune-empty -- --all")
    print("    git for-each-ref --format=%%(refname) refs/original | ...（删备份引用）")
    print("    git reflog expire --expire=now --all && git gc --prune=now")
    print("    git push --force")
    print("")
    return 1


if __name__ == "__main__":
    sys.exit(main())
