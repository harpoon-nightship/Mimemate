/* Account-specific cloud storage. The server checks every write against a revision. */
var CloudSync = (function () {
  'use strict';
  var config, session, guestData, busy = false, timer, conflict;
  var message = '', phase = '';
  var authError = false;
  var authMode = 'otp';
  var emailDraft = '';
  var otpEmail = '', otpServiceRetryAt = 0, otpTimer;
  var otpRetryByEmail = new Map();
  var OTP_RETRY_MS = 60000;
  var MAX_BYTES = 512 * 1024;
  var WORKSPACE_SCOPE = 'workspace-v2';
  var SCHEDULE_SCOPE = 'schedule-tasks-v1';
  var EXTRA_LISTS = ['events', 'plans', 'goals', 'grades', 'ledger'];

  function configuration() {
    var url;
    try { url = new URL(CloudConfig.url); } catch (e) { return null; }
    if (CloudConfig.demo === true && url.origin === location.origin && url.hostname === '127.0.0.1') {
      return { origin: url.origin, apiBase: url.origin, key: 'local-demo', demo: true };
    }
    var securePage = location.protocol === 'https:' ||
      (location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname));
    var sameOrigin = CloudConfig.sameOrigin === true;
    if (securePage && url.protocol === 'https:' && /^[a-z0-9-]+\.supabase\.co$/.test(url.hostname) && !url.port &&
        (sameOrigin || /^sb_publishable_[A-Za-z0-9_-]+$/.test(CloudConfig.publishableKey || ''))) {
      return {
        origin: url.origin,
        apiBase: sameOrigin ? location.origin + '/api/timemate-cloud' : url.origin,
        key: sameOrigin ? '' : CloudConfig.publishableKey,
        demo: false
      };
    }
    return null;
  }

  function sessionKey() { return 'timemate.auth.v1.' + config.origin; }

  function readSession() {
    try {
      var saved = JSON.parse(localStorage.getItem(sessionKey()));
      return saved && validSession(saved) ? saved : null;
    } catch (e) { return null; }
  }

  function validSession(data) {
    return data && data.user && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.user.id) &&
      typeof data.user.email === 'string' && typeof data.access_token === 'string' &&
      typeof data.refresh_token === 'string' && Number.isFinite(data.expires_at);
  }

  async function request(path, body, token) {
    var headers = {};
    if (config.key) headers.apikey = config.key;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, 10000);
    try {
      var response = await fetch(config.apiBase + path, {
        method: body === undefined ? 'GET' : 'POST', headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error'
      });
      if (!response.ok) {
        var error = new Error('服务返回 HTTP ' + response.status);
        error.status = response.status;
        try {
          var info = await response.json();
          error.code = info.error_code || info.code || info.error;
        } catch (ignored) {}
        throw error;
      }
      return response.status === 204 ? null : await response.json();
    } finally { clearTimeout(timeout); }
  }

  function authResult(data) {
    if (data && !data.expires_at) data.expires_at = Math.floor(Date.now() / 1000) + Number(data.expires_in);
    if (!validSession(data)) throw new Error('登录响应格式不正确');
    return { user: { id: data.user.id, email: data.user.email }, access_token: data.access_token,
      refresh_token: data.refresh_token, expires_at: data.expires_at };
  }

  function authorizationExpired(error) {
    return error.status === 401 || ['refresh_token_not_found', 'refresh_token_already_used',
      'session_expired', 'session_not_found', 'invalid_grant'].indexOf(error.code) >= 0;
  }

  function showExpiredSession() {
    clearTimeout(timer);
    phase = 'auth-expired';
    message = '登录已过期。请重新登录继续同步，未同步的修改仍保存在本机。';
  }

  async function accessToken(owner) {
    async function refresh() {
      var saved = readSession();
      if (!saved || saved.user.id !== owner) throw new Error('账号已退出或切换');
      if (saved.expires_at > Date.now() / 1000 + 45) return saved.access_token;
      var next;
      try {
        next = authResult(await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: saved.refresh_token }));
      } catch (error) {
        var renewed = readSession();
        if (renewed && renewed.user.id === owner && renewed.refresh_token !== saved.refresh_token) return renewed.access_token;
        throw error;
      }
      var latest = readSession();
      if (!latest || latest.user.id !== owner || next.user.id !== owner) throw new Error('账号已退出或切换');
      if (latest.refresh_token !== saved.refresh_token) return latest.access_token;
      localStorage.setItem(sessionKey(), JSON.stringify(next));
      session = next;
      return next.access_token;
    }
    return navigator.locks ? navigator.locks.request(sessionKey(), refresh) : refresh();
  }

  function establish(next) {
    if (session && next && session.user.id === next.user.id) { session = next; return; }
    if (!session && !next) return;
    if (!session && next) guestData = Store.cloudData(WORKSPACE_SCOPE);
    if (!next) guestData = null;
    clearTimeout(timer);
    if (Modal.depth) Toast.show('账号已切换，旧窗口已关闭。', 'info');
    Modal.closeAll();
    session = next;
    if (next) { emailDraft = ''; otpEmail = ''; }
    conflict = null;
    phase = next ? 'loading' : '';
    message = next ? '正在读取云端存档…' : '';
    Store.useCloudAccount(next ? config.origin + '.' + next.user.id : null, function () {
      var saved = readSession();
      return saved && next && saved.user.id === next.user.id;
    });
    render();
  }

  async function signIn(email, password, code) {
    if (!config || busy || session) return;
    var usingCode = code !== undefined;
    busy = true;
    authError = false;
    var retryPassword = false;
    message = usingCode ? '正在验证…' : '正在登录…'; render();
    try {
      var data = usingCode
        ? await request('/auth/v1/verify', { email: email, token: code, type: 'email' })
        : await request('/auth/v1/token?grant_type=password', { email: email, password: password });
      var existing = readSession();
      if (existing) establish(existing);
      else if (!session) {
        var next = authResult(data);
        if (next.user.email.toLowerCase() !== email.toLowerCase()) throw new Error('登录邮箱不一致');
        localStorage.setItem(sessionKey(), JSON.stringify(next));
        establish(next);
      }
    } catch (e) {
      if (!session) {
        authError = true;
        if (e.status === 429) message = '尝试次数过多，请稍后再试。';
        else if (usingCode && (e.code === 'otp_expired' || e.code === 'invalid_credentials')) {
          message = '验证码错误或已失效。请核对最新一封邮件，或重新发送。';
        } else if (e.code === 'email_not_confirmed') {
          message = '邮箱还未验证。可以使用邮箱验证码登录。';
        } else if (!usingCode && e.code === 'invalid_credentials') {
          message = '邮箱或密码错误。请检查邮箱并重新输入密码。';
          retryPassword = true;
        } else if (e.name === 'AbortError' || e instanceof TypeError) {
          message = '连接登录服务失败。请检查网络后重试。';
        } else message = '暂时无法登录，请稍后重试。';
      }
    } finally { busy = false; render(); }
    if (session) await sync();
    else if (usingCode) focusOtp();
    else if (retryPassword) document.querySelector('[data-cloud-login] [name="password"]')?.focus();
  }

  function focusOtp() {
    var field = document.querySelector('[data-cloud-login] [name="code"]');
    if (field) field.focus();
  }

  function otpSendAfter(email) {
    return Math.max(otpServiceRetryAt, otpRetryByEmail.get(email.trim().toLowerCase()) || 0);
  }

  function normalizeOtp(value) {
    return value.replace(/\s+/g, '').replace(/[０-９]/g, function (digit) {
      return String(digit.charCodeAt(0) - '０'.charCodeAt(0));
    });
  }

  async function sendOtp(email) {
    if (!config || busy || session || Date.now() < otpSendAfter(email)) return;
    busy = true;
    authError = false;
    message = '正在请求验证码…'; render();
    try {
      await request('/auth/v1/otp', { email: email, create_user: true });
      var now = Date.now();
      otpRetryByEmail.forEach(function (retryAt, address) {
        if (retryAt <= now) otpRetryByEmail.delete(address);
      });
      otpRetryByEmail.set(email.trim().toLowerCase(), now + OTP_RETRY_MS);
      if (!session) {
        otpEmail = email;
        message = config.demo ? '请输入页面上的本机试用验证码。'
          : '请查收验证码邮件，也可以检查垃圾邮件。';
      }
    } catch (e) {
      if (e.status === 429) otpServiceRetryAt = Date.now() + OTP_RETRY_MS;
      if (!session) {
        authError = true;
        if (e.status === 429) message = otpEmail
          ? '发送请求过于频繁。已收到的验证码可以继续输入。'
          : '发送请求过于频繁。如果已收到邮件，请点「已有验证码」。';
        else if (e.code === 'email_address_not_authorized') message = '此站点的发信服务暂未向该邮箱开放。';
        else if (e.name === 'AbortError' || e instanceof TypeError) message = otpEmail
          ? '暂未确认重发结果。请检查邮箱，使用最新收到的验证码。'
          : '暂未确认邮件发送结果。已收到邮件时可以点「已有验证码」。';
        else message = '暂时发不出验证码。请核对邮箱，稍后重试。';
      }
    } finally { busy = false; render(); }
    if (otpEmail) focusOtp();
  }

  function signOut(clearDevice) {
    if (busy || !session) return;
    var saved = readSession();
    if (!saved || saved.user.id !== session.user.id) { establish(saved); return; }
    try {
      if (clearDevice) Store.clearCloudCache();
      localStorage.removeItem(sessionKey());
    } catch (e) {
      Toast.show('未能完成退出或清除。' + e.message, 'error', 5000);
      return;
    }
    if (phase === 'auth-expired') {
      emailDraft = saved.user.email;
    }
    establish(null);
    // Revoke this device's session when reachable. Other devices keep their sessions.
    request('/auth/v1/logout?scope=local', {}, saved.access_token).catch(function () {});
    Toast.show(clearDevice ? '已退出，已清除该账号在此设备的数据和恢复点。' : '已退出。该账号的本机数据仍保留。', 'ok', 4500);
  }

  function requiresDeviceBackup() {
    return !!Store.snapshotInfo() || Store.hasLocalOnlyData() || hasPendingChanges() ||
      ((!Store.cloudBase().revision || phase === 'deleted' || navigator.onLine === false) && Store.hasData());
  }

  function clearThisDevice() {
    if (busy || !session) return;
    var workspace = Store.workspaceVersion;
    if (requiresDeviceBackup()) {
      var modal = Modal.open({
        title: '先保存本机数据',
        html: '<p>本机有恢复点、本机专有数据或未同步的修改。导出的备份包含当前数据和已有的恢复点，请把文件存到自己的设备或存储空间。</p>',
        buttons: [
          { label: '取消', className: 'btn--ghost' },
          { label: '导出备份', className: 'btn--primary', onClick: function () {
            var backedUpState;
            try {
              backedUpState = Store.workspaceStamp(true);
              Store.assertWorkspaceUnchanged(backedUpState);
              Settings.exportBackup(true);
            }
            catch (e) { Toast.show('无法导出备份：' + e.message, 'error'); return false; }
            modal.close();
            confirmClear(backedUpState);
            return false;
          } }
        ]
      });
    } else confirmClear();

    function confirmClear(backedUpState) {
      Modal.confirm({
        title: '退出并清除此设备数据',
        message: '此设备上该账号的数据和恢复点会被清除，已同步的内容仍保存在云端。',
        detail: backedUpState ? '请确认已把新备份存到自己的设备。共用电脑上的下载文件需另行移走。' : '',
        okText: backedUpState ? '我已保存备份，退出并清除' : '退出并清除',
        danger: true
      }).then(function (ok) {
        if (!ok || workspace !== Store.workspaceVersion) return;
        if (busy || (!backedUpState && requiresDeviceBackup())) {
          Toast.show('本机数据或同步状态刚发生变化，请重新确认。', 'warn', 4500);
          return;
        }
        try {
          if (backedUpState) Store.assertWorkspaceUnchanged(backedUpState);
          signOut(true);
        } catch (e) { Toast.show(e.message, 'warn', 4500); }
      });
    }
  }

  function validRemote(row) {
    var data = row && row.payload;
    var full = data && data.scope === WORKSPACE_SCOPE;
    return row && Number.isSafeInteger(row.revision) && row.revision > 0 && data && !Array.isArray(data) &&
      (full || data.scope === SCHEDULE_SCOPE) && Object.keys(data).length === (full ? 6 : 5) &&
      data.settings && Object.keys(data.settings).length === 2 &&
      typeof data.settings.semesterStart === 'string' && Number.isInteger(data.settings.totalWeeks) &&
      Array.isArray(data.periods) && Array.isArray(data.courses) && Array.isArray(data.tasks) &&
      (!full || validExtras(data.extras));
  }

  function validExtras(data) {
    return data && Object.keys(data).length === 7 &&
      EXTRA_LISTS.every(function (key) { return Array.isArray(data[key]); }) &&
      data.reviews && typeof data.reviews === 'object' && !Array.isArray(data.reviews) &&
      Number.isFinite(data.targetAvg) && data.targetAvg >= 0 && data.targetAvg <= 100;
  }

  function ensureCurrent(owner, key) {
    var saved = readSession();
    if (!saved || saved.user.id !== owner || !session || session.user.id !== owner || Store.KEY !== key) {
      throw new Error('账号已切换，请重新同步');
    }
  }

  async function deleteCloudData() {
    if (!session || busy || phase !== 'ready') return;
    var workspace = Store.workspaceVersion, revision = Store.cloudBase().revision;
    var ok = await Modal.confirm({
      title: '删除云端存档',
      message: '将删除此账号的全部云端同步内容与历史版本。本机数据保留，同步会暂停。',
      okText: '确认删除云端存档',
      danger: true
    });
    if (!ok || !session || workspace !== Store.workspaceVersion) return;
    if (busy || revision !== Store.cloudBase().revision) {
      Toast.show('云端版本已变化，请刷新同步状态再确认。', 'warn');
      return;
    }
    var owner = session.user.id, key = Store.KEY;
    busy = true;
    message = '正在删除云端存档…'; render();
    try {
      var token = await accessToken(owner);
      var deleted = await request('/rest/v1/rpc/timemate_delete_cloud_data', { expected_revision: revision }, token);
      ensureCurrent(owner, key);
      if (deleted !== true) {
        message = '云端存档已变化。请先点「立即同步」查看当前状态。';
        return;
      }
      clearTimeout(timer);
      phase = 'deleted';
      message = '云端存档和历史版本已删除，已暂停同步。本机数据仍可使用。';
    } catch (e) {
      if (Store.KEY === key) {
        if (authorizationExpired(e)) showExpiredSession();
        else message = '未能确认云端删除，请联网后查看同步状态。本机数据仍可使用。';
      }
    } finally { busy = false; render(); }
  }

  async function sync(choice) {
    if (!session || busy || phase === 'auth-expired') return;
    if (navigator.onLine === false) {
      message = '当前离线，修改保存在本机。联网后会自动重试。';
      render();
      return;
    }
    var owner = session.user.id, key = Store.KEY, decision = conflict;
    busy = true;
    message = '正在同步…'; render();
    try {
      var token = await accessToken(owner);
      var path = '/rest/v1/timemate_cloud_state';
      var rows = await request(path + '?select=revision,payload&payload-%3E%3Escope=in.(' + SCHEDULE_SCOPE + ',' + WORKSPACE_SCOPE + ')&limit=1', undefined, token);
      ensureCurrent(owner, key);
      if (!Array.isArray(rows)) throw new Error('云端存档格式无法读取');
      // Check whether an older row exists without returning its full payload.
      var metadata = rows.length ? [] : await request(path + '?select=revision,scope:payload-%3E%3Escope&limit=1', undefined, token);
      ensureCurrent(owner, key);
      if (!Array.isArray(metadata)) throw new Error('云端存档格式无法读取');
      if (metadata.length && metadata[0].scope === 'deleted') {
        phase = 'deleted';
        message = '云端存档已删除，已暂停同步。本机数据仍可使用。';
        return;
      }
      if (metadata.length || (rows.length && !validRemote(rows[0]))) {
        phase = 'legacy';
        message = '云端有旧版或无法识别的存档，已暂停同步。请保留本机备份，由维护者核对旧存档后再继续。';
        return;
      }
      var remote = rows[0], base = Store.cloudBase();
      var local = Store.cloudData(), fingerprint = Store.cloudSignature(local);
      var dirty = fingerprint !== base.signature;
      var upgrade = choice === 'expand' || choice === 'expand-guest';
      if (!remote && base.revision > 0) {
        phase = 'deleted';
        message = '找不到之前的云端存档，已暂停同步并保留本机数据。';
        return;
      }
      if (!remote && !choice) {
        if (config.demo || dirty || guestData.courses.length || guestData.tasks.length) {
          phase = 'initialize';
          message = '这个账号还没有云端存档，请选择如何开始。';
          return;
        }
        choice = 'init';
      }
      if (!remote && choice === 'copy') {
        if (dirty) throw new Error('账号在这台设备上已有未同步修改，请选择保存账号当前数据');
        Store.applyCloudData({
          scope: SCHEDULE_SCOPE, settings: guestData.settings, periods: guestData.periods,
          courses: guestData.courses, tasks: guestData.tasks
        }, 0, false);
        local = Store.cloudData();
        fingerprint = Store.cloudSignature(local);
      }
      if (upgrade) {
        if (!remote || remote.revision !== base.revision || remote.payload.scope !== local.scope ||
            (choice === 'expand' && local.scope !== SCHEDULE_SCOPE)) {
          message = '云端存档已变化，请同步后重新确认开启。';
          schedule();
          return;
        }
        if (choice === 'expand-guest') Store.importGuestCloudExtras(guestData);
        local = Store.cloudData(WORKSPACE_SCOPE);
        fingerprint = Store.cloudSignature(local);
        dirty = true;
      } else if (remote && remote.payload.scope === WORKSPACE_SCOPE && local.scope === SCHEDULE_SCOPE) {
        local = Store.cloudData(WORKSPACE_SCOPE);
        fingerprint = Store.cloudSignature(local);
        dirty = dirty || Store.hasCloudExtras(local);
      } else if (remote && local.scope === WORKSPACE_SCOPE && remote.payload.scope === SCHEDULE_SCOPE) {
        phase = 'legacy';
        message = '云端同步范围早于此设备，已暂停同步并保留本机资料。';
        return;
      }
      var acceptedConflict = remote && decision && decision.revision === remote.revision && decision.local === fingerprint;
      if (remote && Store.cloudSignature(remote.payload) === fingerprint) {
        if (base.revision !== remote.revision || dirty) Store.recordCloudRevision(local, remote.revision);
      } else if (remote && remote.revision !== base.revision && dirty && !(acceptedConflict && (choice === 'local' || choice === 'remote'))) {
        conflict = { revision: remote.revision, local: fingerprint };
        phase = 'conflict';
        message = '本机和云端都有改动，已暂停自动上传。请选择要保留的版本。';
        return;
      } else if (remote && (choice === 'remote' && acceptedConflict || remote.revision !== base.revision && !dirty)) {
        Store.applyCloudData(remote.payload, remote.revision, dirty);
      } else if (!remote || dirty) {
        if (new TextEncoder().encode(JSON.stringify(local)).length > MAX_BYTES) throw new Error('存档超过 512 KB，已保存在本机');
        var changed = await request('/rest/v1/rpc/timemate_save_state', {
          expected_revision: remote ? remote.revision : 0, next_payload: local
        }, token);
        ensureCurrent(owner, key);
        if (changed === null) {
          phase = 'retry'; message = '另一台设备刚刚上传了改动，请再同步一次查看两份版本。';
          return;
        }
        if (!Number.isSafeInteger(changed) || changed < 1) throw new Error('云端保存响应格式不正确');
        Store.recordCloudRevision(local, changed);
      }
      conflict = null;
      phase = 'ready';
      if (hasPendingChanges()) {
        message = '已存本机，待同步';
        schedule();
      } else message = '已同步 · ' + new Date().toLocaleTimeString();
    } catch (e) {
      if (session && session.user.id === owner) {
        if (authorizationExpired(e)) showExpiredSession();
        else message = e.name === 'AbortError' || e instanceof TypeError
          ? '暂时连不到云端，修改已保存在本机，联网后重试。' : e.message + '。本机数据已保留。';
      }
    } finally { busy = false; render(); }
  }

  function schedule() {
    clearTimeout(timer);
    if (session && navigator.onLine !== false && !['initialize', 'conflict', 'legacy', 'deleted', 'auth-expired'].includes(phase)) {
      timer = setTimeout(function () { sync(); }, 700);
    }
  }

  function hasPendingChanges() {
    return session && Store.cloudSignature(Store.cloudData()) !== Store.cloudBase().signature;
  }

  function resolve(choice) {
    var workspace = Store.workspaceVersion;
    var decision = conflict;
    var local = choice === 'local';
    Modal.confirm({ title: local ? '采用本机版本' : '采用云端版本',
      message: local ? '云端将更新为本机版本，包括账号已开启的成绩、账目等同步内容。原云端版本会留在历史存档里。' : '本机将显示云端版本，操作前会保存当前本机恢复点。',
      okText: '采用此版本' }).then(function (ok) {
      if (ok && workspace === Store.workspaceVersion && decision === conflict) sync(choice);
    });
  }

  function expandSync(includeGuest) {
    if (!session || busy || phase !== 'ready' ||
        (!includeGuest && Store.cloudScope() === WORKSPACE_SCOPE)) return;
    if (includeGuest && (!guestData || !Store.hasCloudExtras(guestData) || Store.hasCloudExtras())) return;
    var workspace = Store.workspaceVersion;
    var revision = Store.cloudBase().revision;
    Modal.confirm({
      title: includeGuest ? '导入访客资料并同步' : '开启更多数据同步',
      message: (includeGuest ? '将把本机访客资料中的其他数据导入当前账号。' : '') +
        '开启后，成绩、账目、总结、活动、计划和目标会保存到此账号的云端存档及历史版本，并同步到其他已登录设备。',
      okText: includeGuest ? '导入并同步' : '开启并同步'
    }).then(function (ok) {
      if (ok && workspace === Store.workspaceVersion && phase === 'ready' && revision === Store.cloudBase().revision) {
        sync(includeGuest ? 'expand-guest' : 'expand');
      }
    });
  }

  function loginStatus() {
    return '<p id="cloud-login-status" class="notice cloud-sync__status' +
      (!session && authError ? ' cloud-sync__status--error' : '') +
      '" role="status" aria-live="polite" data-cloud-status>' + U.esc(message) + '</p>';
  }

  function showFieldError(field, text) {
    var status = field.form.querySelector('[data-cloud-status]');
    var previous = field.form.querySelector('[aria-invalid="true"]');
    if (previous && previous !== field) clearFieldError(previous);
    status.classList.add('cloud-sync__status--error');
    status.textContent = text;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', status.id);
    field.focus();
    return false;
  }

  function clearFieldError(field) {
    field.removeAttribute('aria-invalid');
    if (field.name !== 'password') field.removeAttribute('aria-describedby');
  }

  function validateEmail(field) {
    if (!field.value.trim()) return showFieldError(field, '请输入邮箱。');
    if (field.validity.typeMismatch) return showFieldError(field, '请输入有效的邮箱地址。');
    return true;
  }

  function authForm() {
    var password = authMode === 'password';
    var challenge = !password && otpEmail;
    var emailField = '<label class="field">邮箱<input class="input" name="email" type="email" ' +
      'autocomplete="' + (password ? 'username' : 'email') + '" value="' + U.esc(emailDraft) +
      '" maxlength="254" required></label>';
    return '<form data-cloud-login novalidate>' +
      (challenge ? '<p class="cloud-sync__account">收件邮箱 <b>' + U.esc(challenge) + '</b></p>' : '') +
      '<div class="formgrid">' + (challenge
        ? '<label class="field">邮箱验证码<input class="input" name="code" inputmode="numeric" ' +
          'autocomplete="one-time-code" maxlength="24" required></label>'
        : emailField + (password
          ? '<label class="field">密码<input class="input" name="password" type="password" autocomplete="current-password" aria-describedby="cloud-login-status" required></label>'
          : '')) + '</div>' + loginStatus() + '<div class="panel__actions panel__actions--wrap">' +
      '<button class="btn btn--primary" type="submit"' +
        (password || challenge ? '>登录' : ' data-cloud-send-code>发送验证码') + '</button>' +
      (challenge ? '<button class="btn btn--ghost" type="button" data-cloud-send-code="again">重新发送</button>' +
        '<button class="btn btn--ghost" type="button" data-cloud-change-email>更换邮箱</button>'
        : password ? '' : '<button class="btn btn--ghost" type="button" data-cloud-use-code>已有验证码</button>') +
      '<button class="btn btn--ghost" type="button" data-cloud-auth-mode>' +
        (password ? '使用邮箱验证码' : '使用密码登录') + '</button></div></form>';
  }

  function updateSendButton(button) {
    clearTimeout(otpTimer);
    if (!button || busy) return;
    var remaining = otpSendAfter(otpEmail || emailDraft) - Date.now();
    var again = button.dataset.cloudSendCode === 'again';
    button.disabled = remaining > 0;
    button.textContent = remaining > 0 ? Math.ceil(remaining / 1000) + ' 秒后可发送'
      : again ? '重新发送' : '发送验证码';
    if (remaining > 0) {
      otpTimer = setTimeout(function () {
        if (button.isConnected) updateSendButton(button);
      }, remaining % 1000 || 1000);
    }
  }

  function render() {
    var host = document.querySelector('[data-cloud-sync]');
    if (!host) return;
    if (!config) { host.hidden = true; return; }
    host.hidden = false;
    var management = host.querySelector('[data-cloud-management]');
    var full = session && Store.cloudScope() === WORKSPACE_SCOPE;
    var label = '手机和电脑登录同一账号，联网打开 TimeMate 即可同步课表和待办。';
    var actions = '';
    if (!session) {
      actions = authForm();
    } else {
      actions = '<p class="cloud-sync__account">已登录 ' + U.esc(session.user.email) + '</p><div class="panel__actions panel__actions--wrap">';
      if (phase === 'initialize') {
        actions += '<button class="btn btn--primary" data-cloud-choice="copy">上传访客课表和待办</button>' +
          '<button class="btn btn--ghost" data-cloud-choice="init">保存账号课表和待办</button>';
      } else if (phase === 'conflict') {
        actions += '<button class="btn btn--ghost" data-cloud-choice="local">采用本机版本</button>' +
          '<button class="btn btn--ghost" data-cloud-choice="remote">采用云端版本</button>';
      }
      if (phase === 'ready') {
        if (!full) actions += '<button class="btn btn--primary" data-cloud-expand>开启更多数据同步</button>';
        if (guestData && Store.hasCloudExtras(guestData) && !Store.hasCloudExtras()) {
          actions += '<button class="btn btn--ghost" data-cloud-expand-guest>' +
            (full ? '导入访客资料并同步' : '导入访客资料并开启') + '</button>';
        }
      }
      actions += (phase === 'auth-expired' ? '<button class="btn btn--primary" data-cloud-logout>重新登录</button>'
        : '<button class="btn btn--ghost" data-cloud-now>立即同步</button><button class="btn btn--ghost" data-cloud-logout>退出账号</button>') + '</div>' +
        '<details class="details" data-cloud-management' + (management && management.open ? ' open' : '') +
        '><summary>管理云端存档和本机数据</summary><div class="panel__actions">' +
        (phase === 'ready' ? '<button class="btn btn--danger-ghost" data-cloud-delete>删除云端存档</button>' : '') +
        '<button class="btn btn--ghost" data-cloud-forget>退出并清除此设备数据</button></div></details>';
    }
    host.innerHTML = '<div class="panel__head"><h3>云端同步</h3></div><p>' + label + '</p>' +
      '<p class="dim">' + (full ? '成绩、账目、总结、活动、计划和目标也已加入云同步。'
        : '学期和作息随课表同步。其他数据可在登录后开启同步。') + '</p>' +
      (session ? loginStatus() : '') +
      (config.demo ? '<p class="dim">本机试用账号 demo@example.com 或 other@example.com。试用验证码 246810，密码 TimeMate-demo-2026。试用服务不会发邮件。</p>' : '') +
      actions;
    host.querySelectorAll('button').forEach(function (button) { button.disabled = busy; });
    var form = host.querySelector('[data-cloud-login]');
    var send = host.querySelector('[data-cloud-send-code]');
    if (form) form.addEventListener('input', function (event) {
      var status = form.querySelector('[data-cloud-status]');
      if (status.classList.contains('cloud-sync__status--error')) {
        var invalid = form.querySelector('[aria-invalid="true"]');
        if (!invalid || invalid === event.target) {
          if (invalid) clearFieldError(invalid);
          authError = false;
          message = '';
          status.textContent = '';
          status.classList.remove('cloud-sync__status--error');
        }
      }
      if (event.target.name === 'email') {
        emailDraft = event.target.value;
        updateSendButton(send);
      }
      if (event.target.name === 'code') event.target.value = normalizeOtp(event.target.value);
    });
    if (form) form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (busy) return;
      var data = new FormData(form);
      if (data.has('email')) {
        if (!validateEmail(form.elements.email)) return;
        emailDraft = String(data.get('email')).trim();
      }
      if (authMode === 'password') {
        var password = String(data.get('password'));
        if (!password) return showFieldError(form.elements.password, '请输入密码。');
        signIn(emailDraft, password);
      } else if (otpEmail) {
        var code = normalizeOtp(String(data.get('code')));
        if (!/^\d{6}$/.test(code)) return showFieldError(form.elements.code, '请输入邮件里的 6 位数字验证码。');
        signIn(otpEmail, undefined, code);
      } else sendOtp(emailDraft);
    });
    var mode = host.querySelector('[data-cloud-auth-mode]');
    if (mode) mode.addEventListener('click', function () {
      authMode = authMode === 'password' ? 'otp' : 'password';
      otpEmail = '';
      authError = false;
      message = '';
      render();
    });
    var useCode = host.querySelector('[data-cloud-use-code]');
    if (useCode) useCode.addEventListener('click', function () {
      var emailInput = form.elements.email;
      if (busy || !validateEmail(emailInput)) return;
      otpEmail = emailDraft = emailInput.value.trim();
      authError = false;
      message = '请输入该邮箱收到的 6 位验证码。';
      render();
      focusOtp();
    });
    var resetEmail = host.querySelector('[data-cloud-change-email]');
    if (resetEmail) resetEmail.addEventListener('click', function () {
      otpEmail = '';
      authError = false;
      message = '';
      render();
      var emailInput = host.querySelector('[name="email"]');
      emailInput.focus();
      emailInput.select();
    });
    if (send && otpEmail) send.addEventListener('click', function () { sendOtp(otpEmail); });
    updateSendButton(send);
    var now = host.querySelector('[data-cloud-now]');
    if (now) now.addEventListener('click', function () { sync(); });
    var expand = host.querySelector('[data-cloud-expand]');
    if (expand) expand.addEventListener('click', function () { expandSync(false); });
    var expandGuest = host.querySelector('[data-cloud-expand-guest]');
    if (expandGuest) expandGuest.addEventListener('click', function () { expandSync(true); });
    var logout = host.querySelector('[data-cloud-logout]');
    if (logout) logout.addEventListener('click', function () { signOut(false); });
    var forget = host.querySelector('[data-cloud-forget]');
    if (forget) forget.addEventListener('click', clearThisDevice);
    var deleteRemote = host.querySelector('[data-cloud-delete]');
    if (deleteRemote) deleteRemote.addEventListener('click', deleteCloudData);
    host.querySelectorAll('[data-cloud-choice]').forEach(function (button) {
      button.addEventListener('click', function () {
        var choice = button.dataset.cloudChoice;
        if (phase === 'conflict') resolve(choice); else if (phase === 'initialize') sync(choice);
      });
    });
  }

  function init() {
    config = configuration();
    if (!config) return false;
    var page = new URL(location.href);
    var confirmationPage = page.searchParams.get('tm-confirm') === '1';
    if (confirmationPage) {
      var reply = new URLSearchParams(page.hash.slice(1));
      message = reply.has('error') ? '邮件链接未能完成验证，请检查是否过期。' : '如果已验证邮箱，请在这里登录。';
      page.searchParams.delete('tm-confirm');
      page.hash = 'settings';
      history.replaceState(null, '', page.href);
      App.go('settings');
    }
    var saved = readSession();
    if (saved) establish(saved);
    else render();
    Store.subscribe(function (s, reason) {
      if (!session || String(reason).indexOf('cloud:') === 0 || reason === 'notify' || reason === 'backup') return;
      if (!['initialize', 'conflict', 'legacy', 'deleted', 'auth-expired'].includes(phase) && hasPendingChanges()) {
        message = navigator.onLine === false ? '当前离线，修改保存在本机。联网后会自动重试。' : '已存本机，待同步';
        render();
        schedule();
      }
    });
    function reconcileSession() {
      var next = readSession(), changed = next && (!session || next.user.id !== session.user.id);
      var recovered = next && session && next.user.id === session.user.id &&
        phase === 'auth-expired' && next.refresh_token !== session.refresh_token;
      establish(next);
      if (recovered) { phase = 'loading'; schedule(); }
      if (changed && !busy) sync();
    }
    window.addEventListener('storage', function (event) {
      if (event.key === null || event.key === sessionKey()) reconcileSession();
    });
    window.addEventListener('pageshow', function (event) {
      if (event.persisted) reconcileSession();
    });
    window.addEventListener('online', schedule);
    window.addEventListener('focus', function () {
      reconcileSession();
      schedule();
    });
    setInterval(function () { if (!document.hidden) schedule(); }, 15000);
    if (saved) sync();
    return !!saved || confirmationPage;
  }

  return { init: init, render: render, enabled: function () { return !!config; }, signedIn: function () { return !!session; } };
})();
