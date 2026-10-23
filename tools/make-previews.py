#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
用"内置示例数据"重做文档截图

为什么必须这样：文档截图会跟着仓库一起公开。之前有几张是用**真实课表**截的，
其中海报图里还直接印着真实姓名——而截图是二进制，grep 扫不出来，很容易漏。
所以统一改成 App 自带的虚构示例数据（高等数学A(2) / 张伟 / 教三201 这类）。

用法：python tools/make-previews.py
"""
import io
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "docs", "preview")
APP = os.path.join(ROOT, "TimeMate.html")

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/usr/bin/microsoft-edge",
    "/usr/bin/google-chrome",
]

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def find_edge():
    for c in EDGE_CANDIDATES:
        if os.path.isfile(c):
            return c
    return None


# 每张图：文件名、窗口尺寸、在页面里执行的动作（默认已载入示例数据）
SHOTS = [
    ("today-desktop",      1280, 900,  "App.go('today')"),
    ("today-mobile-dark",  430,  880,  "Store.update(function(s){s.settings.theme='dark';});App.go('today')"),
    ("schedule-desktop",   1280, 900,  "App.go('schedule')"),
    ("dark-schedule",      1280, 900,  "Store.update(function(s){s.settings.theme='dark';});App.go('schedule')"),
    ("tasks-mobile",       430,  880,  "App.go('tasks')"),
    ("planner-month",      1100, 900,  "App.go('planner')"),
    ("editor-course",      1000, 900,  "Courses.openEditor(Store.get().courses[0])"),
    ("import-wizard",      1000, 900,  "Importer.openWizard()"),
    ("settings-narrow",    520,  1180, "App.go('settings')"),
    ("mobile-today",       430,  880,  "App.go('today')"),
    ("mobile-schedule",    430,  880,  "App.go('schedule')"),
    ("mobile-planner",     430,  880,  "App.go('planner')"),
    ("backup-nudge",       1200, 700,  "App.go('today')"),
    ("schedule-tasks",     1280, 1150, "App.go('schedule')"),
    ("exam-countdown",     1100, 1000, "App.go('today')"),
    ("jump-to-course",     1280, 900,  "App.go('schedule')"),
    ("mobile-swipe-week",  430,  880,  "App.go('schedule')"),
    ("course-editor-info", 900,  880,  "Courses.openEditor(Store.get().courses[0])"),
    ("render-failure",     1100, 700,  "window.Today = undefined; App.go('schedule'); App.go('today')"),
]

# 海报图：直接画到 canvas 再铺满页面（这几张以前印的是真实姓名，必须换掉）
POSTERS = [
    ("poster-light", 1400, 1100, "light"),
    ("poster-dark",  1400, 1100, "dark"),
]

# 这几张要在示例数据之外再补一点内容，画面才有说服力
EXTRA = """
try {
  var c = Store.get().courses;
  Store.update(function (s) {
    s.tasks = [
      { id:'d1', title:'高等数学A(2) 习题 7.3', courseId: c[0] ? c[0].id : null, due: DATES[0], priority:3, est:2, done:false, note:'' },
      { id:'d2', title:'数据结构 实验报告', courseId: c[1] ? c[1].id : null, due: DATES[1], priority:3, est:1.5, done:false, note:'' },
      { id:'d3', title:'大学英语 unit 5 听力', courseId: c[2] ? c[2].id : null, due: DATES[2], priority:1, est:0.5, done:false, note:'' },
      { id:'d4', title:'每周交英语作业', courseId: c[2] ? c[2].id : null, due: DATES[2], repeat:'weekly', priority:2, est:0.5, done:false, note:'' },
      { id:'d5', title:'每月交电费', courseId: null, due: DATES[3], repeat:'monthly', priority:1, est:0.2, done:false, note:'' }
    ];
    s.plans = [
      { id:'d9', title:'数据结构 期末考试', type:'exam', courseId: c[1] ? c[1].id : null,
        start: DATES[3], end: DATES[3], color:'#e0574d', note:'教三 201', milestones:[] }
    ];
  });
} catch (e) { document.title = 'EXTRA ERR ' + e.message; }
"""


def build_html(edge_action, with_extra):
    with io.open(APP, encoding="utf-8") as f:
        html = f.read()

    extra = EXTRA if with_extra else ""
    # 种子必须**同步**执行（不能在 DOMContentLoaded 里）：要抢在 App.init 之前
    # 把数据写进去，否则首次向导会照常弹出、糊在截图上。
    seed = """
<script>
(function () {
  try {
    localStorage.setItem('timemate.hideAddrHint', '1');   // 关掉顶部那条地址提示
    Store.load();
    Store.seed();                       // 内置示例数据（虚构）
    var t = U.today();
    var D = function (n) { return U.fmtYMD(U.addDays(t, n)) + 'T22:00'; };
    var DATES = [D(2), D(1), D(4), U.fmtYMD(U.addDays(t, 9))];
    %s
  } catch (e) { document.title = 'SEED ERR ' + e.message; }
})();
</script>
""" % extra

    # 动作延后一点执行：先清掉可能残留的浮层，再执行，最后截图
    action = """
<script>
document.addEventListener('DOMContentLoaded', function () {
  setTimeout(function () {
    document.querySelectorAll('.modal-root, .addrhint, .toast').forEach(function (e) { e.remove(); });
    try { %s } catch (e) { document.title = 'ACT ERR ' + e.message; }
  }, 350);
});
</script>
""" % edge_action
    return html.replace("</body>", seed + action + "\n</body>")


def shoot(edge, tmpdir, name, w, h, action, with_extra):
    html = build_html(action, with_extra)
    page = os.path.join(tmpdir, "_shot.html")
    with io.open(page, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    shot = os.path.join(OUT, name + ".png")
    if os.path.exists(shot):
        os.remove(shot)
    prof = os.path.join(tmpdir, "prof_" + name)
    cmd = [edge, "--headless=new", "--disable-gpu", "--no-first-run",
           "--user-data-dir=" + prof, "--virtual-time-budget=9000",
           "--window-size=%d,%d" % (w, h), "--screenshot=" + shot,
           "file:///" + page.replace("\\", "/")]
    subprocess.run(cmd, capture_output=True, timeout=120)
    for _ in range(40):
        if os.path.exists(shot):
            break
        time.sleep(0.5)
    return os.path.exists(shot)


def shoot_poster(edge, tmpdir, name, w, h, mode):
    """海报图：用示例数据画一张课表图片，铺满页面截图（标题用"同学"，不是真名）"""
    with io.open(APP, encoding="utf-8") as f:
        html = f.read()
    hook = """
<script>
(function () {
  try {
    localStorage.setItem('timemate.hideAddrHint', '1');
    Store.load(); Store.seed();          // 同步写入，抢在 App.init 之前
  } catch (e) { document.title = 'SEED ERR ' + e.message; }
})();
</script>
<script>
document.addEventListener('DOMContentLoaded', function () {
  setTimeout(function () {
    document.querySelectorAll('.modal-root, .addrhint, .toast').forEach(function (e) { e.remove(); });
    try {
      var s = Store.settings();
      var c = document.createElement('canvas');
      Poster.draw(c, {
        courses: Store.get().courses, periods: Store.periods(),
        days: [1,2,3,4,5], totalWeeks: s.totalWeeks, dark: %s,
        title: '我的课表', subtitle: (s.school || '示例大学') + ' · ' + s.totalWeeks + ' 周',
        footer: '时间按学校作息换算', watermark: 'TimeMate 生成'
      });
      document.body.innerHTML = '';
      document.body.style.cssText = 'margin:0;background:#fff';
      c.style.cssText = 'display:block;width:' + Math.round(c.width/2) + 'px;height:auto';
      document.body.appendChild(c);
    } catch (e) { document.title = 'POSTER ERR ' + e.message; }
  }, 350);
});
</script>
""" % ("true" if mode == "dark" else "false")
    page = os.path.join(tmpdir, "_poster_" + name + ".html")
    with io.open(page, "w", encoding="utf-8", newline="\n") as f:
        f.write(html.replace("</body>", hook + "\n</body>"))
    shot = os.path.join(OUT, name + ".png")
    if os.path.exists(shot):
        os.remove(shot)
    cmd = [edge, "--headless=new", "--disable-gpu", "--no-first-run",
           "--user-data-dir=" + os.path.join(tmpdir, "prof_" + name),
           "--virtual-time-budget=9000", "--window-size=%d,%d" % (w, h),
           "--screenshot=" + shot, "file:///" + page.replace("\\", "/")]
    subprocess.run(cmd, capture_output=True, timeout=120)
    for _ in range(40):
        if os.path.exists(shot):
            break
        time.sleep(0.5)
    return os.path.exists(shot)


def main():
    edge = find_edge()
    if not edge:
        print("  找不到 Edge/Chrome，无法生成截图")
        return 1
    if not os.path.isdir(OUT):
        os.makedirs(OUT)
    print("")
    print("重做文档截图（统一用内置示例数据，不含任何真实课表/姓名）")
    print("  ---------------------------------------------")
    ok = 0
    total = len(SHOTS) + len(POSTERS)
    with tempfile.TemporaryDirectory() as tmp:
        for name, w, h, action in SHOTS:
            with_extra = name in ("backup-nudge", "schedule-tasks", "exam-countdown",
                                  "jump-to-course", "course-editor-info")
            got = shoot(edge, tmp, name, w, h, action, with_extra)
            print("  %s %s (%dx%d)" % ("[ok]" if got else "[!!]", name, w, h))
            ok += 1 if got else 0
        for name, w, h, mode in POSTERS:
            got = shoot_poster(edge, tmp, name, w, h, mode)
            print("  %s %s (海报·%s)" % ("[ok]" if got else "[!!]", name, mode))
            ok += 1 if got else 0
    print("  ---------------------------------------------")
    print("  成功 %d / %d 张" % (ok, total))
    print("")
    return 0 if ok == total else 1


if __name__ == "__main__":
    sys.exit(main())
