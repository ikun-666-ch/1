"""SQLAlchemy stores identity decisions, uniqueness and audit atomically."""
from __future__ import annotations
from pathlib import Path
from uuid import uuid4
from sqlalchemy import Boolean, CheckConstraint, Float, ForeignKey, Integer, String, Text, create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def ident() -> str:
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=ident)
    openid: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(50))
    role: Mapped[str] = mapped_column(String(16), default="user")
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)


class LoginSession(Base):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[float] = mapped_column(Float)


class CourierApplication(Base):
    __tablename__ = "courier_applications"
    __table_args__ = (
        CheckConstraint("length(student_id)=14 AND student_id NOT GLOB '*[^0-9]*'", name="application_student_id_ascii14"),
        CheckConstraint("status IN ('pending','approved','rejected')", name="application_status"),
    )
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=ident)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), unique=True)
    student_id: Mapped[str] = mapped_column(String(14))
    full_name: Mapped[str] = mapped_column(String(50))
    college: Mapped[str] = mapped_column(String(80))
    evidence_type: Mapped[str] = mapped_column(String(32))
    evidence_reference: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    rejection_reason: Mapped[str] = mapped_column(Text, default="")
    submitted_at: Mapped[float] = mapped_column(Float)
    reviewed_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class StudentIdentity(Base):
    __tablename__ = "student_identities"
    __table_args__ = (CheckConstraint("length(student_id)=14 AND student_id NOT GLOB '*[^0-9]*'", name="verified_student_id_ascii14"),)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(14), unique=True)
    application_id: Mapped[str] = mapped_column(ForeignKey("courier_applications.id"), unique=True)
    verified_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    verified_at: Mapped[float] = mapped_column(Float)
    method: Mapped[str] = mapped_column(String(32), default="manual_review")


class IdentityAudit(Base):
    __tablename__ = "identity_audits"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=ident)
    application_id: Mapped[str] = mapped_column(ForeignKey("courier_applications.id"), index=True)
    reviewer_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    decision: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(Text, default="")
    campus_student_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    occurred_at: Mapped[float] = mapped_column(Float)
    application_version: Mapped[int] = mapped_column(Integer)


class CacheRevision(Base):
    __tablename__ = "cache_revisions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)


def build_engine(url: str) -> Engine:
    if url.startswith("sqlite:///") and not url.endswith(":memory:"):
        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
    options = {"check_same_thread": False, "timeout": 10} if url.startswith("sqlite:") else {}
    engine = create_engine(url, connect_args=options, pool_pre_ping=True)
    if url.startswith("sqlite:"):
        @event.listens_for(engine, "connect")
        def sqlite_pragmas(connection, _record) -> None:
            cursor = connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA busy_timeout=10000")
            cursor.close()
    return engine


def session_factory(engine: Engine) -> sessionmaker:
    return sessionmaker(engine, expire_on_commit=False)
