import assert from 'node:assert/strict';
import worker from '../cloudflare/timemate-worker.mjs';

const origin = 'https://timemate.example';
const prefix = '/api/timemate-cloud';
const env = {
  SUPABASE_URL: 'https://synthetic-timemate.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_fixture_key',
  ASSETS: { fetch: () => new Response('static asset') }
};
const calls = [];
const originalFetch = globalThis.fetch;
const originalRequest = (path, options) => worker.fetch(new Request(origin + path, options), env);
const request = (path, options) => originalRequest(prefix + path, options);
const post = (body, extra = {}) => ({
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json', ...extra },
  body: JSON.stringify(body)
});

try {
  globalThis.fetch = async (target, options) => {
    calls.push({ target, options });
    return new Response('{}', {
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'fixture=unwanted' }
    });
  };

  assert.equal(await (await originalRequest('/index.html')).text(), 'static asset');
  assert.equal((await request('/health', { headers: { 'Sec-Fetch-Site': 'none' } })).status, 200);
  assert.equal((await request('/auth/v1/admin/users', post({}))).status, 404);
  assert.equal((await request('/rest/v1/other_table')).status, 404);
  assert.equal((await request('/rest/v1/timemate_cloud_state?select=revision,payload')).status, 401);
  assert.equal((await request('/auth/v1/token?grant_type=password', post({}, { Origin: 'https://other.example' }))).status, 403);
  assert.equal((await request('/auth/v1/signup?redirect_to=https%3A%2F%2Fother.example', post({}))).status, 404);
  assert.equal((await request('/auth/v1/token?grant_type=password', post({ password: 'a'.repeat(8200) }))).status, 413);
  assert.equal(calls.length, 1);

  const login = await request('/auth/v1/token?grant_type=password', post(
    { email: 'test@example.com', password: 'synthetic-fixture' },
    { Cookie: 'session=unwanted', apikey: 'inbound-must-not-be-forwarded' }
  ));
  const loginCall = calls.at(-1);
  assert.equal(loginCall.target.origin, env.SUPABASE_URL);
  assert.equal(loginCall.options.headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(loginCall.options.headers.has('Cookie'), false);
  assert.equal(login.headers.has('Set-Cookie'), false);
  assert.match(login.headers.get('Cache-Control'), /no-store/);

  const email = 'test@example.com';
  const otp = await request('/auth/v1/otp', post({ email, create_user: true }));
  assert.equal(otp.status, 200);
  assert.equal(calls.at(-1).target.pathname, '/auth/v1/otp');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { email, create_user: true });
  const verified = await request('/auth/v1/verify', post({ email, token: '024681', type: 'email' }));
  assert.equal(verified.status, 200);
  assert.match(verified.headers.get('Cache-Control'), /no-store/);
  assert.equal(calls.at(-1).target.pathname, '/auth/v1/verify');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { email, token: '024681', type: 'email' });
  const authRequests = calls.length;
  assert.equal((await request('/auth/v1/verify', post({ email, token: '123', type: 'email' }))).status, 400);
  assert.equal((await request('/auth/v1/verify', post({ email, token: '024681' }))).status, 400);
  assert.equal((await request('/auth/v1/otp', post({ email: 'bad address' }))).status, 400);
  assert.equal((await request('/auth/v1/otp', post({ email }, { Origin: 'https://other.example' }))).status, 403);
  assert.equal(calls.length, authRequests);

  const auth = { Authorization: 'Bearer fixture.token.value' };
  await request('/rest/v1/timemate_cloud_state?select=revision,payload&limit=999&user_id=eq.other', { headers: auth });
  const snapshot = calls.at(-1);
  assert.equal(snapshot.options.headers.get('Authorization'), auth.Authorization);
  assert.deepEqual(Object.fromEntries(snapshot.target.searchParams), {
    select: 'revision,payload', 'payload->>scope': 'eq.schedule-tasks-v1', limit: '1'
  });
  const scopedSnapshot = '/rest/v1/timemate_cloud_state?select=revision,payload&payload-%3E%3Escope=';
  const supportedScopes = 'in.(schedule-tasks-v1,workspace-v2)';
  assert.equal((await request(scopedSnapshot + supportedScopes)).status, 401);
  await request(scopedSnapshot + supportedScopes + '&user_id=eq.other', { headers: auth });
  assert.deepEqual(Object.fromEntries(calls.at(-1).target.searchParams), {
    select: 'revision,payload', 'payload->>scope': supportedScopes, limit: '1'
  });
  await request(scopedSnapshot + 'neq.deleted', { headers: auth });
  assert.equal(calls.at(-1).target.searchParams.get('payload->>scope'), 'eq.schedule-tasks-v1');
  const redirect = encodeURIComponent(origin + '/?tm-confirm=1');
  assert.equal((await request('/auth/v1/signup?redirect_to=' + redirect, post({ email: 'test@example.com' }))).status, 200);
  assert.equal(calls.at(-1).target.searchParams.get('redirect_to'), origin + '/?tm-confirm=1');
  await request('/auth/v1/logout?scope=global', post({}, auth));
  assert.equal(calls.at(-1).target.searchParams.get('scope'), 'local');

  globalThis.fetch = async () => { throw new Error('synthetic network timeout'); };
  const unavailable = await request('/health');
  assert.equal(unavailable.status, 502);
  assert.equal((await unavailable.json()).code, 'cloud_unreachable');
  console.log('Cloud Worker routing and request safeguards passed');
} finally {
  globalThis.fetch = originalFetch;
}
