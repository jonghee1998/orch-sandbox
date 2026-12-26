"""비율(소수)과 퍼센트 글을 서로 바꾼다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re
from decimal import Decimal

_PERCENT = re.compile(r"(-?[0-9]+(?:\.[0-9]+)?)\s*%")


def percent_text(x: float | str | None) -> str:
    """0.123 → "12.3%". 소수 첫째 자리까지 쓴다. 값이 없으면(None이나 빈 글) "-"."""
    if x is None or x == "":
        return "-"
    return f"{x:z.1%}"  # z: 0으로 반올림된 음수를 "-0.0%"로 쓰지 않는다


def percent_value(text: str | None) -> float | None:
    """ "12.3%" → 0.123. 값이 없거나 읽을 수 없는 글이면 None."""
    m = _PERCENT.fullmatch((text or "").strip())
    return float(Decimal(m.group(1)) / 100) if m else None
