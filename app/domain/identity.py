"""School identity rules shared by API/service validation, never inferred from a prefix."""
import re

CAMPUS_NAME = "西安欧亚学院"
STUDENT_ID_LENGTH = 14


def validate_student_id(value: str) -> str:
    if not isinstance(value, str) or re.fullmatch(r"[0-9]{14}", value) is None:
        raise ValueError("学号必须是14位数字字符串，保留开头的0")
    return value


def mask_student_id(value: str) -> str:
    validate_student_id(value)
    return value[:4] + "******" + value[-4:]
