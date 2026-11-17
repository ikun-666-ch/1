import json
import pytest
import redis
from fastapi.testclient import TestClient
from app.infrastructure.cache import MemoryCache, RedisCache
from app.infrastructure.privacy_numbers import DisabledPrivacyNumbers,PrivacyNumberUnavailable
from app.main import create_app
from app.settings import Settings


class RecordingRedis:
    def __init__(self):self.values={};self.expiry={};self.sets=0
    def get(self,key):return self.values.get(key)
    def set(self,key,value,ex):self.values[key]=value;self.expiry[key]=ex;self.sets+=1
    def close(self):pass


class UnavailableRedis:
    def get(self,key):raise redis.ConnectionError('unavailable')
    def set(self,key,value,ex):raise redis.ConnectionError('unavailable')
    def close(self):pass


def test_memory_cache_expires_and_returns_isolated_values(monkeypatch):
    import app.infrastructure.cache as module
    clock=[10.0];monkeypatch.setattr(module,'monotonic',lambda:clock[0])
    cache=MemoryCache();value={'items':{'count':2}}
    cache.set_json('test',value,15);value['items']['count']=0
    assert cache.get_json('test')['items']['count']==2
    clock[0]=25
    assert cache.get_json('test') is None


def test_redis_adapter_sets_expiration_and_recovers_malformed_values():
    fake=RecordingRedis();cache=RedisCache('redis://unused',client=fake)
    cache.set_json('aggregate',{'count':5},15)
    assert fake.expiry['aggregate']==15
    assert cache.get_json('aggregate')=={'count':5}
    fake.values['aggregate']='not-json';assert cache.get_json('aggregate') is None
    fake.values['aggregate']='[]';assert cache.get_json('aggregate') is None
    fake.values['aggregate']='null';assert cache.get_json('aggregate') is None


def test_redis_failure_returns_miss_and_never_raises_into_business_path():
    cache=RedisCache('redis://unused',client=UnavailableRedis())
    assert cache.get_json('stats') is None
    cache.set_json('stats',{'count':2},15)
    assert cache.available is False


def test_real_api_uses_redis_adapter_without_caching_student_numbers_or_permissions(tmp_path):
    app=create_app(Settings(database_url='sqlite:///'+str(tmp_path/'app.db'),mock_login_enabled=True,admin_bootstrap_code='cache-admin-code-0001'))
    fake=RecordingRedis();app.state.cache=RedisCache('redis://unused',client=fake)
    with TestClient(app) as client:
        login=client.post('/api/auth/mock-login',json={'code':'cache-admin-code-0001'}).json()
        headers={'Authorization':'Bearer '+login['access_token']}
        first=client.get('/api/admin/stats',headers=headers);second=client.get('/api/admin/stats',headers=headers)
        assert first.status_code==second.status_code==200
        assert first.json()['cache_hit'] is False and second.json()['cache_hit'] is True
        assert fake.sets==1
        assert all(ttl==15 for ttl in fake.expiry.values())
        assert all('student_id' not in v and 'access_token' not in v and 'evidence' not in v for v in fake.values.values())
        assert client.get('/api/admin/stats').status_code==401
        app.state.cache=RedisCache('redis://unused',client=UnavailableRedis())
        response=client.get('/api/admin/stats',headers=headers)
        assert response.status_code==200 and response.json()['cache_hit'] is False


def test_privacy_number_service_is_disabled_not_fake():
    service=DisabledPrivacyNumbers()
    with pytest.raises(PrivacyNumberUnavailable):service.bind('O1','13800000001','13800000002',123)
    with pytest.raises(PrivacyNumberUnavailable):service.release('unbound')
