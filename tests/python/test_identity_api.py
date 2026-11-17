from concurrent.futures import ThreadPoolExecutor
import time
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from app.database import CourierApplication, IdentityAudit, LoginSession, StudentIdentity, User
from app.domain.identity import validate_student_id
from app.main import create_app
from app.settings import Settings

ADMIN_CODE='random-test-admin-code-0001'


@pytest.fixture
def api(tmp_path):
    app=create_app(Settings(database_url='sqlite:///'+str(tmp_path/'identity.db'),mock_login_enabled=True,admin_bootstrap_code=ADMIN_CODE))
    with TestClient(app) as client:
        yield client,app


def login(client,code='student-login-code-0001'):
    response=client.post('/api/auth/mock-login',json={'code':code})
    assert response.status_code==200,response.text
    result=response.json()
    return {'Authorization':'Bearer '+result['access_token']},result


def apply(client,headers,student_id='00000000000001'):
    return client.post('/api/courier-applications',headers=headers,json={'student_id':student_id,'full_name':'测试同学','college':'测试学院','evidence_type':'enrollment_record','evidence_reference':'private-evidence-reference-001'})


def approve(client,headers,item,**override):
    payload={'decision':'approved','expected_version':item['version'],'campus_student_verified':True,**override}
    return client.post('/api/admin/courier-applications/'+item['id']+'/review',headers=headers,json=payload)


@pytest.mark.parametrize('value',['1234567890123','123456789012345','0000000000000A','１２３４５６７８９０１２３４','00000000000001\n',12345678901234,None])
def test_server_rejects_non_fourteen_digit_strings(api,value):
    client,_=api;headers,_=login(client)
    assert apply(client,headers,value).status_code==422


def test_leading_zeros_preserved_and_format_alone_does_not_grant_courier(api):
    client,app=api;student,_=login(client)
    response=apply(client,student);assert response.status_code==201
    assert response.json()['student_id']=='00000000000001'
    me=client.get('/api/me',headers=student).json()
    assert me['campus_student_verified'] is False and me['roles']==['user']
    assert client.get('/api/couriers/me/verification',headers=student).status_code==403
    with app.state.session_factory() as db:
        assert db.scalar(select(CourierApplication.student_id))=='00000000000001'
        assert db.scalar(select(StudentIdentity)) is None


def test_approval_requires_admin_and_explicit_campus_verification(api):
    client,app=api;student,_=login(client);item=apply(client,student).json()
    assert approve(client,student,item).status_code==403
    admin,_=login(client,ADMIN_CODE)
    assert approve(client,admin,item,campus_student_verified=False).status_code==422
    assert client.get('/api/admin/courier-applications',headers=student).status_code==403
    assert client.get('/api/admin/courier-applications').status_code==401
    result=approve(client,admin,item);assert result.status_code==200,result.text
    me=client.get('/api/me',headers=student).json()
    assert me['campus_student_verified'] and 'courier' in me['roles']
    assert client.get('/api/couriers/me/verification',headers=student).status_code==200
    assert 'student_id' not in me
    listed=client.get('/api/admin/courier-applications',headers=admin).json()['items'][0]
    assert listed['student_id_masked']=='0000******0001' and 'evidence_reference' not in listed and 'student_id' not in listed
    detail=client.get('/api/admin/courier-applications/'+item['id'],headers=admin).json()
    assert len(detail['audit'])==1 and detail['audit'][0]['campus_student_verified']


def test_unique_verified_student_number_rolls_back_conflicting_review(api):
    client,app=api;admin,_=login(client,ADMIN_CODE)
    a,_=login(client,'student-account-0001');b,_=login(client,'student-account-0002')
    first=apply(client,a).json();second=apply(client,b).json()
    assert approve(client,admin,first).status_code==200
    assert approve(client,admin,second).status_code==409
    assert client.get('/api/courier-applications/me',headers=b).json()['status']=='pending'
    assert client.get('/api/me',headers=b).json()['campus_student_verified'] is False
    with app.state.session_factory() as db:
        assert len(db.scalars(select(StudentIdentity)).all())==1
        assert len(db.scalars(select(IdentityAudit)).all())==1


def test_two_simultaneous_reviewers_cannot_duplicate_approval(api):
    client,app=api;admin,_=login(client,ADMIN_CODE);student,_=login(client)
    item=apply(client,student).json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes=list(pool.map(lambda _:approve(client,admin,item).status_code,range(2)))
    assert sorted(codes)==[200,409]
    with app.state.session_factory() as db:
        assert len(db.scalars(select(IdentityAudit)).all())==1
        assert len(db.scalars(select(StudentIdentity)).all())==1


def test_rejection_reason_required_resubmit_versions_and_audit_preserved(api):
    client,_=api;student,_=login(client);admin,_=login(client,ADMIN_CODE)
    item=apply(client,student).json()
    payload={'decision':'rejected','expected_version':1,'reason':'  '}
    url='/api/admin/courier-applications/'+item['id']+'/review'
    assert client.post(url,headers=admin,json=payload).status_code==422
    payload['reason']='请补充在读证明'
    assert client.post(url,headers=admin,json=payload).status_code==200
    resubmitted=apply(client,student).json()
    assert resubmitted['id']==item['id'] and resubmitted['version']==3
    assert approve(client,admin,item).status_code==409
    assert approve(client,admin,resubmitted).status_code==200
    detail=client.get('/api/admin/courier-applications/'+item['id'],headers=admin).json()
    assert [r['decision'] for r in detail['audit']]==['rejected','approved']


def test_client_cannot_elevate_role_or_read_other_application(api):
    client,_=api
    assert client.post('/api/auth/mock-login',json={'code':'student-code','role':'admin'}).status_code==422
    student,_=login(client);apply(client,student)
    other,_=login(client,'other-student-code')
    assert client.get('/api/courier-applications/me',headers=other).status_code==404


def test_tokens_are_hashed_and_revoked_or_expired_sessions_fail(api):
    client,app=api;headers,result=login(client)
    with app.state.session_factory() as db:
        stored=db.scalar(select(LoginSession));assert stored.token_hash!=result['access_token']
    assert client.post('/api/auth/logout',headers=headers).status_code==204
    assert client.get('/api/me',headers=headers).status_code==401
    headers,_=login(client)
    with app.state.session_factory() as db:
        db.execute(update(LoginSession).values(expires_at=time.time()-1));db.commit()
    assert client.get('/api/me',headers=headers).status_code==401


def test_disabled_user_is_checked_in_database_on_every_request(api):
    client,app=api;headers,result=login(client)
    with app.state.session_factory() as db:
        db.execute(update(User).where(User.id==result['user_id']).values(disabled=True));db.commit()
    assert client.get('/api/me',headers=headers).status_code==403


def test_stats_cache_revision_changes_in_same_transaction_as_application_and_review(api):
    client,_=api;admin,_=login(client,ADMIN_CODE);student,_=login(client)
    first=client.get('/api/admin/stats',headers=admin).json()
    assert first['cache_hit'] is False
    assert client.get('/api/admin/stats',headers=admin).json()['cache_hit'] is True
    item=apply(client,student).json()
    second=client.get('/api/admin/stats',headers=admin).json()
    assert second['revision']>first['revision'] and second['applications']['pending']==1 and second['cache_hit'] is False
    assert approve(client,admin,item).status_code==200
    third=client.get('/api/admin/stats',headers=admin).json()
    assert third['revision']>second['revision'] and third['verified_couriers']==1 and third['applications']['pending']==0


def test_mock_login_defaults_off_and_capabilities_are_honest(tmp_path):
    app=create_app(Settings(database_url='sqlite:///'+str(tmp_path/'off.db')))
    with TestClient(app) as client:
        assert client.post('/api/auth/mock-login',json={'code':'not-a-real-wechat-code'}).status_code==503


def test_capabilities_never_expose_provider_numbers_or_redis_secrets(api):
    client,_=api;admin,_=login(client,ADMIN_CODE)
    response=client.get('/api/admin/capabilities',headers=admin)
    value=response.json()
    assert value['privacy_numbers']['enabled'] is False
    assert value['student_verification']['student_id_digits']==14
    assert value['student_verification']['school_sso_connected'] is False
    assert value['cache']['authorization_cached'] is False
    assert 'redis_url' not in response.text
