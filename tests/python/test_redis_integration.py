"""Optional real Redis checks. Use only an isolated local test instance."""
from concurrent.futures import ThreadPoolExecutor
import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app.infrastructure.cache import RedisCache
from app.main import create_app
from app.settings import Settings

URL=os.getenv('REDIS_TEST_URL')
pytestmark=pytest.mark.skipif(not URL,reason='Set REDIS_TEST_URL to an isolated local Redis')


def test_live_redis_json_roundtrip_and_ttl():
    cache=RedisCache(URL)
    key='qinghe:test:'+uuid4().hex
    try:
        cache.set_json(key,{'count':3},15)
        assert cache.get_json(key)=={'count':3}
        assert 0<cache.client.ttl(key)<=15
        assert cache.available is True
    finally:
        cache.client.delete(key);cache.client.close()


def test_live_redis_handles_parallel_authenticated_stats_and_db_invalidation(tmp_path):
    app=create_app(Settings(database_url='sqlite:///'+str(tmp_path/'parallel.db'),mock_login_enabled=True,admin_bootstrap_code='redis-test-admin-only',cache_backend='redis',redis_url=URL))
    with TestClient(app) as client:
        token=client.post('/api/auth/mock-login',json={'code':'redis-test-admin-only'}).json()['access_token']
        headers={'Authorization':'Bearer '+token}
        initial=client.get('/api/admin/stats',headers=headers)
        assert initial.status_code==200
        with ThreadPoolExecutor(max_workers=8) as pool:
            responses=list(pool.map(lambda _:client.get('/api/admin/stats',headers=headers),range(64)))
        assert all(r.status_code==200 and r.json()['cache_hit'] for r in responses)
        assert len({r.json()['revision'] for r in responses})==1
        other=client.post('/api/auth/mock-login',json={'code':'redis-student-new-account'})
        assert other.status_code==200
        fresh=client.get('/api/admin/stats',headers=headers).json()
        assert fresh['revision']>initial.json()['revision']
        assert fresh['cache_hit'] is False and fresh['users']==2
