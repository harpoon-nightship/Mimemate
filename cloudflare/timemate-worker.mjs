const PREFIX = '/api/timemate-cloud';
const STATE = '/rest/v1/timemate_cloud_state';
const SAVE = '/rest/v1/rpc/timemate_save_state';
const DELETE = '/rest/v1/rpc/timemate_delete_cloud_data';
const TOKEN = '/auth/v1/token';
const EMAIL_OTP = '/auth/v1/otp';
const VERIFY_EMAIL = '/auth/v1/verify';
const SIGNUP = '/auth/v1/signup';
const LOGOUT = '/auth/v1/logout';
const MAX_SNAPSHOT_REQUEST = 520 * 1024;
const MAX_AUTH_REQUEST = 8 * 1024;

function responseHeaders() {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  };
}

function reply(status, code) {
  return new Response(JSON.stringify({ code }), { status, headers: responseHeaders() });
}

function allowedRequest(url, method) {
  const path = url.pathname.slice(PREFIX.length);
  if (method === 'GET' && path === STATE) {
    const select = url.searchParams.get('select');
    if (select === 'revision,payload') {
      const scope = 'in.(schedule-tasks-v1,workspace-v2)';
      const filter = url.searchParams.get('payload->>scope') === scope ? scope : 'eq.schedule-tasks-v1';
      return { path, params: { select, 'payload->>scope': filter, limit: 1 }, token: true };
    }
    if (select === 'revision,scope:payload->>scope') {
      return { path, params: { select, limit: 1 }, token: true };
    }
    return null;
  }
  if (method !== 'POST') return null;
  if (path === EMAIL_OTP || path === VERIFY_EMAIL) return { path };
  if (path === TOKEN) {
    const grant = url.searchParams.get('grant_type');
    return grant === 'password' || grant === 'refresh_token' ? { path, params: { grant_type: grant } } : null;
  }
  if (path === SIGNUP) {
    const redirect = url.searchParams.get('redirect_to');
    const permitted = ['/', '/index.html'].map((page) => url.origin + page + '?tm-confirm=1');
    return permitted.includes(redirect) ? { path, params: { redirect_to: redirect } } : null;
  }
  if (path === LOGOUT) return { path, params: { scope: 'local' }, token: true };
  if (path === SAVE || path === DELETE) return { path, token: true };
  return null;
}

async function readBody(request, limit) {
  if (!request.body || Number(request.headers.get('Content-Length')) > limit) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  } finally {
    reader.releaseLock();
  }
}

function emailCodeBody(bytes, verify) {
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  const email = data?.email;
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  if (!verify) return JSON.stringify({ email, create_user: true });
  if (data.type !== 'email' || typeof data.token !== 'string' || !/^\d{6}$/.test(data.token)) return null;
  return JSON.stringify({ email, token: data.token, type: 'email' });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX + '/')) return env.ASSETS.fetch(request);

    const health = request.method === 'GET' && url.pathname === PREFIX + '/health';
    const site = request.headers.get('Sec-Fetch-Site');
    const origin = request.headers.get('Origin');
    if ((site && site !== 'same-origin' && !(health && site === 'none')) || (origin && origin !== url.origin) ||
        (request.method === 'POST' && origin !== url.origin)) return reply(403, 'origin_not_allowed');

    const auth = request.headers.get('Authorization') || '';
    const route = health ? { path: '/auth/v1/health' } : allowedRequest(url, request.method);
    if (!route) return reply(404, 'route_not_found');
    if (route.token && !/^Bearer [A-Za-z0-9_.-]{1,4096}$/.test(auth)) return reply(401, 'authentication_required');
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.SUPABASE_URL || '') ||
        !/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(env.SUPABASE_PUBLISHABLE_KEY || '')) {
      return reply(503, 'cloud_not_configured');
    }

    const target = new URL(route.path, env.SUPABASE_URL);
    target.search = new URLSearchParams(route.params);
    const headers = new Headers({ apikey: env.SUPABASE_PUBLISHABLE_KEY, Accept: 'application/json' });
    if (route.token) headers.set('Authorization', auth);
    let body;
    if (request.method === 'POST') {
      if ((request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
        return reply(415, 'json_required');
      }
      body = await readBody(request, route.path === SAVE ? MAX_SNAPSHOT_REQUEST : MAX_AUTH_REQUEST);
      if (!body?.byteLength) return reply(413, 'request_body_limit');
      if (route.path === EMAIL_OTP || route.path === VERIFY_EMAIL) {
        body = emailCodeBody(body, route.path === VERIFY_EMAIL);
        if (!body) return reply(400, 'invalid_email_code_request');
      }
      headers.set('Content-Type', 'application/json');
    }

    try {
      const result = await fetch(target, {
        method: request.method, headers, body, redirect: 'manual', cache: 'no-store',
        signal: AbortSignal.timeout(8000)
      });
      if (health) return reply(result.ok ? 200 : 502, result.ok ? 'ready' : 'cloud_unreachable');
      if (result.status === 204) return new Response(null, { status: 204, headers: responseHeaders() });
      if (!(result.headers.get('Content-Type') || '').toLowerCase().includes('json') ||
          (result.status >= 300 && result.status < 400)) return reply(502, 'cloud_unreachable');
      return new Response(result.body, { status: result.status, headers: responseHeaders() });
    } catch {
      return reply(502, 'cloud_unreachable');
    }
  }
};
