from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from app.domain.identity import validate_student_id

StudentId = Annotated[str, StringConstraints(strict=True, min_length=14, max_length=14, pattern=r"^[0-9]{14}$")]


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MockLogin(InputModel):
    code: str = Field(min_length=8, max_length=200, strict=True)
    display_name: str = Field(default="校园用户", min_length=1, max_length=50)


class ApplicationInput(InputModel):
    student_id: StudentId
    full_name: str = Field(min_length=1, max_length=50)
    college: str = Field(min_length=1, max_length=80)
    evidence_type: Literal["student_card", "enrollment_record"]
    evidence_reference: str = Field(min_length=3, max_length=200)

    @field_validator("student_id")
    @classmethod
    def student_format(cls, value: str) -> str:
        return validate_student_id(value)

    @field_validator("full_name", "college", "evidence_reference")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("字段不可为空白")
        return value.strip()


class ReviewInput(InputModel):
    decision: Literal["approved", "rejected"]
    expected_version: int = Field(ge=1, strict=True)
    campus_student_verified: bool = Field(default=False, strict=True)
    reason: str = Field(default="", max_length=500)
