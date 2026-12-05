"""Exercise the full HTTP login flow with a local substitute for the Zhihu service."""
import secrets
import tempfile
import time
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi.testclient import TestClient

from auth_helpers import IsolatedAuthTestCase
from backend.app import create_app
from backend.config import Settings


SITE = 'https://lifelab.example'
OAUTH = '/api/auth/zhihu'
CALLBACK = SITE + OAUTH + '/callback'


class ZhihuOAuthTests(IsolatedAuthTestCase):
    def setUp(self):
        super().setUp()
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.password = secrets.token_urlsafe(24)
        self.app_key = secrets.token_urlsafe(24)
        self.access_token = secrets.token_urlsafe(24)
        self.uid = 9_007_199_254_740_997  # Larger than the range of exact JavaScript integers.
        self.requests = []
        self.provider_error = None
        self.wrap_payload = False

    def launch(self, enabled=True):
        options = {
            'zhihu_oauth_app_id': '12345',
            'zhihu_oauth_app_key': self.app_key,
            'zhihu_oauth_redirect_uri': CALLBACK,
        } if enabled else {}
        self.settings = Settings(data_dir=Path(self.directory), **options)
        self.app = create_app(self.settings)
        self.client = self.enterContext(TestClient(self.app, base_url=SITE, follow_redirects=False))
        if enabled:
            mock = httpx.AsyncClient(transport=httpx.MockTransport(self.provider))
            self.addCleanup(self.client.portal.call, mock.aclose)
            self.app.state.zhihu_oauth.client = mock

    def provider(self, request):
        self.assertEqual(request.url.scheme, 'https')
        self.assertEqual(request.url.host, 'openapi.zhihu.com')
        path = request.url.path
        self.requests.append(path)
        def payload(data):
            return httpx.Response(200, json={'code': 20000, 'data': data} if self.wrap_payload else data)

        if self.provider_error and path == self.provider_error[0]:
            return httpx.Response(self.provider_error[1], json=self.provider_error[2])
        if path == '/access_token':
            self.assertEqual(request.method, 'POST')
            self.assertFalse(request.url.query)
            fields = parse_qs(request.content.decode())
            self.assertEqual(fields['app_id'], ['12345'])
            self.assertEqual(fields['app_key'], [self.app_key])
            self.assertEqual(fields['grant_type'], ['authorization_code'])
            self.assertEqual(fields['redirect_uri'], [CALLBACK])
            self.assertEqual(fields['code'], [self.last_code])
            return payload({'access_token': self.access_token})
        if path == '/user':
            self.assertEqual(request.method, 'GET')
            self.assertFalse(request.url.query)
            self.assertEqual(request.headers['authorization'], 'Bearer ' + self.access_token)
            return payload({'uid': self.uid, 'name': 'same-user'})
        self.fail('Unexpected Zhihu endpoint: ' + path)

    def status(self):
        result = self.client.get(OAUTH + '/status')
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def me(self):
        return self.client.get('/api/auth/me').json()

    def password_auth(self, action, name):
        response = self.client.post('/api/auth/' + action, json={'username': name, 'password': self.password})
        self.assertEqual(response.status_code, 201 if action == 'register' else 200, response.text)
        return response.json()

    def start(self, binding=False):
        if binding:
            response = self.client.post(OAUTH + '/bind/start')
            self.assertEqual(response.status_code, 200, response.text)
            url = response.json()['url']
        else:
            response = self.client.get(OAUTH + '/start')
            self.assertTrue(response.is_redirect, response.text)
            url = response.headers['location']
        query = parse_qs(urlsplit(url).query)
        self.assertEqual((urlsplit(url).scheme, urlsplit(url).netloc, urlsplit(url).path),
                         ('https', 'openapi.zhihu.com', '/authorize'))
        self.assertEqual(query['redirect_uri'], [CALLBACK])
        self.assertEqual(query['app_id'], ['12345'])
        self.assertEqual(query['response_type'], ['code'])
        self.assertNotIn(self.app_key, url)
        return query['state'][0]

    def callback(self, state=None, client=None, headers=None):
        code = secrets.token_urlsafe(16)
        self.last_code = code
        params = {'authorization_code': code}
        if state is not None:
            params['state'] = state
        response = (client or self.client).get(OAUTH + '/callback', params=params, headers=headers)
        self.assertTrue(response.is_redirect, response.text)
        url = response.headers['location']
        self.assertIn(urlsplit(url).netloc, ('', urlsplit(SITE).netloc))
        for secret in (self.app_key, self.access_token, code):
            self.assertNotIn(secret, url)
        return parse_qs(urlsplit(url).query)['zhihu'][0]

    def complete(self, action, expected_id=None):
        payload = {'action': action}
        if expected_id is not None:
            payload['expected_user_id'] = expected_id
        return self.client.post(OAUTH + '/complete', json=payload)

    def test_disabled_provider_keeps_password_login_and_signup_available(self):
        self.launch(enabled=False)
        self.assertFalse(self.status()['enabled'])
        original = self.password_auth('register', 'password-only')
        self.client.post('/api/auth/logout')
        self.assertEqual(self.password_auth('login', 'password-only')['id'], original['id'])
        self.assertEqual(self.me()['id'], original['id'])

    def test_state_is_required_must_match_and_expires_server_side(self):
        self.launch()
        self.start()
        self.assertEqual(self.callback(), 'error')
        self.start()
        self.assertEqual(self.callback(secrets.token_urlsafe(24)), 'error')
        state = self.start()
        cookie = self.client.get(OAUTH + '/status').request.headers['cookie']
        with patch('time.time', return_value=time.time() + 24 * 60 * 60):
            self.assertEqual(self.callback(state, headers={'cookie': cookie}), 'error')
        self.assertEqual(self.requests, [])
        self.assertFalse(self.status()['pending'])
        self.assertIsNone(self.me())

    def test_first_authorization_needs_a_choice_then_bound_login_uses_same_id(self):
        self.launch()
        state = self.start()
        self.assertEqual(self.callback(state), 'choose')
        self.assertIsNone(self.me())
        self.assertTrue(self.status()['pending'])
        created = self.complete('create')
        self.assertEqual(created.status_code, 200, created.text)
        user = created.json()
        self.assertEqual(user['role'], 'user')
        self.assertTrue(self.status()['linked'])
        self.assertFalse(self.status()['pending'])
        self.assertEqual(self.me()['id'], user['id'])
        self.assertGreaterEqual(self.complete('create').status_code, 400)
        self.client.post('/api/auth/logout')
        self.assertEqual(self.callback(state), 'error')
        self.assertEqual(len(self.requests), 2)
        self.assertIsNone(self.me())
        self.assertEqual(self.callback(self.start()), 'login')
        self.assertEqual(self.me()['id'], user['id'])
        self.assertEqual(len(self.requests), 4)

    def test_copied_state_cannot_consume_the_original_browsers_authorization(self):
        self.launch()
        state = self.start()
        # A second cookie jar uses the same server lifespan.
        outsider = TestClient(self.app, base_url=SITE, follow_redirects=False)
        self.addCleanup(outsider.close)
        self.assertEqual(self.callback(state, outsider), 'error')
        self.assertEqual(self.requests, [])
        self.assertEqual(self.callback(state), 'choose')
        self.assertEqual(self.callback(state), 'error')
        self.assertEqual(self.requests, ['/access_token', '/user'])
        self.assertTrue(self.status()['pending'])

    def test_explicit_password_account_link_preserves_private_records(self):
        self.wrap_payload = True
        self.launch()
        original = self.password_auth('register', 'same-user')
        owner = original['id']
        saved = self.app.state.store.create('我的历史探索记录', self.settings, owner_id=owner)
        self.client.post('/api/auth/logout')
        self.assertEqual(self.callback(self.start()), 'choose')
        self.assertGreaterEqual(self.complete('link', owner).status_code, 400)
        self.assertEqual(self.password_auth('login', 'same-user')['id'], owner)
        self.assertFalse(self.status()['linked'])
        linked = self.complete('link', owner)
        self.assertEqual(linked.status_code, 200, linked.text)
        self.assertEqual(linked.json()['id'], owner)
        self.client.post('/api/auth/logout')
        self.assertEqual(self.callback(self.start()), 'login')
        self.assertEqual(self.me()['username'], 'same-user')
        self.assertEqual([row['id'] for row in self.client.get('/api/runs').json()], [saved['id']])
        self.client.post('/api/auth/logout')
        self.assertEqual(self.password_auth('login', 'same-user')['id'], owner)

    def test_starting_a_bind_then_leaving_the_account_cannot_bind_another_account(self):
        self.launch()
        alice = self.password_auth('register', 'alice')
        state = self.start(binding=True)
        self.client.post('/api/auth/logout')
        self.assertEqual(self.callback(state), 'error')
        self.assertIsNone(self.me())
        self.password_auth('login', 'alice')
        state = self.start(binding=True)
        bob = self.password_auth('register', 'bob')
        self.assertEqual(self.callback(state), 'error')
        self.assertEqual(self.me()['id'], bob['id'])
        self.assertFalse(self.status()['linked'])
        self.assertFalse(self.app.state.auth.user(alice['id'])['zhihu_linked'])

    def test_old_confirmation_after_password_user_switch_cannot_bind_current_account(self):
        self.launch()
        alice = self.password_auth('register', 'alice')
        bob = self.password_auth('register', 'bob')
        self.client.post('/api/auth/logout')
        self.assertEqual(self.callback(self.start()), 'choose')
        self.password_auth('login', 'alice')
        self.assertTrue(self.status()['pending'])
        self.password_auth('login', 'bob')
        self.assertGreaterEqual(self.complete('link', alice['id']).status_code, 400)
        self.assertGreaterEqual(self.complete('link', bob['id']).status_code, 400)
        self.assertEqual(self.me()['id'], bob['id'])
        self.assertFalse(self.status()['linked'])
        self.assertIsNone(self.app.state.auth.user_for_zhihu(str(self.uid)))

    def test_cancelling_first_login_discards_confirmation(self):
        self.launch()
        self.assertEqual(self.callback(self.start()), 'choose')
        self.assertEqual(self.client.post(OAUTH + '/cancel').status_code, 200)
        self.assertFalse(self.status()['pending'])
        self.assertGreaterEqual(self.complete('create').status_code, 400)
        self.assertIsNone(self.me())

    def test_provider_errors_and_incomplete_or_ambiguous_identities_fail_closed(self):
        self.launch()
        responses = [
            ('/access_token', 503, {'message': 'temporarily unavailable'}),
            ('/access_token', 200, {'code': 401, 'data': {'access_token': self.access_token}}),
            ('/access_token', 200, {'error': 'invalid_grant', 'access_token': self.access_token}),
            ('/access_token', 200, {'data': {}}),
            ('/user', 401, {}),
            ('/user', 200, {'code': 403, 'data': {'uid': self.uid}}),
            ('/user', 200, {'error': 'access_denied', 'message': 'authorization denied', 'uid': self.uid}),
            ('/user', 200, {'data': {'name': 'same-user'}}),
            ('/user', 200, {'data': {'uid': True}}),
            ('/user', 200, {'uid': 2**63}),
        ]
        for failure in responses:
            with self.subTest(endpoint=failure[0], status=failure[1], data=list(failure[2])):
                self.provider_error = failure
                self.assertEqual(self.callback(self.start()), 'error')
                self.assertIsNone(self.me())
                self.assertFalse(self.status()['pending'])

    def test_binding_from_account_settings_needs_confirmation_and_refuses_other_owner(self):
        self.launch()
        alice = self.password_auth('register', 'alice')
        self.assertEqual(self.callback(self.start(binding=True)), 'choose')
        self.assertFalse(self.status()['linked'])
        linked = self.complete('link', alice['id'])
        self.assertEqual(linked.status_code, 200, linked.text)
        self.assertEqual(linked.json()['id'], alice['id'])
        bob = self.password_auth('register', 'bob')
        self.assertEqual(self.callback(self.start(binding=True)), 'error')
        self.assertEqual(self.me()['id'], bob['id'])
        self.assertFalse(self.status()['linked'])
        self.assertEqual(self.app.state.auth.user_for_zhihu(str(self.uid))['id'], alice['id'])

    def test_anonymous_authorization_cannot_change_user_who_signed_in_while_away(self):
        self.launch()
        state = self.start()
        alice = self.password_auth('register', 'alice')
        self.assertEqual(self.callback(state), 'error')
        self.assertEqual(self.me()['id'], alice['id'])
        self.assertFalse(self.status()['pending'])
        self.assertFalse(self.status()['linked'])
        self.assertEqual(self.requests, [])
