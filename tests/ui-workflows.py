"""Run with Python and Microsoft Edge to check TimeMate with synthetic browser data."""
import html
import json
import re
import runpy
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

root = Path(__file__).resolve().parents[1]
application = runpy.run_path(str(root / 'build.py'))['build_html']()
application = application.replace('__VERSION__', '2026.11.19+1').replace('__BUILT_AT__', '1795082400000')
content_policy = runpy.run_path(str(root / 'tools' / 'make-deploy.py'))['worker_content_security_policy']
edge = Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
if not edge.is_file():
    raise SystemExit('Microsoft Edge is required for the browser workflow tests.')

fixture = r"""
<script>
CloudConfig = {url:'https://fixture.supabase.co', sameOrigin:true};
const nativeFetch = window.fetch;
const policyViolations = [];
addEventListener('securitypolicyviolation', event => policyViolations.push(event.blockedURI));
Object.defineProperty(navigator, 'locks', { configurable:true, value:null });
const authFixture = {allowLogin:false, loginCalls:0, refreshCalls:0, writes:0, revision:1, payload:null, publishedBuild:1795082400001};
const otpFixture = {sent:[], verified:[], allowed:false};
window.fetch = (input, options) => {
  const url = new URL(input, location.href);
  const json = (value, status=200) => Promise.resolve({
    status, ok: status < 400, json: () => Promise.resolve(structuredClone(value))
  });
  const sessionData = () => ({
    user:{id:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', email:'fixture@example.com'},
    access_token:'fixture-access',refresh_token:'fixture-refresh',
    expires_at:Math.floor(Date.now()/1000)+3600
  });
  if (url.href.startsWith('https://timemate-nightship.top/version.json?')) {
    return json({version:'2026.11.19+1',builtAt:authFixture.publishedBuild});
  }
  if (url.origin !== location.origin) return Promise.reject(new Error('offline fixture'));
  if (url.pathname.endsWith('/auth/v1/token')) {
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      authFixture.refreshCalls++;
      return json({error_code:'refresh_token_not_found'}, 400);
    }
    authFixture.loginCalls++;
    if (!authFixture.allowLogin) return json({code:'invalid_credentials'}, 400);
    return json(sessionData());
  }
  if (url.pathname.endsWith('/auth/v1/otp')) {
    otpFixture.sent.push(JSON.parse(options.body));
    return otpFixture.allowed ? json({}) : json({error_code:'email_address_not_authorized'}, 400);
  }
  if (url.pathname.endsWith('/auth/v1/verify')) {
    const input = JSON.parse(options.body);
    otpFixture.verified.push(input);
    return input.email === 'fixture@example.com' && input.token === '024681' && input.type === 'email'
      ? json(sessionData()) : json({error_code:'otp_expired'}, 403);
  }
  if (url.pathname.endsWith('/timemate_cloud_state')) {
    if (!authFixture.payload) authFixture.payload = Store.cloudData();
    return json([{revision:authFixture.revision,payload:authFixture.payload}]);
  }
  if (url.pathname.endsWith('/timemate_save_state')) {
    authFixture.payload = JSON.parse(options.body).next_payload;
    authFixture.writes++;
    return json(++authFixture.revision);
  }
  if (url.pathname.endsWith('/auth/v1/logout')) return json(null, 204);
  return nativeFetch(input, options);
};
</script>
"""
body = r"""
<script>
addEventListener('DOMContentLoaded', function () {
  setTimeout(async function () {
    const checks = {};
    const id = 'fixture "A" & B';
    try {
      Store.useCloudAccount('browser-audit');
      Store.update(s => s.courses.push(Store.normalize({courses:[{id,name:'虚构课程'}]}).courses[0]), 'fixture');
      App.go('tasks');
      checks.courseIdExact = Array.from(document.querySelectorAll('[data-coursefilter] option')).some(el => el.value===id);
      const quick = document.querySelector('.quickadd__input');
      quick.value = '正在输入的待办';
      Store.recordCloudRevision(Store.cloudData(), 1);
      checks.draftAfterSync = document.querySelector('.quickadd__input') === quick && quick.value === '正在输入的待办';
      Store.update(s => {
        s.tasks = Store.normalize({tasks:[
          {id:'task-filter-overdue',title:'昨天到期',courseId:id,due:U.dateKey(U.addDays(U.today(), -1))+'T22:00'},
          {id:'task-filter-open',title:'无截止待办'},
          {id:'task-filter-done',title:'已交作业',done:true}
        ]}).tasks;
      }, 'fixture');
      const taskFilters = document.querySelector('[data-task-more]');
      checks.taskFiltersStartCompact = !taskFilters.open &&
        Array.from(document.querySelectorAll('.taskbar > .segmented [data-filter]'), b => b.dataset.filter).join(',') === 'open,today,overdue';
      document.querySelector('[data-filter="overdue"]').click();
      checks.overdueFilterKeepsDraft = document.querySelector('.quickadd__input') === quick &&
        quick.value === '正在输入的待办' && document.querySelector('[data-filter="overdue"]').getAttribute('aria-pressed') === 'true' &&
        document.querySelector('[data-id="task-filter-overdue"]') && !document.querySelector('[data-id="task-filter-open"]');
      document.querySelector('[data-task-more] summary').click();
      const courseFilter = document.querySelector('[data-coursefilter]');
      courseFilter.value = id;
      courseFilter.dispatchEvent(new Event('change', {bubbles:true}));
      checks.courseFilterUpdatesCounts = document.querySelector('[data-filter="open"] em')?.textContent === '1' &&
        !!document.querySelector('[data-clear-course]');
      document.querySelector('[data-clear-course]').click();
      document.querySelector('[data-filter="done"]').click();
      checks.completedFilterAccessible = !!document.querySelector('[data-id="task-filter-done"] [data-toggle][aria-pressed="true"]');
      quick.value = '联调快速新增';
      const taskCount = Store.get().tasks.length;
      quick.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',isComposing:true,bubbles:true}));
      checks.quickAddWaitsForComposition = Store.get().tasks.length === taskCount;
      quick.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
      checks.quickAddRevealsNewTask = Store.get().tasks.length === taskCount + 1 && quick.value === '' &&
        document.querySelector('[data-filter="open"]').getAttribute('aria-pressed') === 'true' &&
        Array.from(document.querySelectorAll('.task__title')).some(b => b.textContent === '联调快速新增');
      document.querySelector('[data-header-add]').click();
      checks.taskHeaderOpensEditor = !!document.querySelector('.modal-root.is-in [name=title]');
      Modal.closeAll();
      Store.update(s => {
        s.tasks = [{id:'today-focus-fixture',title:'首页截止提醒',due:U.dateKey(U.addDays(U.today(), 1))+'T22:00'}];
      }, 'fixture');
      App.go('today');
      const firstDeadline = document.querySelector('.today-focus [data-open-task="today-focus-fixture"]');
      checks.todayPrioritizesDeadlines = !!firstDeadline &&
        Boolean(firstDeadline.compareDocumentPosition(document.querySelector('.ledger-today')) & Node.DOCUMENT_POSITION_FOLLOWING);
      firstDeadline.click();
      checks.todayDeadlineOpensTask = document.querySelector('.modal-root.is-in [name=title]')?.value === '首页截止提醒';
      Modal.closeAll();
      checks.navigationAnnouncesCurrentPage = document.querySelector('.nav__item.is-on')?.getAttribute('aria-current') === 'page' &&
        document.querySelector('.tabbar__btn.is-on')?.getAttribute('aria-current') === 'page' &&
        document.querySelectorAll('[data-nav-host] .is-on').length === 2;
      const planningMonday = U.addDays(U.startOfWeek(U.today()), 7);
      const planningDate = U.dateKey(U.addDays(planningMonday, 1));
      Store.update(s => {
        s.settings.semesterStart = U.dateKey(planningMonday);
        s.settings.showWeekend = false;
        s.periods = [{index:1,start:'08:00',end:'09:00'},{index:2,start:'10:00',end:'11:00'},{index:3,start:'12:00',end:'13:00'}];
        s.courses = Store.normalize({courses:[{id:'week-course',name:'测试课程',day:2,startPeriod:2,span:1,weekExpr:'1'}]}).courses;
        s.tasks = [
          {id:'later-due',title:'晚一点交',due:planningDate+'T21:00'},
          {id:'earlier-due',title:'先交这份',due:planningDate+'T09:08'},
          {id:'done-due',title:'已经交了',due:planningDate+'T09:10',done:true},
        ];
        s.events = [
          {id:'event-overlap',title:'与课程重叠',date:planningDate,start:'09:30',end:'11:30'},
          {id:'event-after',title:'当天活动',date:planningDate,start:'11:45',end:'12:15'},
        ];
      }, 'fixture');
      App.go('schedule');
      const toolsMenu = document.querySelector('.schedule-tools');
      toolsMenu.querySelector('summary').click();
      checks.scheduleToolsOpen = toolsMenu.open && !!toolsMenu.querySelector('[data-school-import]');
      toolsMenu.querySelector('summary').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}));
      checks.scheduleToolsCloseWithEscape = !toolsMenu.open;
      document.querySelector('[data-plan-date="1"]').click();
      document.querySelector('[data-add-task-here]').click();
      checks.weekPlanAddsTaskOnSelectedDay = document.querySelector('.modal-root.is-in [name=due]')?.value === planningDate + 'T22:00';
      Modal.closeAll();
      checks.weekPlanOrdersDue = Array.from(document.querySelectorAll('[data-plan-task]'), el => el.dataset.planTask).join(',') === 'earlier-due,later-due';
      document.querySelector('[data-plan-task="earlier-due"]')?.click();
      checks.weekPlanOpensTask = document.querySelector('.modal-root.is-in [name=title]')?.value === '先交这份';
      Modal.closeAll();
      const slots = Array.from(document.querySelectorAll('[data-plan-slot]'));
      checks.weekPlanFindsGaps = slots.map(el => el.dataset.planSlot + '-' + el.dataset.end).join(',') === '08:00-09:30,12:15-13:00';
      slots[0]?.click();
      checks.weekPlanOpensEvent = document.querySelector('.modal-root.is-in [name=date]')?.value === planningDate &&
        document.querySelector('.modal-root.is-in [name=start]')?.value === '08:00' &&
        document.querySelector('.modal-root.is-in [name=end]')?.value === '09:30';
      Modal.closeAll();
      Store.update(s => { s.courses = []; }, 'fixture');
      checks.weekTasksWithoutCourses = !!document.querySelector('.weektasks [data-open-task="earlier-due"]') &&
        document.querySelector('[data-plan-date="1"]').getAttribute('aria-pressed') === 'true';
      Store.useCloudAccount(null);
      const navHosts = Array.from(document.querySelectorAll('[data-nav-host]'));
      checks.primaryNavigationOrder = navHosts.length === 2 && navHosts.every(host =>
        Array.from(host.querySelectorAll('[data-key]'), button => button.dataset.key).join(',') ===
          'today,schedule,tasks,planner,grades,review,ledger,settings');
      const visibleNav = navHosts.find(host => host.getClientRects().length);
      checks.directNavigationOpensPages = ['planner', 'grades', 'review', 'ledger'].every(key => {
        const button = visibleNav.querySelector('[data-key="' + key + '"]');
        button.click();
        return App.current === key && button.getAttribute('aria-current') === 'page' && !Modal.depth;
      });
      App.go('settings');
      const enclosure = name => document.querySelector('[data-settings-section="' + name + '"]');
      checks.settingsStartCompact = document.querySelectorAll('[data-settings-section]').length === 7 &&
        !document.querySelector('[data-settings-section][open]') &&
        document.querySelector('[data-cloud-sync]') === document.querySelector('[data-view]').firstElementChild;
      enclosure('semester').querySelector('summary').click();
      await new Promise(resolve => enclosure('semester').addEventListener('toggle', resolve, {once:true}));
      App.render();
      checks.settingsRetainOpenSection = enclosure('semester').open && !enclosure('backup').open;
      enclosure('backup').querySelector('summary').click();
      checks.backupIsReachable = enclosure('backup').open &&
        enclosure('backup').querySelector('[data-export]').checkVisibility() &&
        !enclosure('backup').querySelector('[data-clear]').closest('details').open;
      let form = document.querySelector('[data-cloud-login]');
      checks.hasCloudLogin = !!form;
      checks.emailCodeDefault = !!form.querySelector('[data-cloud-send-code]') && !form.elements.password;
      form.querySelector('[data-cloud-auth-mode]').click();
      form = document.querySelector('[data-cloud-login]');
      const loginStatus = () => document.querySelector('[data-cloud-status]');
      form.elements.email.value = 'fixture';
      form.requestSubmit();
      checks.invalidEmailExplained = loginStatus().textContent.includes('有效的邮箱') &&
        form.elements.email.getAttribute('aria-invalid') === 'true' &&
        document.activeElement === form.elements.email;
      form.elements.email.value = 'fixture@example.com';
      form.requestSubmit();
      checks.emptyPasswordExplained = loginStatus().textContent === '请输入密码。' &&
        form.elements.password.getAttribute('aria-invalid') === 'true' &&
        document.activeElement === form.elements.password && authFixture.loginCalls === 0;
      form.elements.password.value = 'fake-password';
      form.elements.password.dispatchEvent(new Event('input',{bubbles:true}));
      checks.fieldErrorClearsOnEdit = !loginStatus().textContent && !form.elements.password.hasAttribute('aria-invalid');
      form.requestSubmit();
      await new Promise(resolve => setTimeout(resolve, 50));
      form = document.querySelector('[data-cloud-login]');
      checks.emailRetained = form.elements.email.value === 'fixture@example.com';
      checks.passwordCleared = form.elements.password.value === '';
      checks.credentialsErrorExplained = authFixture.loginCalls === 1 &&
        form.contains(loginStatus()) && loginStatus().classList.contains('cloud-sync__status--error') &&
        loginStatus().textContent.includes('邮箱或密码错误') &&
        document.activeElement === form.elements.password;
      App.go('today');
      location.hash = 'settings';
      await new Promise(resolve => setTimeout(resolve, 50));
      checks.settingsHashNavigation = !!document.querySelector('[data-cloud-login]');

      const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
      Modal.closeAll();
      Settings.importText(JSON.stringify({tasks:[{id:'fixture-backup',title:'备份中的待办'}]}));
      const confirmRestore = () => document.querySelector('.modal-root.is-in .btn--danger').click();
      Store.update(s => s.tasks.push({id:'fixture-arrived',title:'预览后新增的待办'}), 'task:new');
      confirmRestore();
      await pause(30);
      checks.staleRestoreBlocked = !!Store.taskById('fixture-arrived') && !Store.taskById('fixture-backup');
      Settings.importText(JSON.stringify({tasks:[{id:'fixture-backup',title:'备份中的待办'}]}));
      Store.markBackedUp();
      confirmRestore();
      await pause(30);
      checks.metadataAllowsRestore = !!Store.taskById('fixture-backup') && !Store.taskById('fixture-arrived');

      const lesson = Importer.parseInput('数学 示例教师 示例教室 周一 1-2节 1-4周');
      Importer.openPreview(lesson);
      const openCourseConfirmation = () => document.querySelector('.modal-root .modal__foot .btn--danger-ghost').click();
      openCourseConfirmation();
      Store.update(s => s.courses.push(Store.normalize({courses:[{id:'course-arrived',name:'远端课程'}]}).courses[0]), 'fixture');
      confirmRestore();
      await pause(30);
      checks.staleCourseReplaceBlocked = Store.get().courses[0].id === 'course-arrived';
      openCourseConfirmation();
      confirmRestore();
      await pause(30);
      checks.courseReplaceBackedUp = Store.get().courses[0].name === lesson.courses[0].name &&
        Store.snapshotInfo().courses === 1 && Store.snapshotInfo().reason === '覆盖导入课表前';

      App.go('settings');
      document.querySelector('[data-restore-snap]').click();
      const recoveryKey = Store.KEY + '.snapshot';
      const recovery = JSON.parse(localStorage.getItem(recoveryKey));
      recovery.data.courses[0].name = '另一标签页更新的恢复点';
      localStorage.setItem(recoveryKey, JSON.stringify(recovery));
      document.querySelector('.modal-root.is-in .btn--primary').click();
      await pause(30);
      checks.changedRecoveryBlocked = Store.get().courses[0].name === lesson.courses[0].name;
      document.querySelector('[data-clear]').click();
      Store.update(s => s.tasks.push({id:'fixture-before-clear',title:'清空确认后新增的待办'}), 'task:new');
      confirmRestore();
      await pause(30);
      checks.staleClearBlocked = !!Store.taskById('fixture-before-clear');

      const checkRelease = async () => {
        document.querySelector('[data-check-update]').click();
        await pause(30);
        return document.querySelector('[data-update-result]').textContent;
      };
      checks.detectsSameVersionBuild = (await checkRelease()).includes('同版本有更新构建');
      authFixture.publishedBuild = 1795082399999;
      checks.suppressesOlderBuild = (await checkRelease()).includes('构建时间晚于线上');

      const waitFor = async condition => {
        for (let attempt = 0; attempt < 25 && !condition(); attempt++) await pause(100);
      };
      const submit = () => {
        const login = document.querySelector('[data-cloud-login]');
        login.elements.email.value = 'fixture@example.com';
        login.elements.password.value = 'fake-password';
        login.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
      };
      authFixture.allowLogin = true;
      submit();
      await pause(50);
      const initialWrites = authFixture.writes;
      checks.exampleProtected = CloudSync.signedIn() && !document.querySelector('[data-seed]');
      Object.defineProperty(navigator, 'onLine', { configurable:true, value:false });
      Store.update(s => s.tasks.push({id:'fixture-offline',title:'离线待办'}), 'task:new');
      document.querySelector('[data-cloud-now]').click();
      await pause(50);
      checks.offlinePreserved = authFixture.writes===initialWrites && Store.taskById('fixture-offline') &&
        document.querySelector('[data-cloud-status]').textContent.includes('当前离线');
      Object.defineProperty(navigator, 'onLine', { configurable:true, value:true });
      dispatchEvent(new Event('online'));
      await waitFor(() => authFixture.writes>initialWrites &&
        document.querySelector('[data-cloud-status]').textContent.includes('已同步'));
      checks.reconnectUploaded = authFixture.writes===initialWrites+1 && authFixture.payload.tasks.some(t=>t.id==='fixture-offline');
      const reconnectStatus = document.querySelector('[data-cloud-status]').textContent;
      const authKey = 'timemate.auth.v1.https://fixture.supabase.co';
      const saved = JSON.parse(localStorage.getItem(authKey));
      saved.expires_at = 0;
      localStorage.setItem(authKey, JSON.stringify(saved));
      document.querySelector('[data-cloud-now]').click();
      await waitFor(() => document.querySelector('[data-cloud-status]').textContent.includes('登录已过期'));
      checks.expiredExplained = authFixture.refreshCalls===1 &&
        document.querySelector('[data-cloud-status]').textContent.includes('登录已过期') &&
        document.querySelector('[data-cloud-logout]').textContent==='重新登录';
      Store.update(s => s.tasks.push({id:'fixture-not-yet-sent',title:'待同步'}), 'task:new');
      await pause(1200);
      checks.expiredPaused = authFixture.refreshCalls===1 && authFixture.writes===initialWrites+1;
      document.querySelector('[data-cloud-logout]').click();
      checks.reloginEmailRetained = document.querySelector('[data-cloud-login]').elements.email.value==='fixture@example.com';
      submit();
      await waitFor(() => authFixture.writes>initialWrites+1 &&
        document.querySelector('[data-cloud-status]').textContent.includes('已同步'));
      checks.reloginResumed = authFixture.writes===initialWrites+2 && authFixture.payload.tasks.some(t=>t.id==='fixture-not-yet-sent');
      checks.syncDiagnostics = {initialWrites, writes:authFixture.writes, refreshCalls:authFixture.refreshCalls, reconnectStatus,
        status:document.querySelector('[data-cloud-status]')?.textContent};
      Store.snapshotSave('测试只存在于本机的恢复点');
      const accountKey = Store.KEY;
      const accountRecoveryKey = accountKey + '.snapshot';
      const accountRecovery = JSON.parse(localStorage.getItem(accountRecoveryKey));
      accountRecovery.data.tasks = accountRecovery.data.tasks.filter(task => task.id !== 'fixture-not-yet-sent');
      accountRecovery.data.tasks.push({id:'fixture-recovery-only',title:'只在恢复点中的待办'});
      localStorage.setItem(accountRecoveryKey, JSON.stringify(accountRecovery));
      document.querySelector('[data-cloud-forget]').click();
      checks.recoveryRequiresBackup = document.querySelector('.modal-root.is-in .modal__title').textContent.includes('先保存');
      const NativeBlob = window.Blob;
      const nativeLinkClick = HTMLAnchorElement.prototype.click;
      let backupText;
      window.Blob = class extends NativeBlob {
        constructor(parts, options) {
          super(parts, options);
          if (options?.type?.startsWith('application/json')) backupText = parts.join('');
        }
      };
      HTMLAnchorElement.prototype.click = function () {
        if (!this.download || !this.href.startsWith('blob:')) nativeLinkClick.call(this);
      };
      document.querySelector('.modal-root.is-in .btn--primary').click();
      window.Blob = NativeBlob;
      HTMLAnchorElement.prototype.click = nativeLinkClick;
      const archived = JSON.parse(backupText);
      checks.recoveryExportedWithoutSyncMetadata = archived.recovery.data.tasks.some(task => task.id === 'fixture-recovery-only') &&
        !archived.data.tasks.some(task => task.id === 'fixture-recovery-only') &&
        !('cloudBase' in archived.recovery.data) && !('ledgerSync' in archived.recovery.data);
      confirmRestore();
      await pause(50);
      checks.clearsDeviceWithoutChangingCloud = !CloudSync.signedIn() && localStorage.getItem(accountKey) === null &&
        localStorage.getItem(accountRecoveryKey) === null && authFixture.payload.tasks.some(task => task.id === 'fixture-not-yet-sent');
      Settings.importText(backupText);
      document.querySelector('.modal-root.is-in [data-btn="1"]').click();
      confirmRestore();
      await pause(30);
      checks.recoveryRestoredFromBundle = !!Store.taskById('fixture-recovery-only');

      submit();
      await waitFor(() => CloudSync.signedIn() && Store.taskById('fixture-not-yet-sent') &&
        document.querySelector('[data-cloud-status]').textContent.includes('已同步'));
      const signedInBeforePageRestore = CloudSync.signedIn() && !!Store.taskById('fixture-not-yet-sent');
      localStorage.removeItem(authKey);
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted:true }));
      checks.restoredPageChecksSession = signedInBeforePageRestore && !CloudSync.signedIn() && !Store.taskById('fixture-not-yet-sent');
      submit();
      await waitFor(() => CloudSync.signedIn() && Store.taskById('fixture-not-yet-sent') &&
        document.querySelector('[data-cloud-status]').textContent.includes('已同步'));
      const signedInBeforeStorageReset = CloudSync.signedIn() && !!Store.taskById('fixture-not-yet-sent');
      localStorage.clear();
      dispatchEvent(new StorageEvent('storage', { key:null }));
      checks.storageResetSignsOut = signedInBeforeStorageReset && !CloudSync.signedIn() &&
        !Store.taskById('fixture-not-yet-sent') && !Store.taskById('fixture-recovery-only') &&
        !!document.querySelector('[data-cloud-login]');
      document.querySelector('[data-cloud-auth-mode]').click();
      const submitCodeForm = (field, value) => {
        const codeForm = document.querySelector('[data-cloud-login]');
        codeForm.elements[field].value = value;
        codeForm.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
      };
      submitCodeForm('email', 'fixture@example.com');
      await pause(30);
      checks.restrictedEmailExplained = !CloudSync.signedIn() &&
        document.querySelector('[data-cloud-status]').textContent.includes('暂未向该邮箱开放');

      otpFixture.allowed = true;
      submitCodeForm('email', 'typo@example.com');
      await pause(30);
      document.querySelector('[data-cloud-change-email]').click();
      const emailField = document.querySelector('[data-cloud-login] [name=email]');
      const sendButton = document.querySelector('[data-cloud-send-code]');
      emailField.value = 'TYPO@example.com';
      emailField.dispatchEvent(new Event('input',{bubbles:true}));
      checks.sameAddressStillCoolingDown = sendButton.disabled;
      emailField.value = 'fixture@example.com';
      emailField.dispatchEvent(new Event('input',{bubbles:true}));
      checks.correctedAddressCanSend = !sendButton.disabled;

      submitCodeForm('email', 'fixture@example.com');
      await pause(30);
      const challenge = document.querySelector('[data-cloud-login]');
      checks.otpSentWithNoPassword = !!challenge.elements.code &&
        !challenge.elements.password && challenge.textContent.includes('fixture@example.com') &&
        Object.keys(otpFixture.sent.at(-1)).sort().join(',') === 'create_user,email' && otpFixture.sent.at(-1).create_user;
      checks.otpResendWaits = challenge.querySelector('[data-cloud-send-code]').disabled;
      const resend = challenge.querySelector('[data-cloud-send-code]');
      const displayedSeconds = Number.parseInt(resend.textContent, 10);
      await pause(1100);
      checks.otpCountdownAdvances = displayedSeconds > 0 &&
        Number.parseInt(resend.textContent, 10) < displayedSeconds;
      submitCodeForm('code', '123');
      checks.otpRejectsIncompleteCode = otpFixture.verified.length === 0 &&
        document.querySelector('[data-cloud-status]').textContent.includes('6 位');
      submitCodeForm('code', '654321');
      await pause(30);
      checks.otpRetryUsesSameEmail = !CloudSync.signedIn() &&
        document.querySelector('[data-cloud-status]').textContent.includes('错误或已失效') &&
        document.querySelector('[data-cloud-login]').textContent.includes('fixture@example.com');
      document.querySelector('[data-cloud-change-email]').click();
      const existingCode = document.querySelector('[data-cloud-use-code]');
      const recipient = document.querySelector('[data-cloud-login] [name=email]');
      const requestsBeforeExistingCode = otpFixture.sent.length;
      recipient.value = '';
      existingCode.click();
      checks.existingCodeRequiresEmail = !document.querySelector('[data-cloud-login] [name=code]');
      recipient.value = 'fixture@example.com';
      existingCode.click();
      checks.existingCodeSkipsSending = !!document.querySelector('[data-cloud-login] [name=code]') &&
        otpFixture.sent.length === requestsBeforeExistingCode;
      submitCodeForm('code', '０２４ ６８１');
      await waitFor(() => CloudSync.signedIn() && Store.taskById('fixture-not-yet-sent') &&
        document.querySelector('[data-cloud-status]').textContent.includes('已同步'));
      checks.otpLoadsExistingData = CloudSync.signedIn() && !!Store.taskById('fixture-not-yet-sent') &&
        otpFixture.verified.at(-1).token === '024681';
      checks.otpNotStored = Object.keys(localStorage).every(key => !localStorage.getItem(key).includes('024681'));
      App.go('ledger');
      const billRows = [
        ['交易时间','交易类型','交易对方','收/支','金额（元）','当前状态','交易单号'],
        ['2026-12-02 12:00:00','商户消费','"虚构, 店铺"','支出','¥12.35','支付成功','12345678901234567890'],
        ['2026-12-01 12:00:00','转账','虚构备注','收入','20.00','已收钱','12345678901234567891'],
        ['2026-12-02 12:00:00','商户消费','虚构店铺','支出','12.35','支付成功','12345678901234567890'],
        ['2026-12-02 12:00:00','退款','虚构店铺','收入','12.35','支付成功','12345678901234567892'],
        ['2026-12-02 12:00:00','商户消费','虚构店铺','支出','12.35','待支付','12345678901234567893'],
      ];
      const billPreview = () => document.querySelector('.modal-root.is-in .modal__title')?.textContent === '确认微信账单';
      const openBill = () => {
        document.querySelector('[data-ledger-import]').click();
        return document.querySelector('.modal-root.is-in');
      };
      const beforeBill = Store.ledger().length;
      const importer = openBill();
      const billFile = new DataTransfer();
      billFile.items.add(new File(['\uFEFF微信支付账单明细\r\n' + billRows.map(row => row.join(',')).join('\r\n')],
        'test-bill.csv', {type:'text/csv'}));
      importer.querySelector('input').files = billFile.files;
      importer.querySelector('.btn--primary').click();
      await waitFor(billPreview);
      const billBody = document.querySelector('.modal-root.is-in');
      checks.weChatBillPreviewsWithoutSaving = billPreview() &&
        Store.ledger().length === beforeBill && billBody.textContent.includes('重复 1 笔，跳过 2 笔');
      billBody.querySelector('.btn--primary').click();
      checks.weChatBillSavesMinimalEntries = Store.ledger().length === beforeBill + 2 &&
        Store.ledger().some(entry => entry.amountCents === 1235 && entry.type === 'expense' && /^wxpay-[a-f0-9]{64}$/.test(entry.id)) &&
        Store.ledger().some(entry => entry.amountCents === 2000 && entry.type === 'income') &&
        !/1234567890123456789|虚构备注/.test(JSON.stringify(Store.ledger()));
      const repeated = openBill();
      repeated.querySelector('textarea').value = billRows.map(row => row.join('\t')).join('\n');
      repeated.querySelector('.btn--primary').click();
      await waitFor(billPreview);
      checks.weChatBillSkipsPreviouslyImported = billPreview() &&
        !document.querySelector('.modal-root.is-in .btn--primary') && Store.ledger().length === beforeBill + 2;
      Modal.closeAll();
      Store.update(s => { s.settings.theme = 'light'; }, 'fixture');
      App.applyTheme();
      document.querySelector('[data-theme-toggle]').click();
      const themeToDark = document.documentElement.dataset.theme === 'dark' &&
        Store.settings().theme === 'dark';
      document.querySelector('[data-theme-toggle]').click();
      const themeToLight = document.documentElement.dataset.theme === 'light' &&
        Store.settings().theme === 'light';
      Store.update(s => { s.settings.theme = 'auto'; }, 'fixture');
      App.applyTheme();
      checks.themeToggleSwitchesAndPersists = themeToDark && themeToLight &&
        Store.settings().theme === 'auto';
      checks.sidebarGroupedAndSvgIcons =
        document.querySelectorAll('[data-nav-host="side"] .nav__svg').length === 8 &&
        document.querySelectorAll('[data-nav-host="tab"] .nav__svg').length === 8 &&
        Array.from(document.querySelectorAll('[data-nav-host="side"] .nav__group'),
          el => el.textContent.trim()).join(',') === '日程,记录';
      App.go('today');
      checks.todayBentoAndPulseVisible =
        !!document.querySelector('.today-focus') &&
        !!document.querySelector('.today-bento') &&
        !!document.querySelector('.today-pulse') &&
        !!document.querySelector('[data-today-ledger-total="expense"]') &&
        document.querySelectorAll('.today__kpi').length === 3;
      Store.update(s => {
        s.grades = [{ id:'grade-zero-credit', name:'零学分课程', credit:0, score:null, level:'', note:'', at:Date.now() }];
      }, 'fixture');
      App.go('grades');
      const zeroCreditGuard = !!document.querySelector('.grades-top') &&
        !document.querySelector('[data-view]').textContent.includes('全部 0 学分');
      Store.update(s => {
        s.grades = [
          { id:'grade-high', name:'高分课程', credit:3, score:95, level:'', note:'', at:Date.now() },
          { id:'grade-mid', name:'中分课程', credit:2, score:84, level:'', note:'', at:Date.now() },
          { id:'grade-low', name:'低分课程', credit:2, score:55, level:'', note:'', at:Date.now() },
        ];
      }, 'fixture');
      const gradeTiers = !!document.querySelector('.grow__score.is-high') &&
        !!document.querySelector('.grow__score.is-mid') &&
        !!document.querySelector('.grow__score.is-low');
      Store.update(s => { s.grades = []; }, 'fixture');
      checks.gradesZeroCreditGuardAndTiers = zeroCreditGuard && gradeTiers;
      App.go('review');
      const reviewLayout = !!document.querySelector('.revpage-grid') &&
        !!document.querySelector('.revpage__main') &&
        !!document.querySelector('.revpage__side') &&
        !!document.querySelector('.revform');
      const todayReviewKey = U.dateKey(U.today());
      const jumpCell = Array.from(document.querySelectorAll('.rcal__grid [data-rev-jump]'))
        .find(el => !el.disabled && el.dataset.revJump !== todayReviewKey && !el.classList.contains('is-on'));
      if (jumpCell) jumpCell.click();
      const reviewAfterJump = !!jumpCell && !!document.querySelector('.revform') &&
        document.querySelector('.revform').textContent.includes(jumpCell.dataset.revJump);
      const energyFour = document.querySelector('.revform [data-rate="energy"][data-val="4"]');
      if (energyFour) {
        energyFour.click();
        energyFour.click();
      }
      const ratingCleared = !!energyFour &&
        energyFour.closest('.rate').querySelector('.rate__val').textContent === '未评';
      checks.reviewGridAndCalendarJump = reviewLayout && reviewAfterJump && ratingCleared;
      App.go('settings');
      checks.settingsGroupedSections =
        !!document.querySelector('.settings-group') &&
        document.querySelectorAll('.settings-group > [data-settings-section]').length === 7;
      App.go('ledger');
      const billTsv = [
        ['交易时间','交易类型','交易对方','商品','收/支','金额（元）','当前状态','交易单号','备注'],
        ['2026-12-02 12:00:00','商户消费','二饭堂','午餐','支出','18.50','支付成功','51000000000000000001','绝密隐私备注888'],
        ['2026-12-02 12:05:00','商户消费','羊城通地铁','出行','支出','6.00','支付成功','51000000000000000002','绝密隐私备注888'],
        ['2026-12-02 12:10:00','商户消费','某小店','纸巾','支出','9.90','支付成功','51000000000000000003','绝密隐私备注888'],
      ].map(row => row.join('\t')).join('\n');
      const beforeAutoBill = Store.ledger().length;
      const autoBillModal = openBill();
      autoBillModal.querySelector('textarea').value = billTsv;
      autoBillModal.querySelector('.btn--primary').click();
      await waitFor(() => !!document.querySelector('.modal-root.is-in [data-bill-cats]'));
      const autoModal = document.querySelector('.modal-root.is-in');
      const autoCat0 = autoModal.querySelector('[data-bill-cat="0"]');
      const autoCat1 = autoModal.querySelector('[data-bill-cat="1"]');
      const autoCatsInitial = autoCat0?.value === '餐饮' && autoCat1?.value === '交通';
      autoCat1.value = '日用';
      autoCat1.dispatchEvent(new Event('change', {bubbles:true}));
      const autoSkipPick = autoModal.querySelector('[data-bill-pick="2"]');
      autoSkipPick.checked = false;
      autoSkipPick.dispatchEvent(new Event('change', {bubbles:true}));
      autoModal.querySelector('.btn--primary').click();
      const autoLedger = Store.ledger();
      const lunchEntry = autoLedger.find(entry => entry.amountCents === 1850);
      const subwayEntry = autoLedger.find(entry => entry.amountCents === 600);
      checks.weChatBillAutoClassifiesAndAllowsEdit = autoCatsInitial &&
        autoLedger.length === beforeAutoBill + 2 &&
        lunchEntry?.category === '餐饮' && lunchEntry?.note === '微信账单' &&
        subwayEntry?.category === '日用' && subwayEntry?.note === '微信账单' &&
        !JSON.stringify(autoLedger).includes('绝密隐私备注888') &&
        !JSON.stringify(autoLedger).includes('51000000000000000001');
      Modal.closeAll();
      const sheetRows = [
        ['交易时间','交易类型','收/支','金额(元)','当前状态','交易单号','交易对方','商品','备注'],
        ['2026-12-02 12:00:00','商户消费','支出','32.50','支付成功','52000000000000000001','星巴克123456789012','拿铁','绝密xlsx备注777'],
      ];
      const excelCol = index => String.fromCharCode(65 + index);
      const xlsxSheetXml = '<worksheet><sheetData>' + sheetRows.map((row, r) =>
        '<row r="' + (r + 1) + '">' + row.map((value, c) =>
          '<c r="' + excelCol(c) + (r + 1) + '" t="inlineStr"><is><t>' + value + '</t></is></c>').join('') +
        '</row>').join('') + '</sheetData></worksheet>';
      const zipBytes = (() => {
        const enc = new TextEncoder();
        const nameBytes = enc.encode('xl/worksheets/sheet1.xml');
        const dataBytes = enc.encode(xlsxSheetXml);
        const local = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, 0, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, dataBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);
        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint32(20, dataBytes.length, true);
        cv.setUint32(24, dataBytes.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, 0, true);
        central.set(nameBytes, 46);
        const centralOffset = local.length + dataBytes.length;
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(8, 1, true);
        ev.setUint16(10, 1, true);
        ev.setUint32(12, central.length, true);
        ev.setUint32(16, centralOffset, true);
        const out = new Uint8Array(centralOffset + central.length + eocd.length);
        out.set(local, 0);
        out.set(dataBytes, local.length);
        out.set(central, centralOffset);
        out.set(eocd, centralOffset + central.length);
        return out;
      })();
      const beforeXlsxBill = Store.ledger().length;
      const xlsxModal = openBill();
      const xlsxTransfer = new DataTransfer();
      xlsxTransfer.items.add(new File([zipBytes], 'wechat-bill.xlsx',
        {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      xlsxModal.querySelector('input[type="file"]').files = xlsxTransfer.files;
      xlsxModal.querySelector('.btn--primary').click();
      await waitFor(() => !!document.querySelector('.modal-root.is-in [data-bill-cats]'));
      const xlsxPreview = document.querySelector('.modal-root.is-in');
      const keepMerchantBox = xlsxPreview.querySelector('[data-bill-keep-merchant]');
      keepMerchantBox.checked = true;
      keepMerchantBox.dispatchEvent(new Event('change', {bubbles:true}));
      xlsxPreview.querySelector('.btn--primary').click();
      const xlsxLedger = Store.ledger();
      const latteEntry = xlsxLedger.find(entry => entry.amountCents === 3250);
      checks.weChatBillXlsxFileImports = xlsxLedger.length === beforeXlsxBill + 1 &&
        latteEntry?.category === '餐饮' && latteEntry?.note === '星巴克' &&
        !JSON.stringify(xlsxLedger).includes('绝密xlsx备注777') &&
        !JSON.stringify(xlsxLedger).includes('52000000000000000001');
      Modal.closeAll();
      App.go('ledger');
      document.querySelector('[data-ledger-add="expense"]').click();
      const beforeQuick = Store.ledger().length;
      const quickModal = document.querySelector('.modal-root.is-in');
      quickModal.querySelector('[data-ledger-quick-input]').value = '微信支付付款 26.80元 美团外卖';
      quickModal.querySelector('[data-ledger-quick-apply]').click();
      checks.ledgerQuickTextPrefillsEditor =
        quickModal.querySelector('[name="amount"]')?.value === '26.80' &&
        quickModal.querySelector('[name="type"]')?.value === 'expense' &&
        quickModal.querySelector('[name="category"]')?.value === '餐饮' &&
        quickModal.querySelector('[name="note"]')?.value === '美团外卖' &&
        Store.ledger().length === beforeQuick;
      Modal.closeAll();
      const beforeRoute = Store.ledger().length;
      location.hash = '#ledger?quick=income&amount=500&note=' + encodeURIComponent('国家奖学金');
      await pause(60);
      await waitFor(() => !!document.querySelector('.modal-root.is-in [name="type"]'));
      const routeModal = document.querySelector('.modal-root.is-in');
      checks.ledgerShortcutRoutePrefillsWithoutSaving =
        !!routeModal &&
        routeModal.querySelector('[name="type"]')?.value === 'income' &&
        routeModal.querySelector('[name="amount"]')?.value === '500.00' &&
        routeModal.querySelector('[name="category"]')?.value === '奖学金' &&
        routeModal.querySelector('[name="note"]')?.value === '国家奖学金' &&
        Store.ledger().length === beforeRoute &&
        location.hash === '#ledger';
      Modal.closeAll();
      App.go('ledger');
      document.querySelector('[data-ledger-shortcut]').click();
      const shortcutModal = document.querySelector('.modal-root.is-in');
      const shortcutGuideVisible = !!shortcutModal?.querySelector('.shortcut-card') &&
        !!shortcutModal?.querySelector('[data-shortcut-url]');
      shortcutModal.querySelector('[data-shortcut-input]').value = '奶茶 15.5';
      shortcutModal.querySelector('[data-shortcut-go]').click();
      const shortcutConfirm = document.querySelector('.modal-root.is-in');
      checks.ledgerShortcutGuideModalWorks = shortcutGuideVisible &&
        shortcutConfirm?.querySelector('[name="amount"]')?.value === '15.50' &&
        shortcutConfirm?.querySelector('[name="category"]')?.value === '餐饮';
      Modal.closeAll();
      checks.scriptPolicyEnforced = !window.policyCanaryLoaded &&
        policyViolations.includes(location.origin + '/canary.js');
      const views = ['today','schedule','tasks','planner','grades','review','settings','ledger'];
      checks.width = document.documentElement.clientWidth;
      checks.views = {};
      for (const theme of ['light','dark']) {
        document.documentElement.dataset.theme = theme;
        checks.views[theme] = {};
        for (const name of views) {
          App.go(name);
          const view = document.querySelector('[data-view]');
          checks.views[theme][name] = {
            horizontalOverflow: Math.max(0, view.scrollWidth - view.clientWidth),
            error: Boolean(view.querySelector('[data-render-retry]')) || view.textContent.includes('页面出错了')
          };
        }
      }
    } catch (error) {
      checks.error = String(error);
    }
    const result = document.createElement('pre');
    result.id='timemate-result';
    result.textContent=JSON.stringify(checks);
    document.body.append(result);
    parent.document.querySelector('#results').textContent=result.textContent;
  }, 420);
});
</script>
"""
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        policy = None
        if self.path.startswith('/frame'):
            page = application.replace('<!-- CloudDemoConfig -->', fixture).replace('</body>', body+'<script src="/canary.js"></script></body>')
            policy = content_policy(page).replace("frame-ancestors 'none'", "frame-ancestors 'self'")
        elif self.path == '/canary.js':
            page = 'window.policyCanaryLoaded = true;'
        elif self.path.removeprefix('/').isdigit():
            width = int(self.path.split('/')[-1])
            page = f'<html><body><pre id="results"></pre><iframe src="/frame#settings" width="{width}" height="780"></iframe></body></html>'
        else:
            self.send_error(404)
            return
        payload = page.encode()
        self.send_response(200)
        self.send_header('Content-Type','application/javascript' if self.path == '/canary.js' else 'text/html; charset=utf-8')
        if policy:
            self.send_header('Content-Security-Policy', policy)
        self.send_header('Content-Length',str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, *args):
        pass

with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server, tempfile.TemporaryDirectory(prefix='timemate-edge-audit-') as temp:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    for width in (360, 412, 1200):
        target = f'http://127.0.0.1:{server.server_port}/{width}'
        args = [str(edge),'--headless=new','--disable-gpu','--no-first-run','--no-proxy-server',
                '--disable-background-networking',f'--user-data-dir={Path(temp)/str(width)}',
                '--window-size=1400,960','--virtual-time-budget=11000','--dump-dom',target]
        result = subprocess.run(args,capture_output=True, timeout=55)
        marker = re.search(r'<pre id="results">(.*?)</pre>',result.stdout.decode('utf-8',errors='replace'),re.S)
        if not marker or not marker[1]:
            raise RuntimeError(f'Headless UI test did not finish (viewport {width}, exit {result.returncode})')
        checks = json.loads(html.unescape(marker[1]))
        expected = (
            'courseIdExact', 'draftAfterSync', 'hasCloudLogin',
            'taskFiltersStartCompact', 'overdueFilterKeepsDraft', 'courseFilterUpdatesCounts',
            'completedFilterAccessible', 'quickAddWaitsForComposition', 'quickAddRevealsNewTask', 'taskHeaderOpensEditor',
            'weekPlanOrdersDue', 'weekPlanFindsGaps', 'weekPlanOpensTask', 'weekPlanOpensEvent', 'weekTasksWithoutCourses',
            'scheduleToolsOpen', 'scheduleToolsCloseWithEscape',
            'weekPlanAddsTaskOnSelectedDay',
            'todayPrioritizesDeadlines', 'todayDeadlineOpensTask', 'navigationAnnouncesCurrentPage',
            'primaryNavigationOrder', 'directNavigationOpensPages',
            'settingsStartCompact', 'settingsRetainOpenSection', 'backupIsReachable',
            'invalidEmailExplained', 'emptyPasswordExplained', 'fieldErrorClearsOnEdit',
            'credentialsErrorExplained', 'emailRetained', 'passwordCleared', 'settingsHashNavigation',
            'staleRestoreBlocked', 'metadataAllowsRestore', 'staleCourseReplaceBlocked', 'courseReplaceBackedUp',
            'changedRecoveryBlocked', 'staleClearBlocked',
            'detectsSameVersionBuild', 'suppressesOlderBuild',
            'exampleProtected', 'offlinePreserved', 'reconnectUploaded', 'expiredExplained',
            'expiredPaused', 'reloginEmailRetained', 'reloginResumed',
            'recoveryRequiresBackup', 'storageResetSignsOut',
            'recoveryExportedWithoutSyncMetadata', 'clearsDeviceWithoutChangingCloud',
            'recoveryRestoredFromBundle', 'restoredPageChecksSession', 'scriptPolicyEnforced',
            'emailCodeDefault', 'restrictedEmailExplained', 'otpSentWithNoPassword', 'otpResendWaits',
            'sameAddressStillCoolingDown', 'correctedAddressCanSend', 'otpCountdownAdvances',
            'existingCodeRequiresEmail', 'existingCodeSkipsSending',
            'otpRejectsIncompleteCode', 'otpRetryUsesSameEmail', 'otpLoadsExistingData', 'otpNotStored',
            'weChatBillPreviewsWithoutSaving', 'weChatBillSavesMinimalEntries', 'weChatBillSkipsPreviouslyImported',
            'themeToggleSwitchesAndPersists', 'sidebarGroupedAndSvgIcons', 'todayBentoAndPulseVisible',
            'gradesZeroCreditGuardAndTiers', 'reviewGridAndCalendarJump', 'settingsGroupedSections',
            'weChatBillAutoClassifiesAndAllowsEdit', 'weChatBillXlsxFileImports',
            'ledgerQuickTextPrefillsEditor', 'ledgerShortcutRoutePrefillsWithoutSaving',
            'ledgerShortcutGuideModalWorks',
        )
        failures = [check for check in expected if checks.get(check) is not True]
        failures += [
            f'{theme}/{name}'
            for theme, views in checks.get('views', {}).items()
            for name, outcome in views.items()
            if outcome['error'] or outcome['horizontalOverflow'] > 2
        ]
        if failures or 'error' in checks:
            raise AssertionError(f'Browser check failed at viewport {width}: {failures} {checks.get("error", "")} {checks.get("syncDiagnostics", "")}')
        print(f'{width}px: {len(expected)} workflow assertions and 8 views in light and dark mode passed.', flush=True)
    server.shutdown()
