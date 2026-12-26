"""바이트 수(정수)와 1000 단위 글("1.5 MB")을 서로 바꾼다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re
from decimal import Decimal

_UNITS = ("B", "KB", "MB", "GB", "TB")
_SIZE = re.compile(r"([0-9]+(?:\.[0-9]+)?)\s*(B|KB|MB|GB|TB)")


def size_text(n: int | None) -> str:
    """1500000 → "1.5 MB". 소수 첫째 자리까지 반올림한다. 값이 없으면 "-"."""
    if n is None or n == "":
        return "-"
    if n < 1000:
        return f"{n} B"
    for power, unit in enumerate(_UNITS[1:], start=1):
        base = 1000**power
        tenths = (n * 10 + base // 2) // base
        # 반올림해서 1000.0이 되면 다음 단위로 넘긴다(999,950 → "1.0 MB").
        if tenths < 10_000:
            break
    return f"{tenths // 10}.{tenths % 10} {unit}"


def size_value(text: str | None) -> int | None:
    """ "1.5 MB" → 1500000. 값이 없거나 읽을 수 없는 글이면 None."""
    m = _SIZE.fullmatch((text or "").strip())
    if m is None:
        return None
    return int(Decimal(m.group(1)) * 1000 ** _UNITS.index(m.group(2)))
