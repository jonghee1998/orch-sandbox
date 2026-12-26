"""경과 시간(초, 정수)과 일·시간·분·초 글을 서로 바꾼다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re

_UNITS = ((86_400, "일"), (3_600, "시간"), (60, "분"), (1, "초"))
_SPAN = re.compile(r"(-?)" + r"\s*".join(rf"(?:([0-9]+){unit})?" for _, unit in _UNITS))


def span_text(n: int | str | None) -> str:
    """3900 → "1시간 5분". 값이 없으면(None이나 빈 글) "-"."""
    if n is None or n == "":
        return "-"
    parts, rest = [], abs(n)
    for size, unit in _UNITS:
        v, rest = divmod(rest, size)
        if v:
            parts.append(f"{v}{unit}")
    return ("-" if n < 0 else "") + (" ".join(parts) or "0초")


def span_value(text: str | None) -> int | None:
    """ "1시간 5분" → 3900. 값이 없거나 읽을 수 없는 글이면 None."""
    m = _SPAN.fullmatch((text or "").strip())
    if m is None or not any(m.groups()[1:]):
        return None
    total = sum(int(g or "0") * size for g, (size, _) in zip(m.groups()[1:], _UNITS))
    return -total if m.group(1) else total
