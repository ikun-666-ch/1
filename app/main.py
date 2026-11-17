"""Authentication, campus-student certification and optional Redis-backed stats.

Run local development explicitly with MOCK_LOGIN_ENABLED=true. This slice does
not claim that mock WeChat codes prove identity or that order APIs are complete.
"""
from __future__ import annotations
from contextlib import asynccontextmanager
import hashlib
import secrets
import time
from typing import Iterator, Literal

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.schemas import ApplicationInput, MockLogin, ReviewInput
from app.database import Base, CacheRevision, CourierApplication, IdentityAudit, LoginSession, StudentIdentity, User, build_engine, session_factory
from app.domain.identity import CAMPUS_NAME, mask_student_id
from app.infrastructure.cache import MemoryCache, RedisCache
from app.infrastructure.privacy_numbers import DisabledPrivacyNumbers
from app.settings import Settings

bearer = HTTPBearer(auto_error=False)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def mock_openid(code: str) -> str:
    return "mock_" + digest(code)


def bump_revision(db: Session) -> None:
    with db.no_autoflush:
        db.execute(update(CacheRevision).where(CacheRevision.id == 1).values(revision=CacheRevision.revision+1))


def application_view(item: CourierApplication, detail: bool = False) -> dict:
    result = {"id":item.id,"user_id":item.user_id,"full_name":item.full_name,"college":item.college,
              "campus":CAMPUS_NAME,"student_id_masked":mask_student_id(item.student_id),
              "status":item.status,"version":item.version,"submitted_at":item.submitted_at,
              "reviewed_at":item.reviewed_at,"rejection_reason":item.rejection_reason}
    if detail:
        result.update(student_id=item.student_id, evidence_type=item.evidence_type, evidence_reference=item.evidence_reference)
    return result


def create_app(settings: Settings | None = None) -> FastAPI:
    config = settings or Settings.from_env()
    engine = build_engine(config.database_url)
    sessions = session_factory(engine)
    cache = RedisCache(config.redis_url) if config.cache_backend == "redis" else MemoryCache()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        Base.metadata.create_all(engine)
        with sessions() as db:
            if db.get(CacheRevision, 1) is None:
                db.add(CacheRevision(id=1, revision=0))
                db.commit()
            if config.admin_bootstrap_code:
                openid = mock_openid(config.admin_bootstrap_code)
                if db.scalar(select(User).where(User.openid == openid)) is None:
                    db.add(User(openid=openid, display_name="系统管理员", role="admin"))
                    bump_revision(db)
                    db.commit()
        yield
        if isinstance(cache, RedisCache):
            cache.client.close()
        engine.dispose()

    application = FastAPI(title="青禾速递 · 学生认证 API", version="0.3.0", lifespan=lifespan)
    application.state.engine = engine
    application.state.session_factory = sessions
    application.state.cache = cache
    application.state.settings = config
    application.state.privacy_numbers = DisabledPrivacyNumbers()

    def database() -> Iterator[Session]:
        with sessions() as session:
            yield session


    def current_user(db: Session = Depends(database), credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> User:
        if credentials is None:
            raise HTTPException(401, "请先登录", headers={"WWW-Authenticate":"Bearer"})
        token = db.get(LoginSession, digest(credentials.credentials))
        if token is None or token.expires_at <= time.time():
            raise HTTPException(401, "登录已失效", headers={"WWW-Authenticate":"Bearer"})
        user = db.get(User, token.user_id)
        if user is None or user.disabled:
            raise HTTPException(403, "账号不可用")
        return user

    def admin_user(user: User = Depends(current_user)) -> User:
        if user.role != "admin":
            raise HTTPException(403, "需要管理员权限")
        return user

    @application.get("/health")
    def health() -> dict:
        return {"status":"ok","scope":"identity-api","mock_login_enabled":config.mock_login_enabled}

    @application.post("/api/auth/mock-login")
    def login(payload: MockLogin, db: Session = Depends(database)) -> dict:
        if not config.mock_login_enabled:
            raise HTTPException(503, "模拟微信登录未启用；真实微信登录将在账号接口阶段接入")
        openid = mock_openid(payload.code)
        user = db.scalar(select(User).where(User.openid == openid))
        if user is None:
            user = User(openid=openid, display_name=payload.display_name.strip() or "校园用户", role="user")
            db.add(user)
            try:
                db.flush()
                bump_revision(db)
            except IntegrityError:
                db.rollback()
                user = db.scalar(select(User).where(User.openid == openid))
                if user is None:
                    raise HTTPException(409, "账号创建冲突，请重试")
        if user.disabled:
            raise HTTPException(403, "账号已停用")
        token = secrets.token_urlsafe(32)
        expires = time.time()+config.session_ttl_seconds
        db.add(LoginSession(token_hash=digest(token), user_id=user.id, expires_at=expires))
        db.commit()
        return {"access_token":token,"token_type":"bearer","expires_at":expires,"user_id":user.id,"role":user.role,"mock":True}

    @application.post("/api/auth/logout", status_code=204)
    def logout(db: Session = Depends(database), user: User = Depends(current_user), credentials: HTTPAuthorizationCredentials = Depends(bearer)) -> None:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(credentials.credentials)))
        db.commit()

    @application.get("/api/me")
    def me(db: Session = Depends(database), user: User = Depends(current_user)) -> dict:
        identity = db.get(StudentIdentity, user.id)  # never read permissions from Redis
        return {"id":user.id,"display_name":user.display_name,"roles":["user"]+(["admin"] if user.role=="admin" else [])+(["courier"] if identity else []),
                "campus":CAMPUS_NAME,"campus_student_verified":identity is not None,
                "student_id_masked":mask_student_id(identity.student_id) if identity else None}

    @application.get("/api/couriers/me/verification")
    def courier_verification(db: Session = Depends(database), user: User = Depends(current_user)) -> dict:
        identity = db.get(StudentIdentity, user.id)
        if identity is None:
            raise HTTPException(403, "请先通过本校学生认证")
        return {"campus":CAMPUS_NAME,"campus_student_verified":True,"student_id_masked":mask_student_id(identity.student_id),
                "verified_at":identity.verified_at,"method":identity.method}

    @application.post("/api/courier-applications", status_code=201)
    def submit_application(payload: ApplicationInput, db: Session = Depends(database), user: User = Depends(current_user)) -> dict:
        if db.get(StudentIdentity, user.id) is not None:
            raise HTTPException(409, "该账号已经完成学生认证")
        previous = db.scalar(select(CourierApplication).where(CourierApplication.user_id == user.id))
        values = payload.model_dump()
        if previous is not None:
            if previous.status != "rejected":
                raise HTTPException(409, "已有待处理或已通过的申请")
            result = db.execute(update(CourierApplication).where(CourierApplication.id==previous.id,
                CourierApplication.status=="rejected",CourierApplication.version==previous.version).values(**values,status="pending",
                version=previous.version+1,rejection_reason="",reviewed_at=None,reviewer_id=None,submitted_at=time.time()).execution_options(synchronize_session=False))
            if result.rowcount != 1:
                db.rollback();raise HTTPException(409,"申请已更新，请刷新")
            item = previous
        else:
            item = CourierApplication(user_id=user.id, submitted_at=time.time(), **values)
            db.add(item)
        bump_revision(db)
        try:
            db.commit()
        except IntegrityError:
            db.rollback();raise HTTPException(409, "申请已存在，请刷新")
        db.refresh(item)
        return application_view(item, detail=True)

    @application.get("/api/courier-applications/me")
    def my_application(db: Session = Depends(database), user: User = Depends(current_user)) -> dict:
        item = db.scalar(select(CourierApplication).where(CourierApplication.user_id==user.id))
        if item is None:
            raise HTTPException(404, "尚未申请代取人认证")
        return application_view(item, detail=True)

    @application.get("/api/admin/courier-applications")
    def list_applications(status: Literal["pending","approved","rejected"] | None = None,
                          limit: int = Query(20,ge=1,le=100), offset: int = Query(0,ge=0),
                          db: Session = Depends(database), admin: User = Depends(admin_user)) -> dict:
        query = select(CourierApplication)
        if status is not None:
            query = query.where(CourierApplication.status==status)
        total = db.scalar(select(func.count()).select_from(query.subquery()))
        rows = db.scalars(query.order_by(CourierApplication.submitted_at, CourierApplication.id).limit(limit).offset(offset)).all()
        return {"total":total,"items":[application_view(item) for item in rows]}

    @application.get("/api/admin/courier-applications/{application_id}")
    def application_detail(application_id: str, db: Session = Depends(database), admin: User = Depends(admin_user)) -> dict:
        item = db.get(CourierApplication, application_id)
        if item is None:
            raise HTTPException(404,"申请不存在")
        result = application_view(item, detail=True)
        result["audit"] = [{"decision":r.decision,"reviewer_id":r.reviewer_id,"reason":r.reason,
                            "campus_student_verified":r.campus_student_verified,"occurred_at":r.occurred_at,
                            "application_version":r.application_version} for r in db.scalars(select(IdentityAudit).where(IdentityAudit.application_id==item.id).order_by(IdentityAudit.occurred_at)).all()]
        return result

    @application.post("/api/admin/courier-applications/{application_id}/review")
    def review_application(application_id: str, payload: ReviewInput, db: Session = Depends(database), admin: User = Depends(admin_user)) -> dict:
        if payload.decision=="approved" and not payload.campus_student_verified:
            raise HTTPException(422,"请先核对申请人与本校在读身份，学号格式正确不等于学籍认证")
        if payload.decision=="rejected" and not payload.reason.strip():
            raise HTTPException(422,"驳回时必须填写原因")
        item = db.get(CourierApplication, application_id)
        if item is None:
            raise HTTPException(404,"申请不存在")
        owner = db.get(User,item.user_id)
        if owner is None or owner.disabled:
            raise HTTPException(409,"申请账号已停用，不能审核")
        now = time.time()
        updated = db.execute(update(CourierApplication).where(CourierApplication.id==application_id,
            CourierApplication.status=="pending",CourierApplication.version==payload.expected_version).values(
            status=payload.decision,reviewed_at=now,reviewer_id=admin.id,version=CourierApplication.version+1,
            rejection_reason=payload.reason.strip() if payload.decision=="rejected" else "").execution_options(synchronize_session=False))
        if updated.rowcount != 1:
            db.rollback();raise HTTPException(409,"申请已处理或版本已变化，请刷新")
        if payload.decision=="approved":
            db.add(StudentIdentity(user_id=item.user_id,student_id=item.student_id,application_id=item.id,verified_by=admin.id,verified_at=now))
        db.add(IdentityAudit(application_id=item.id,reviewer_id=admin.id,decision=payload.decision,reason=payload.reason.strip(),
                             campus_student_verified=payload.campus_student_verified if payload.decision=="approved" else False,
                             occurred_at=now,application_version=payload.expected_version))
        bump_revision(db)
        try:
            db.commit()
        except IntegrityError:
            db.rollback();raise HTTPException(409,"该学号已绑定已认证账号，或申请已被处理")
        db.refresh(item)
        return application_view(item, detail=True)

    @application.get("/api/admin/stats")
    def statistics(db: Session = Depends(database), admin: User = Depends(admin_user)) -> dict:
        revision = db.scalar(select(CacheRevision.revision).where(CacheRevision.id==1)) or 0
        key = f"qinghe:{digest(config.database_url)[:12]}:admin-stats:v1:{revision}"
        hit = application.state.cache.get_json(key)
        if hit is not None:
            return {**hit,"cache_hit":True,"revision":revision}
        counts = {state:db.scalar(select(func.count()).select_from(CourierApplication).where(CourierApplication.status==state)) for state in ["pending","approved","rejected"]}
        value = {"users":db.scalar(select(func.count()).select_from(User)),"applications":counts,
                 "verified_couriers":db.scalar(select(func.count()).select_from(StudentIdentity))}
        application.state.cache.set_json(key,value,config.cache_ttl_seconds)
        return {**value,"cache_hit":False,"revision":revision}

    @application.get("/api/admin/capabilities")
    def capabilities(admin: User = Depends(admin_user)) -> dict:
        return {"student_verification":{"campus":CAMPUS_NAME,"student_id_digits":14,"method":"manual_review","school_sso_connected":False},
                "cache":{"configured_backend":config.cache_backend,"redis_available":getattr(cache,"available",None),"stats_ttl_seconds":config.cache_ttl_seconds,
                         "authorization_cached":False},
                "privacy_numbers":{"enabled":False,"provider":"disabled","reason":"尚未开通服务商号码资源和订单绑定，不返回虚拟可拨打号码"}}

    return application


app = create_app()
