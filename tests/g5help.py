"""G5 합성 자료: 거래정지·상장폐지·재개·지수 편입/제외·1일 구멍이 섞인 가짜 종목 여덟 개 안팎, 구간 하나(설계 #816 G5). 가짜 값만."""
import numpy as np
import pandas as pd
from bohelp import KR_IDX, KR_US_IDX, US_IDX, Bars, D, kr_raw, post_bars, up, us_raw

from quant.dl import members as M
from quant.lab.track import bodata as BD
from quant.lab.track import breakout as BK
from quant.lab.track import cutcheck as CP

S = US_IDX.get_loc(D("2003-03-31"))
K = KR_IDX.get_loc(D("2011-03-15"))
SPANS = {"us": [(US_IDX[S - 3], US_IDX[S + 45])], "kr": [(D("2011-03-10"), D("2011-04-29"))]}


def planted(idx, s, **kw):
    return Bars(idx).plant(s, **kw)


def us_data():
    """미국: 돌파 뒤 목표·추세선 이탈까지 가는 종목, 줄이 영영 끊기는 종목, 이틀 구멍, 구간 안에 편입·편출되는 종목, 늘 후보인 종목."""
    bars = {"TEST01": post_bars(US_IDX, S), "TEST02": planted(US_IDX, S + 2).cut(S + 10), "TEST03": planted(US_IDX, S + 4).drop(S + 9).drop(S + 10),
            "TEST04": Bars(US_IDX), "TEST05": Bars(US_IDX), "TEST06": Bars(US_IDX), "TEST07": planted(US_IDX, S + 12), "TEST08": Bars(US_IDX)}
    spells = [M.Spell(t, "1996-01-02", None) for t in bars if t not in ("TEST05", "TEST06")]
    spells += [M.Spell("TEST05", str(US_IDX[S + 12].date()), None), M.Spell("TEST06", "1996-01-02", str(US_IDX[S + 14].date()))]
    fx = pd.Series(1000.0 + 20 * np.sin(np.arange(len(US_IDX)) / 9.0), index=US_IDX)
    return us_raw(bars, spells=spells, spy_ret=up(US_IDX), fx=fx, div=0.00007, ratio=0.999)


def kr_data():
    """한국: 목표·이탈 종목, 정지 뒤 재개 종목, 종일 하한가 날이 있는 종목, 줄이 영영 끊기는 종목, 늘 후보인 종목."""
    lock = Bars(KR_IDX).plant(K + 3).bar(K + 7, o=85.0, h=85.0, l=85.0, c=85.0)
    lock.flat(K + 8, 98.0)
    bars = {"900100": post_bars(KR_IDX, K), "900110": Bars(KR_IDX).plant(K + 2).halt(K + 8).halt(K + 9), "900120": lock, "900130": Bars(KR_IDX), "900140": Bars(KR_IDX),
            "900150": Bars(KR_IDX).plant(K + 12), "900160": Bars(KR_IDX).plant(K + 5).cut(K + 12), "900170": Bars(KR_IDX)}
    k = pd.Series(100 * np.cumprod(np.full(len(KR_IDX), 1.0005)), index=KR_IDX)
    fx = pd.Series(1000.0 + 20 * np.sin(np.arange(len(KR_US_IDX)) / 9.0), index=KR_US_IDX)
    return kr_raw(bars, k=k, spy_ret=up(KR_US_IDX), fx=fx, div=0.00007, ratio=0.999)


def data(market):
    return us_data() if market == "us" else kr_data()


def days_of(pack, market, spans=None):
    """구간 안 모든 거래일(그 시장 달력)."""
    a, z = (spans or SPANS[market])[0]
    return [d for d in pack.cal if a < d < z]


def run_all(market, *, plates=("P", "S"), n_rival=1, days=None, variants=(1, 2, 3, 4, 5), g2_too=True):
    """누수 없는 코드는 통과해야 하는 전체 점검: G1(모든 날·모든 변형, 한국 ⓐⓑ) + G2(모든 날, 시가·장중) → (G1 결과, G2 결과)."""
    raw = data(market)
    pack = BD.build(raw)
    pack = pack.__class__(**{**pack.__dict__, "raw": raw})
    table = BK.table(pack.arrays())
    spans = SPANS[market]
    ds = days if days is not None else days_of(pack, market)
    r1 = CP.g1(raw, pack, table, spans, {"모든 날": ds}, plates=plates, variants=variants, n_rival=n_rival)
    r2 = CP.g2(raw, pack, table, spans, None, plates=plates, n_rival=n_rival, days=ds) if g2_too else None
    return r1, r2
