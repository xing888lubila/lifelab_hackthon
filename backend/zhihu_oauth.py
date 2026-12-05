"""Optional Zhihu sign-in. Only the verified uid survives the provider request."""
import hashlib
import secrets
import time
from typing import Literal
from urllib.parse import urlencode, urlsplit

import httpx
from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse

from .auth import COOKIE_NAME, current_user
from .models import Contract

PREFIX = '/api/auth/zhihu'
CALLBACK = PREFIX + '/callback'
FLOW_COOKIE = 'lifelab_zhihu_flow'
TTL_SECONDS = 600
PROVIDER = 'https://openapi.zhihu.com'
PUBLIC_ROUTES = {PREFIX + '/' + name for name in ('status', 'start', 'callback', 'complete', 'cancel')}


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest() if value else None


def valid_callback(url):
    try:
        parts = urlsplit(url)
        # Accessing port also validates an explicitly configured port number.
        _ = parts.port
        secure = parts.scheme == 'https' or (
            parts.scheme == 'http' and parts.hostname in ('localhost', '127.0.0.1', '::1')
        )
        return bool(parts.hostname and secure and parts.path == CALLBACK
                    and not (parts.username or parts.password or parts.fragment or parts.query))
    except ValueError:
        return False


class ZhihuOAuth:
    def __init__(self, settings, store, client):
        self.settings = settings
        self.store = store
        self.client = client
        self.enabled = bool(settings.zhihu_oauth_app_id and settings.zhihu_oauth_app_key
                            and valid_callback(settings.zhihu_oauth_redirect_uri))
        self.secure_cookie = self.enabled and urlsplit(settings.zhihu_oauth_redirect_uri).scheme == 'https'
        if self.enabled:
            with store.connection() as db:
                db.execute("""CREATE TABLE IF NOT EXISTS zhihu_oauth_flows (
                    ticket_hash TEXT PRIMARY KEY, state_hash TEXT, session_hash TEXT,
                    subject TEXT, expires REAL NOT NULL)""")
                db.execute('CREATE INDEX IF NOT EXISTS zhihu_oauth_expiry ON zhihu_oauth_flows(expires)')

    def issue(self, request, response, *, state=None, bound_session=None, subject=None):
        ticket = secrets.token_urlsafe(32)
        now = time.time()
        with self.store.connection() as db:
            db.execute('DELETE FROM zhihu_oauth_flows WHERE expires <= ? OR ticket_hash = ?',
                       (now, digest(request.cookies.get(FLOW_COOKIE))))
            db.execute('INSERT INTO zhihu_oauth_flows VALUES (?,?,?,?,?)',
                       (digest(ticket), digest(state), bound_session, subject, now + TTL_SECONDS))
            db.commit()
        response.set_cookie(FLOW_COOKIE, ticket, max_age=TTL_SECONDS, path='/api/auth', httponly=True,
                            secure=self.secure_cookie, samesite='lax')

    def flow(self, request, *, state=None, consume=False):
        ticket = request.cookies.get(FLOW_COOKIE)
        if not self.enabled or not ticket or len(ticket) > 128:
            return None
        criteria = 'ticket_hash=? AND state_hash IS ? AND expires>?'
        statement = ('DELETE FROM zhihu_oauth_flows WHERE ' + criteria + ' RETURNING session_hash, subject'
                     if consume else 'SELECT session_hash, subject FROM zhihu_oauth_flows WHERE ' + criteria)
        with self.store.connection() as db:
            row = db.execute(statement, (digest(ticket), digest(state), time.time())).fetchone()
            if consume:
                db.commit()
        return row

    def cancel(self, request, response):
        if not request.cookies.get(FLOW_COOKIE):
            return
        if self.enabled:
            with self.store.connection() as db:
                db.execute('DELETE FROM zhihu_oauth_flows WHERE ticket_hash=?',
                           (digest(request.cookies[FLOW_COOKIE]),))
                db.commit()
        response.delete_cookie(FLOW_COOKIE, path='/api/auth', secure=self.secure_cookie, httponly=True, samesite='lax')

    def on_session_change(self, request, response, token, *, password_login):
        ticket = request.cookies.get(FLOW_COOKIE)
        if not self.enabled or not ticket:
            return
        # Only an anonymous, verified identity can follow the first password sign-in.
        if password_login and current_user.get() is None:
            with self.store.connection() as db:
                updated = db.execute('''UPDATE zhihu_oauth_flows SET session_hash=?
                    WHERE ticket_hash=? AND subject IS NOT NULL AND session_hash IS NULL AND expires>?''',
                    (digest(token), digest(ticket), time.time())).rowcount
                db.commit()
            if updated:
                return
        self.cancel(request, response)

    def authorize_url(self, state):
        return PROVIDER + '/authorize?' + urlencode({
            'app_id': self.settings.zhihu_oauth_app_id, 'response_type': 'code',
            'redirect_uri': self.settings.zhihu_oauth_redirect_uri, 'state': state,
        })

    async def identity(self, code):
        def payload(response):
            response.raise_for_status()
            body = response.json()
            if not isinstance(body, dict) or body.get('error') or (
                'code' in body and (type(body['code']) is not int or body['code'] not in (0, 200, 20000))
            ):
                raise ValueError('Provider rejected request')
            data = body.get('data', body)
            if not isinstance(data, dict) or data.get('error'):
                raise ValueError('Provider response is incomplete')
            return data

        token_response = await self.client.post(PROVIDER + '/access_token', data={
            'app_id': self.settings.zhihu_oauth_app_id, 'app_key': self.settings.zhihu_oauth_app_key,
            'grant_type': 'authorization_code', 'redirect_uri': self.settings.zhihu_oauth_redirect_uri,
            'code': code,
        }, timeout=10, follow_redirects=False)
        token = payload(token_response).get('access_token')
        if not isinstance(token, str) or not token.isascii() or not token.isprintable() or not token.strip() or ' ' in token:
            raise ValueError('No usable access token')
        profile = await self.client.get(PROVIDER + '/user', headers={'Authorization': 'Bearer ' + token},
                                        timeout=10, follow_redirects=False)
        uid = payload(profile).get('uid')
        if type(uid) not in (int, str):
            raise ValueError('Missing Zhihu uid')
        subject = str(uid)
        if not subject.isascii() or not subject.isdecimal() or subject.startswith('0') or len(subject) > 19 or int(subject) >= 2**63:
            raise ValueError('Invalid Zhihu uid')
        return subject


class Choice(Contract):
    action: Literal['create', 'link']
    expected_user_id: str | None = None


def install_zhihu_routes(app, session):
    def oauth():
        service = app.state.zhihu_oauth
        if not service.enabled:
            raise HTTPException(404, '知乎登录尚未启用，请使用账号密码登录')
        return service

    def landing(result):
        return RedirectResponse('/retrieval?zhihu=' + result, status_code=303,
                                headers={'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store'})

    def same_session(bound, request):
        return bound is None or (current_user.get() is not None and bound == digest(request.cookies.get(COOKIE_NAME)))

    @app.get(PREFIX + '/status')
    def status(request: Request):
        service = app.state.zhihu_oauth
        row = service.flow(request)
        user = current_user.get()
        return {'enabled': service.enabled, 'linked': bool(user and user['zhihu_linked']),
                'pending': bool(row and same_session(row[0], request))}

    @app.get(PREFIX + '/start')
    def start(request: Request):
        service = oauth()
        if current_user.get():
            raise HTTPException(409, '请从当前账号的设置中绑定知乎')
        state = secrets.token_urlsafe(32)
        response = RedirectResponse(service.authorize_url(state), status_code=303,
                                    headers={'Referrer-Policy': 'no-referrer'})
        service.issue(request, response, state=state)
        return response

    @app.post(PREFIX + '/bind/start')
    def bind_start(request: Request):
        service = oauth()
        if current_user.get()['zhihu_linked']:
            raise HTTPException(409, '当前账号已绑定知乎')
        state = secrets.token_urlsafe(32)
        response = JSONResponse({'url': service.authorize_url(state)})
        service.issue(request, response, state=state, bound_session=digest(request.cookies[COOKIE_NAME]))
        return response

    @app.get(CALLBACK)
    async def callback(request: Request):
        service = oauth()
        params = request.query_params
        states = params.getlist('state')
        if len(states) != 1 or not states[0] or len(states[0]) > 128:
            return landing('error')
        row = service.flow(request, state=states[0], consume=True)
        if not row or not same_session(row[0], request) or (row[0] is None and current_user.get()):
            return landing('error')
        if params.get('error'):
            return landing('cancelled')
        codes = params.getlist('authorization_code')
        if len(codes) != 1 or not codes[0] or len(codes[0]) > 4096:
            return landing('error')
        try:
            subject = await service.identity(codes[0])
        except (ValueError, httpx.HTTPError):
            return landing('error')
        auth = app.state.auth
        user = auth.user_for_zhihu(subject)
        if row[0] is None and user:
            response = landing('login')
            session(user, request, response)
            return response
        if row[0] is not None and user and current_user.get()['id'] != user['id']:
            return landing('error')
        response = landing('choose')
        service.issue(request, response, bound_session=row[0], subject=subject)
        return response

    @app.post(PREFIX + '/complete')
    def complete(body: Choice, request: Request, response: Response):
        service = oauth()
        user = current_user.get()
        row = service.flow(request)
        if not row or not same_session(row[0], request):
            raise HTTPException(409, '授权已过期或账号已切换，请重新授权')
        if body.action == 'link':
            if not user or user['id'] != body.expected_user_id:
                raise HTTPException(409, '请先登录并确认要绑定的原账号')
        elif user or row[0] is not None:
            raise HTTPException(409, '当前已登录，请确认绑定原账号')
        claimed = service.flow(request, consume=True)
        if not claimed:
            raise HTTPException(409, '此授权已处理，请重新授权')
        if body.action == 'link':
            response.delete_cookie(FLOW_COOKIE, path='/api/auth', secure=service.secure_cookie, httponly=True, samesite='lax')
            return app.state.auth.bind_zhihu(user['id'], claimed[1])
        created = app.state.auth.create_zhihu_user(claimed[1])
        return session(created, request, response)

    @app.post(PREFIX + '/cancel')
    def cancel(request: Request, response: Response):
        app.state.zhihu_oauth.cancel(request, response)
        return {'ok': True}
