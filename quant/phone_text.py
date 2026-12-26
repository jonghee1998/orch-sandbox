"""한국 전화번호 글을 줄표가 든 같은 꼴로 맞추고 종류를 알려 준다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re

# 네 종류에 들지 않는 번호(070·080 등)는 자릿수가 맞아도 읽지 않는다.
_KINDS = (
    ("휴대전화", re.compile(r"(010)([0-9]{4})([0-9]{4})|(01[16-9])([0-9]{3,4})([0-9]{4})")),
    ("서울", re.compile(r"(02)([0-9]{3,4})([0-9]{4})")),
    ("지역", re.compile(r"(03[1-3]|04[1-4]|05[1-5]|06[1-4])([0-9]{3,4})([0-9]{4})")),
    ("대표번호", re.compile(r"(1[568][0-9]{2})([0-9]{4})")),
)


def _read(s: str | None) -> tuple[str, str] | None:
    """(종류, 맞춘 글). 빈칸과 줄표는 빼고 읽는다. 값이 없거나 읽을 수 없으면 None."""
    digits = re.sub(r"[\s-]", "", s or "")
    for kind, pattern in _KINDS:
        m = pattern.fullmatch(digits)
        if m:
            return kind, "-".join(g for g in m.groups() if g)
    return None


def phone_text(s: str | None) -> str | None:
    """ "15880000" → "1588-0000". 값이 없거나 자릿수가 안 맞으면 None."""
    found = _read(s)
    return found[1] if found else None


def phone_kind(s: str | None) -> str | None:
    """ "15880000" → "대표번호". 휴대전화·서울·지역·대표번호 중 하나이고, 읽을 수 없으면 None."""
    found = _read(s)
    return found[0] if found else None
