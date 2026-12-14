"""Local-only TimeMate cloud demo with fake accounts and persistent SQLite snapshots."""
import argparse
from contextlib import closing
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import secrets
import sqlite3
import threading
import time
from urllib.parse import parse_qs, urlsplit
from uuid import UUID


ROOT = Path(__file__).resolve().parents[1]
PASSWORD = 'TimeMate-demo-2026'
EMAIL_CODE = '246810'
USERS = {
    'demo@example.com': str(UUID(int=1, version=4)),
    'other@example.com': str(UUID(int=2, version=4)),
}
MAX_BYTES = 512 * 1024
SCHEDULE_SCOPE = 'schedule-tasks-v1'
WORKSPACE_SCOPE = 'workspace-v2'
EXTRA_LISTS = {'events', 'plans', 'goals', 'grades', 'ledger'}


def valid_snapshot(data):
    if not isinstance(data, dict):
        return False
    scope = data.get('scope')
    keys = {'scope', 'settings', 'periods', 'courses', 'tasks'}
    if scope == WORKSPACE_SCOPE:
        keys.add('extras')
    if (scope not in (SCHEDULE_SCOPE, WORKSPACE_SCOPE) or set(data) != keys
            or not isinstance(data['settings'], dict)
            or set(data['settings']) != {'semesterStart', 'totalWeeks'}
            or not isinstance(data['settings']['semesterStart'], str)
            or type(data['settings']['totalWeeks']) is not int
            or any(not isinstance(data[key], list) for key in ('periods', 'courses', 'tasks'))):
        return False
    if scope == SCHEDULE_SCOPE:
        return True
    extras = data['extras']
    return (isinstance(extras, dict) and set(extras) == EXTRA_LISTS | {'reviews', 'targetAvg'}
            and all(isinstance(extras[key], list) for key in EXTRA_LISTS)
            and isinstance(extras['reviews'], dict)
            and type(extras['targetAvg']) in (int, float) and 0 <= extras['targetAvg'] <= 100)


def versioned_page(origin):
    compiled = runpy.run_path(str(ROOT / 'build.py'))['build_html']()
    marker = '<!-- CloudDemoConfig -->'
    assert compiled.count(marker) == 1
    config = json.dumps({'url': origin, 'publishableKey': '', 'demo': True})
    return compiled.replace(marker, f'<script>CloudConfig = {config};</script>').replace('__VERSION__', 'local-cloud-demo').encode()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--port', type=int, default=8891)
    cli.add_argument('--data-dir', type=Path, default=Path(os.getenv('LOCALAPPDATA', str(Path.home()))) / 'TimeMate' / 'CloudDemo')
    args = cli.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    database = args.data_dir / 'demo.sqlite3'
    with closing(sqlite3.connect(database)) as db, db:
        db.execute('create table if not exists state (owner text primary key, revision integer, payload text)')
        db.execute('create table if not exists history (owner text, revision integer, payload text, primary key(owner, revision))')

    address = f'127.0.0.1:{args.port}'
    origin = f'http://{address}'
    page = versioned_page(origin)
    tokens, refresh_tokens = {}, {}
    pending_codes = {}
    token_lock = threading.Lock()
    static = {'/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/manifest.webmanifest': 'application/manifest+json'}

    def issue(email):
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        expires = int(time.time()) + 3600
        refresh_digest = sha256(refresh.encode()).digest()
        tokens[sha256(access.encode()).digest()] = (email, expires, refresh_digest)
        refresh_tokens[refresh_digest] = email
        return {'access_token': access, 'refresh_token': refresh, 'expires_at': expires,
                'user': {'id': USERS[email], 'email': email}}

    class Handler(BaseHTTPRequestHandler):
        def send(self, status, body, mime='application/json'):
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            self.wfile.write(body)

        def json(self, value, status=200):
            self.send(status, json.dumps(value, ensure_ascii=False, sort_keys=True).encode())

        def valid_request(self):
            return self.headers.get('Host') == address and self.headers.get('Origin', origin) == origin

        def owner(self):
            auth = self.headers.get('Authorization', '')
            if self.headers.get('apikey') != 'local-demo' or not auth.startswith('Bearer '):
                return None
            with token_lock:
                token = tokens.get(sha256(auth[7:].encode()).digest())
            return USERS[token[0]] if token and token[1] > time.time() else None

        def do_GET(self):
            if not self.valid_request():
                return self.json({'error': 'origin'}, 403)
            url = urlsplit(self.path)
            route = url.path
            if route in ('/', '/index.html'):
                return self.send(200, page, 'text/html; charset=utf-8')
            if route in static and (ROOT / 'dist' / route[1:]).is_file():
                return self.send(200, (ROOT / 'dist' / route[1:]).read_bytes(), static[route])
            if route == '/rest/v1/timemate_cloud_state':
                owner = self.owner()
                if not owner:
                    return self.json({'error': 'unauthenticated'}, 401)
                with closing(sqlite3.connect(database)) as db:
                    row = db.execute('select revision, payload from state where owner=?', (owner,)).fetchone()
                if not row:
                    return self.json([])
                query = parse_qs(url.query)
                data = json.loads(row[1])
                if query.get('select') == ['revision,scope:payload->>scope']:
                    return self.json([{'revision': row[0], 'scope': data.get('scope')}])
                requested_scope = query.get('payload->>scope')
                if (requested_scope == [f'eq.{SCHEDULE_SCOPE}'] and data.get('scope') != SCHEDULE_SCOPE
                        or requested_scope == [f'in.({SCHEDULE_SCOPE},{WORKSPACE_SCOPE})']
                        and data.get('scope') not in (SCHEDULE_SCOPE, WORKSPACE_SCOPE)):
                    return self.json([])
                return self.json([{'revision': row[0], 'payload': data}])
            return self.json({'error': 'not found'}, 404)

        def do_POST(self):
            if not self.valid_request() or self.headers.get('apikey') != 'local-demo':
                return self.json({'error': 'origin or key'}, 403)
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= MAX_BYTES + 4096:
                    return self.json({'error': 'size'}, 413)
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict):
                    raise ValueError()
            except (ValueError, UnicodeError):
                return self.json({'error': 'body'}, 400)
            url = urlsplit(self.path)
            if url.path in ('/auth/v1/otp', '/auth/v1/verify'):
                email = body.get('email')
                if not isinstance(email, str) or email.lower() not in USERS:
                    return self.json({'code': 'email_address_not_authorized'}, 400)
                email = email.lower()
                with token_lock:
                    if url.path == '/auth/v1/otp':
                        pending_codes[email] = time.monotonic() + 300
                        return self.json({})
                    if (body.get('type') == 'email' and body.get('token') == EMAIL_CODE
                            and pending_codes.get(email, 0) > time.monotonic()):
                        del pending_codes[email]
                        return self.json(issue(email))
                return self.json({'code': 'otp_expired'}, 403)
            if url.path == '/auth/v1/token':
                grant = parse_qs(url.query).get('grant_type', [''])[0]
                with token_lock:
                    if grant == 'password' and body.get('email') in USERS and body.get('password') == PASSWORD:
                        return self.json(issue(body['email']))
                    if grant == 'refresh_token':
                        email = refresh_tokens.pop(sha256(str(body.get('refresh_token', '')).encode()).digest(), None)
                        if email:
                            return self.json(issue(email))
                return self.json({'code': 'invalid_credentials'}, 400)
            if url.path == '/auth/v1/logout':
                auth = self.headers.get('Authorization', '')
                if auth.startswith('Bearer '):
                    with token_lock:
                        removed = tokens.pop(sha256(auth[7:].encode()).digest(), None)
                        if removed:
                            refresh_tokens.pop(removed[2], None)
                return self.send(204, b'')
            if url.path not in ('/rest/v1/rpc/timemate_save_state', '/rest/v1/rpc/timemate_delete_cloud_data'):
                return self.json({'error': 'not found'}, 404)
            owner = self.owner()
            if not owner:
                return self.json({'error': 'unauthenticated'}, 401)
            if url.path == '/rest/v1/rpc/timemate_delete_cloud_data':
                expected = body.get('expected_revision')
                if type(expected) is not int or expected < 1:
                    return self.json({'error': 'invalid revision'}, 400)
                with closing(sqlite3.connect(database)) as db, db:
                    db.execute('begin immediate')
                    current = db.execute('select revision, payload from state where owner=?', (owner,)).fetchone()
                    if not current or current[0] != expected or json.loads(current[1]).get('scope') not in (SCHEDULE_SCOPE, WORKSPACE_SCOPE):
                        return self.json(False)
                    db.execute('update state set revision=?, payload=? where owner=?',
                               (expected + 1, json.dumps({'scope': 'deleted'}), owner))
                    db.execute('delete from history where owner=?', (owner,))
                return self.json(True)
            revision, data = body.get('expected_revision'), body.get('next_payload')
            payload = json.dumps(data, ensure_ascii=False, sort_keys=True)
            if (type(revision) is not int or revision < 0 or not valid_snapshot(data)
                    or len(payload.encode()) > MAX_BYTES):
                return self.json({'error': 'invalid snapshot'}, 400)
            with closing(sqlite3.connect(database)) as db, db:
                db.execute('begin immediate')
                current = db.execute('select revision, payload from state where owner=?', (owner,)).fetchone()
                if revision != (current[0] if current else 0):
                    saved = None
                elif current and (
                    json.loads(current[1]).get('scope') not in (SCHEDULE_SCOPE, WORKSPACE_SCOPE)
                    or json.loads(current[1]).get('scope') == WORKSPACE_SCOPE and data['scope'] != WORKSPACE_SCOPE
                ):
                    saved = None
                elif current and current[1] == payload:
                    saved = revision
                else:
                    if current:
                        db.execute('insert into history values (?, ?, ?)', (owner, *current))
                    saved = revision + 1
                    db.execute('insert or replace into state values (?, ?, ?)', (owner, saved, payload))
                    db.execute('delete from history where owner=? and revision<=?', (owner, saved - 21))
            return self.json(saved)

        def log_message(self, *args):
            pass  # never log passwords, tokens or snapshots

    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        print(f'TimeMate cloud demo: {origin}/#settings', flush=True)
        print(f'Demo data: {database}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
