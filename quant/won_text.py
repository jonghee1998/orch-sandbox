"""원화 금액(정수)과 억·만 단위 글을 서로 바꾼다. 화면 글에만 쓰는 계산이다."""
from __future__ import annotations

import re

_NUM = r"([0-9][0-9,]*)"
_WON = re.compile(rf"(-?)(?:{_NUM}억)?\s*(?:{_NUM}만)?\s*{_NUM}?\s*원")


def won_text(n: int | None) -> str:
    """1250000 → "125만 원". 값이 없으면 "-"."""
    if n is None:
        return "-"
    sign = "-" if n < 0 else ""
    man_all, won = divmod(abs(n), 10_000)
    eok, man = divmod(man_all, 10_000)
    parts = [f"{v:,}{unit}" for v, unit in ((eok, "억"), (man, "만")) if v]
    if won or not parts:
        parts.append(f"{won:,}원")
    else:
        parts.append("원")
    return sign + " ".join(parts)


def won_value(text: str | None) -> int | None:
    """ "125만 원" → 1250000. 값이 없거나 읽을 수 없는 글이면 None."""
    m = _WON.fullmatch((text or "").strip())
    if m is None or not any(m.group(2, 3, 4)):
        return None
    eok, man, won = (int((g or "0").replace(",", "")) for g in m.group(2, 3, 4))
    total = eok * 100_000_000 + man * 10_000 + won
    return -total if m.group(1) else total
