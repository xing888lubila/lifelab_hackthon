import os
import secrets
import unittest
from unittest.mock import patch


class IsolatedAuthTestCase(unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.dict(os.environ, {
            'LIFELAB_ADMIN_PASSWORD': secrets.token_urlsafe(32),
            'LIFELAB_ADMIN_INVITE': secrets.token_urlsafe(32),
        }))


def login_test_client(client):
    response=client.post('/api/auth/login',json={'username':'ailifelab','password':os.environ['LIFELAB_ADMIN_PASSWORD']})
    assert response.status_code==200,response.text
    response=client.put('/api/auth/model-key',json={'api_key':'fixture-test-key-placeholder'})
    assert response.status_code==200,response.text
