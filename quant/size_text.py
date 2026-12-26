"""바이트 수(정수)와 "1.5 MB" 같은 1000 단위 글을 서로 바꾼다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re
from decimal import Decimal, ROUND_HALF_UP

_UNITS = ("B", "KB", "MB", "GB", "TB")
_SIZE = re.compile(r"([0-9]+(?:\.[0-9]+)?)\s*(B|KB|MB|GB|TB)", re.IGNORECASE)
_TENTH = Decimal("0.1")


def size_text(n: int | None) -> str:
    """1500000 → "1.5 MB". 값이 없으면 "-"."""
    if n is None:
        return "-"
    sign = "-" if n < 0 else ""
    n = abs(n)
    if n < 1000:
        return f"{sign}{n} B"
    value, i = Decimal(n), 0
    while value >= 1000 and i < len(_UNITS) - 1:
        value /= 1000
        i += 1
    shown = value.quantize(_TENTH, rounding=ROUND_HALF_UP)
    if shown >= 1000 and i < len(_UNITS) - 1:  # 999.96 KB → 1 MB
        shown = (shown / 1000).quantize(_TENTH, rounding=ROUND_HALF_UP)
        i += 1
    text = f"{shown:f}".removesuffix(".0")
    return f"{sign}{text} {_UNITS[i]}"


def size_value(text: str | None) -> int | None:
    """ "1.5 MB" → 1500000. 값이 없거나 읽을 수 없는 글이면 None."""
    m = _SIZE.fullmatch((text or "").strip())
    if m is None:
        return None
    scale = 1000 ** _UNITS.index(m.group(2).upper())
    return int((Decimal(m.group(1)) * scale).to_integral_value(ROUND_HALF_UP))
