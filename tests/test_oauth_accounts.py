import secrets
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

from fastapi import HTTPException

from auth_helpers import IsolatedAuthTestCase
from backend.auth import AuthStore
from backend.companion_models import CompanionMessage
from backend.companion_store import CompanionStore
from backend.config import Settings
from backend.experience_models import JourneyFinish
from backend.experience_store import ExperienceStore
from backend.path_store import PathStore
from backend.store import Store


class ZhihuAccountTests(IsolatedAuthTestCase):
    def setUp(self):
        super().setUp()
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.settings = Settings(data_dir=Path(directory))
        self.store = Store(self.settings.data_dir / 'accounts.db')
        self.auth = AuthStore(self.store)
        self.password = secrets.token_urlsafe(24)

    def test_binding_existing_password_account_preserves_sessions_data_and_ownership(self):
        first = self.auth.register('original-user', self.password, 'user', '')
        owner = first['id']
        self.auth.set_key(owner, 'fixture-personal-model-key')
        self.auth.finish_tutorial(owner, 'home')
        original_session = self.auth.new_session(owner)
        run = self.store.create('验证既有记录的归属', self.settings, owner_id=owner)
        paths = PathStore(self.store)
        path, _ = paths.create(run, {}, [])
        paths.change(path['id'], {'status': 'ready', 'version': 1})
        chat = CompanionStore(paths)
        session = chat.global_session(owner)
        turn, _ = chat.new_turn(session['id'], CompanionMessage(client_message_id='fixture-message', text='保留历史消息'), 100)
        reviews = ExperienceStore(self.store)
        review, _ = reviews.create(path['id'], JourneyFinish(request_id='fixture-review', version=1,
            outcome='paused', reflection='先整理已完成的小任务'), {'sources': [], 'progress_revision': 0})

        # Reopen a database from before the external-identity table existed.
        with self.store.connection() as db:
            db.execute('DROP TABLE auth_identities')
        upgraded = AuthStore(self.store)
        self.assertFalse(upgraded.login(first['username'], self.password)['zhihu_linked'])
        self.assertIsNone(upgraded.user_for_zhihu('11001'))
        self.assertTrue(upgraded.bind_zhihu(owner, '11001')['zhihu_linked'])
        self.assertEqual(upgraded.bind_zhihu(owner, '11001')['id'], owner)
        reopened = AuthStore(self.store)
        linked = reopened.user_for_zhihu('11001')
        self.assertEqual(linked, reopened.login(first['username'], self.password))
        self.assertEqual(linked['id'], owner)
        self.assertEqual(reopened.authenticate(original_session), linked)
        self.assertEqual(reopened.api_key(owner), 'fixture-personal-model-key')
        self.assertEqual(reopened.seen_tutorials(owner), ['home'])
        for resource in (f"/api/runs/{run['id']}", f"/api/paths/{path['id']}",
                         f"/api/companion/turns/{turn['id']}", f"/api/experiences/{review['id']}"):
            self.assertEqual(reopened.resource_owner(resource), owner)
        self.assertEqual(chat.turns(session['id'])['turns'][0]['input']['text'], '保留历史消息')
        self.assertEqual(reviews.get(review['id'])['finish']['reflection'], '先整理已完成的小任务')

    def test_new_accounts_are_explicit_ordinary_users_with_distinct_credentials(self):
        same_name = self.auth.register('12001', self.password, 'user', '')
        self.assertIsNone(self.auth.user_for_zhihu('12001'))
        new = self.auth.create_zhihu_user('12001')
        self.assertNotEqual(new['id'], same_name['id'])
        self.assertNotEqual(new['username'], '12001')
        self.assertEqual(new['role'], 'user')
        self.assertIsNone(new['model_key_source'])
        self.assertEqual(self.auth.user_for_zhihu('12001'), new)
        self.assertFalse(self.auth.login('12001', self.password)['zhihu_linked'])
        with self.assertRaises(HTTPException) as denied:
            self.auth.login(new['username'], self.password)
        self.assertEqual(denied.exception.status_code, 401)

    def test_identity_and_user_bindings_are_both_unique(self):
        users = [self.auth.register(name, self.password, 'user', '') for name in ('first', 'second')]
        barrier = Barrier(2)

        def bind(user):
            barrier.wait(timeout=5)
            try:
                return self.auth.bind_zhihu(user['id'], '13001')['id']
            except HTTPException as exc:
                return exc.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(bind, users))
        owner = self.auth.user_for_zhihu('13001')['id']
        self.assertCountEqual(results, [owner, 409])
        with self.assertRaises(HTTPException) as replacement:
            self.auth.bind_zhihu(owner, '13002')
        self.assertEqual(replacement.exception.status_code, 409)
        self.assertIsNone(self.auth.user_for_zhihu('13002'))
        self.assertEqual(self.auth.user_for_zhihu('13001')['id'], owner)

    def test_concurrent_creations_leave_one_user_and_one_identity(self):
        barrier = Barrier(2)

        def create():
            barrier.wait(timeout=5)
            try:
                return self.auth.create_zhihu_user('14001')['id']
            except HTTPException as exc:
                return exc.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(create) for _ in range(2)]
            results = [future.result() for future in futures]
        self.assertCountEqual(results, [self.auth.user_for_zhihu('14001')['id'], 409])
        with self.store.connection() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM users WHERE role='user'").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM auth_identities WHERE provider='zhihu'").fetchone()[0], 1)
