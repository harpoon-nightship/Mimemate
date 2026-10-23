/* ==========================================================================
 * TimeMate · remind.js
 * 提醒引擎：上课提醒 / DDL 提醒 / 每日简报
 * 说明：纯前端应用只能在「页面处于打开状态」时提醒；关闭页面后不会响。
 *       如果需要真正的后台推送，必须配合服务端或原生 App。
 * 依赖：utils.js / store.js / ui.js
 * ========================================================================== */
var Remind = (function () {
  'use strict';

  var timer = null;
  var TICK = 30000;

  function granted() {
    return typeof Notification !== 'undefined' && Notification.permission === 'granted';
  }

  function supported() {
    return typeof Notification !== 'undefined';
  }

  function requestPermission() {
    if (!supported()) {
      Toast.show('当前浏览器/环境不支持系统通知，将只使用页面内提醒', 'warn', 3600);
      return Promise.resolve('unsupported');
    }
    if (Notification.permission === 'granted') return Promise.resolve('granted');
    return Notification.requestPermission();
  }

  function nowKey() {
    return U.dateKey(new Date());
  }

  function seen(key) {
    var n = Store.get().notified || {};
    return !!n[key];
  }

  function mark(key) {
    Store.update(function (st) {
      st.notified = st.notified || {};
      st.notified[key] = Date.now();
      // 清理 3 天前的记录，避免本地存储膨胀
      var cut = Date.now() - 3 * 86400000;
      Object.keys(st.notified).forEach(function (k) {
        if (st.notified[k] < cut) delete st.notified[k];
      });
    }, 'notify');
  }

  function deliver(key, title, body, level) {
    if (seen(key)) return false;
    mark(key);
    var hidden = document.hidden;
    if (hidden && granted()) {
      try {
        var n = new Notification(title, { body: body, tag: key, badge: undefined });
        n.onclick = function () { window.focus(); };
      } catch (e) {
        Toast.show(title + ' · ' + body, level || 'warn', 5000);
      }
    } else {
      Toast.show(title + ' · ' + body, level || 'warn', 5000);
      if (window.App && App.bumpBadge) App.bumpBadge();
    }
    return true;
  }

  /* ---------- 检查逻辑 ---------- */

  function checkClasses() {
    var s = Store.settings();
    var before = s.notify.classBefore;
    var now = new Date();
    for (var i = 0; i < 2; i++) {
      var date = U.addDays(U.today(), i);
      Store.coursesOn(date).forEach(function (c) {
        var r = Store.courseTimeRange(c, date);
        var diff = r.start - now;
        // 在提醒窗口内，且还没下课太久
        if (diff <= before * 60000 && diff > -5 * 60000) {
          var key = 'c|' + U.dateKey(date) + '|' + c.id;
          var mins = Math.max(0, Math.round(diff / 60000));
          deliver(key,
            (mins <= 0 ? '现在上课' : mins + ' 分钟后上课') + '：' + c.name,
            U.fmtHM(r.start) + '-' + U.fmtHM(r.end) + (c.location ? ' @ ' + c.location : '') +
            (i > 0 ? '（' + U.DAY_NAMES[(date.getDay() + 6) % 7] + '）' : ''),
            'info');
        }
      });
    }
  }

  function checkTasks() {
    var s = Store.settings();
    var before = s.notify.taskBefore;
    var now = new Date();
    Store.get().tasks.forEach(function (t) {
      if (t.done || !t.due) return;
      var due = U.parseDateTime(t.due);
      var diff = due - now;
      if (diff <= before * 60000 && diff > 0) {
        var key = 't|' + t.id + '|' + t.due;
        var mins = Math.round(diff / 60000);
        var when = mins < 60 ? mins + ' 分钟后' : (mins < 1440 ? Math.round(mins / 60) + ' 小时后' : Math.round(mins / 1440) + ' 天后');
        var c = Store.courseById(t.courseId);
        deliver(key, 'DDL 提醒：' + t.title,
          when + '截止（' + U.fmtDateTime(t.due) + '）' + (c ? ' · ' + c.name : ''), 'error');
      }
    });
  }

  function checkBriefing() {
    var s = Store.settings();
    if (!s.notify.dailyBriefing) return;
    var now = new Date();
    if (now.getHours() < 7 || now.getHours() > 11) return;
    var key = 'b|' + nowKey();
    if (seen(key)) return;
    var counts = Tasks.counts();
    var cls = Store.coursesOn(U.today()).length;
    deliver(key, '今天的安排',
      '第 ' + Store.currentWeek() + ' 周 · ' + cls + ' 节课 · ' + counts.open + ' 项待办' +
      (counts.overdue ? '（' + counts.overdue + ' 项逾期）' : ''), 'info');
  }

  function check() {
    var s = Store.settings();
    if (!s.notify.enabled) return;
    try { checkClasses(); } catch (e) { console.error(e); }
    try { checkTasks(); } catch (e) { console.error(e); }
    try { checkBriefing(); } catch (e) { console.error(e); }
  }

  function start() {
    stop();
    check();
    timer = setInterval(function () {
      if (!document.hidden) check();
      else if (granted()) check();
    }, TICK);
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function test() {
    requestPermission().then(function (p) {
      if (p === 'granted' || p === 'unsupported') {
        if (window.Notification && p === 'granted') {
          try { new Notification('TimeMate 测试提醒', { body: '如果你看到这条系统通知，说明浏览器通知可用。' }); } catch (e) {}
        }
        Toast.show('测试提醒已发送（页面内提示）', 'ok', 4000);
      } else {
        Toast.show('通知权限被拒绝，将只使用页面内提醒', 'warn', 4000);
      }
    });
  }

  return {
    start: start,
    stop: stop,
    check: check,
    test: test,
    requestPermission: requestPermission,
    granted: granted,
    supported: supported
  };
})();
