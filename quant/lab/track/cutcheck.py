"""추세선 돌파 누수 관문(Fable 설계 #816 (다), G1~G4): '그 시각에 알던 값만 쓰는가'를 가공 전 자료를 바꿔 다시 만들어 본다.

- 바꾸는 것은 가공 전 자료(미국 종목 줄·구성 줄, 한국 종목 표, 코스피200, SPY·환율·배당)이고, 묶음은 Panel 만들기부터(bodata.build) 다시 만든다.
  만들어진 Panel·Pack 표를 직접 바꾸지 않는다. 달력은 어느 변형에서도 그대로다(줄을 지워도 거래일 날짜는 남긴다).
- G1: 자르는 때 t(미국 종가 / 한국 ⓐ 한국 종가 · ⓑ 미국 종가)마다 변형 1~5로 t 뒤 자료를 바꾸고, t까지의 표·신호·장부·비교 장치가 같은지 본다.
- G2: t 당일의 값(시가 단계: 고가·저가·종가·거래량 크기·그날 환율 / 장중 단계: 종가)만 바꿔 시가·장중 체결이 같은지 본다.
- G3: 하루 당긴 자료로는 결과가 달라야 한다(관문이 눈이 먼 것이 아닌지). G4: 건수 점검(수익 아님).
- 수익률은 어디에도 쓰지 않는다. 결과에는 건수·날짜·이름뿐(종목 코드·이름 없음).
"""
from __future__ import annotations

import copy
import dataclasses as dc

import numpy as np
import pandas as pd

from quant.dl import members as M
from quant.lab.track import bodata as BD
from quant.lab.track import book as B
from quant.lab.track import breakout as BK
from quant.lab.track import daybook as DB
from quant.lab.track import kr as KR
from quant.lab.track import mixdata as MD
from quant.lab.track import rules as R

VERSION = "cutcheck-816.1"                    # 코드 지문과 함께 gates.json에 적는다(G6): 지금 버전과 같을 때만 확인이 돈다
TOL = 1e-9
VARIANTS = {1: "전부 사라짐", 2: "값 바뀜", 3: "영영 사라짐", 4: "돌아옴", 5: "정지 뒤집기"}
HOLES = (1, 19, 20, 25)                       # 변형 4: 비었다 돌아오는 날 수
PER_GROUP = 3
GROUPS = ("신호일", "빈 날", "빈 날 경계", "정지 날", "달 끝")
DAY_PLATES = ("P", "PA", "PB", "H", "S")
EXEMPT_WHY = "목표"                           # G2: P·PB의 갭 목표 체결은 #808 읽기 (라) 때문에 허용 예외(전략에 불리한 쪽)


# ---------------------------------------------------------------- 가공 전 자료 ↔ 칸 표(날짜 × 종목)

def to_cells(raw):
    """원자료 → (달력, 코드 목록, {필드: T×N 배열}, 줄 있음 표). 줄이 없는 칸은 NaN."""
    com = raw["common"]
    if raw["market"] == "us":
        cal = com["spx"].index[com["spx"].index <= BD.US_LAST]
        codes = sorted(raw["px"])
        F = {c: np.full((len(cal), len(codes)), np.nan) for c in BD.PX_COLS}
        for j, t in enumerate(codes):
            f = raw["px"][t].reindex(cal)
            for c in BD.PX_COLS:
                F[c][:, j] = f[c].to_numpy(dtype=float)
        return cal, codes, F, np.isfinite(F["close"])
    p, st = raw["stock"]["panel"], raw["stock"]
    cal, codes = p.dates, list(p.codes)
    get = {"open": p.open, "high": p.high, "low": p.low, "close": p.close, "volume": p.volume, "value": p.value, "ret": p.ret, "mcap": p.mcap, "shares": p.shares,
           "chg": st.get("chg"), "mcap_raw": st.get("mcap_raw")}
    F = {k: v.to_numpy(dtype=float).copy() for k, v in get.items() if v is not None}
    return cal, codes, F, p.listed.to_numpy(bool) & np.isfinite(F["close"])


def from_cells(raw, cal, codes, F, row):
    """칸 표 → 원자료 사본(달력은 그대로)."""
    if raw["market"] == "us":
        px = {}
        for j, t in enumerate(codes):
            f = pd.DataFrame({c: F[c][:, j] for c in BD.PX_COLS}, index=cal)[row[:, j]]
            f.index.name = raw["px"][t].index.name
            px[t] = f
        return {**raw, "px": px}
    p, st = copy.copy(raw["stock"]["panel"]), raw["stock"]
    frame = lambda a: pd.DataFrame(np.where(row, a, np.nan) if a.shape == row.shape else a, index=cal, columns=codes)  # noqa: E731
    for name in ("open", "high", "low", "close", "volume", "value", "ret", "shares"):
        if name in F:
            setattr(p, name, frame(F[name]))
    p.mcap = pd.DataFrame(F["mcap"], index=cal, columns=codes)
    p.listed = pd.DataFrame(row, index=cal, columns=codes)
    vol = p.volume if p.volume is not None else p.value
    p.traded = p.listed & (vol.where(vol.notna(), p.value) > 0)
    chg, mc = (frame(F[k]) if k in F else None for k in ("chg", "mcap_raw"))
    ret = KR.fill_life(p.ret.astype(float).where(p.listed), p.listed)
    return {**raw, "stock": {**st, "panel": p, "ret": ret, "chg": chg, "mcap_raw": mc}}


def _rng(t_i, tag):
    return np.random.default_rng([DB.SEED, int(tag), int(t_i)])


def _change(F, m, rng):
    """m(칸 표)의 값을 다른 값으로: 가격·거래량·배율·등락률·전일 대비·주식수·시총."""
    u = lambda lo, hi: rng.uniform(lo, hi, m.shape)  # noqa: E731
    c = np.where(m, F["close"], 1.0) * u(0.6, 1.5)
    o = c * u(0.95, 1.05)
    h, lo_ = np.fmax(o, c) * u(1.0, 1.05), np.fmin(o, c) * u(0.95, 1.0)
    for k, v in (("open", o), ("high", h), ("low", lo_), ("close", c)):
        F[k][m] = v[m]
    if "volume" in F:
        F["volume"][m] = F["volume"][m] * u(0.2, 6.0)[m] + 1.0
    if "adj_factor" in F:
        F["adj_factor"][m] = F["adj_factor"][m] * u(0.5, 2.0)[m]
    else:
        F["ret"][m] = 0.01 - np.nan_to_num(F["ret"][m]) * 0.5
        F["value"][m] = F["value"][m] * u(0.2, 6.0)[m] + 1.0
        if "chg" in F:
            F["chg"][m] = (c * 0.01)[m]
        if "shares" in F:
            F["shares"][m] = F["shares"][m] * u(0.5, 2.0)[m]
        for k in ("mcap", "mcap_raw"):
            if k in F:
                F[k][m] = (F[k][m] * u(0.5, 2.0)[m])[:]


def mutate(cells, t, variant: int, kr: bool):
    """t 뒤 종목 줄을 변형 variant(1~5)로 바꾼 칸 표(설계 G1 변형 표). 달력은 그대로."""
    cal, codes, F0, row0 = cells
    F, row = {k: v.copy() for k, v in F0.items()}, row0.copy()
    T, N = row.shape
    ti = int(cal.searchsorted(pd.Timestamp(t), side="right") - 1)
    after = np.zeros(T, dtype=bool)
    after[ti + 1:] = True
    rng = _rng(ti, variant)
    gone = np.zeros((T, N), dtype=bool)
    if variant == 1:
        gone = after[:, None] & np.ones((1, N), dtype=bool)
    elif variant == 2:
        _change(F, after[:, None] & row, rng)
    elif variant == 3:
        half = ~row[ti] | (rng.random(N) < 0.5)
        gone = after[:, None] & half[None, :]
    elif variant == 4:
        absent = ~row[ti]
        for j in range(N):
            if absent[j]:                                                            # t에 줄이 없던 종목: t+1에 값이 바뀐 채 돌아온다
                src = np.flatnonzero(row[:ti + 1, j])
                if len(src) and ti + 1 < T:
                    row[ti + 1, j] = True
                    for k in F:
                        F[k][ti + 1, j] = F[k][src[-1], j] * (rng.uniform(0.6, 1.5) if k in ("open", "high", "low", "close") else 1.0)
            elif rng.random() < 0.5:
                k = HOLES[int(rng.integers(len(HOLES)))]
                gone[ti + 1:ti + 1 + k, j] = True
    elif variant == 5 and kr:
        halted = row[ti] & (np.nan_to_num(F["volume"][ti]) <= 0)
        if ti + 1 < T:
            for j in np.flatnonzero(halted):                                         # 정지 중이던 종목: t+1에 기준가·주식수가 바뀐 채 재개
                F["volume"][ti + 1, j] = max(1.0, np.nan_to_num(F["volume"][ti + 1, j]))
                for k in ("open", "high", "low"):
                    F[k][ti + 1, j] = F["close"][ti + 1, j]
                if "chg" in F:
                    F["chg"][ti + 1, j] = F["close"][ti + 1, j] * 0.5
                if "shares" in F:
                    F["shares"][ti + 1, j] = np.nan_to_num(F["shares"][ti + 1, j]) * rng.uniform(0.3, 3.0)
                F["ret"][ti + 1, j] = 0.2
            run = row[ti] & ~halted & (rng.random(N) < 0.5)
            for j in np.flatnonzero(run):                                            # 거래 중이던 종목 절반: t+1부터 3일 정지
                F["volume"][ti + 1:ti + 4, j] = 0.0
    if gone.any():
        row = row & ~gone
        for k in F:
            F[k] = np.where(gone, np.nan, F[k]) if k != "mcap" else F[k]
    return cal, codes, F, row


def _first_of_month(t, back: int):
    p = pd.Timestamp(t).to_period("M") - back
    return p.to_timestamp()


def common_alt(com, t, kind: str, up: bool, day_only: bool = False):
    """공통 자료(SPY 수익·시가 비율·환율·배당)를 바꾼 사본. kind: 'us'·'b' = 날짜 > t, 'a'(한국 ⓐ) = 날짜 ≥ t(미국 값은 한국 종가 t에는 아직 없다).
    day_only = t 당일만(G2). 실러 월 값은 어느 경우든 't가 속한 달의 두 달 전 달'부터 바꾼다(세 달 늦춤을 확인)."""
    t, idx = pd.Timestamp(t), com["spx"].index
    m = np.asarray(idx >= t) if kind == "a" else np.asarray(idx > t)
    if day_only:                                                                # 그날(한국은 그날 밤) 미국 거래일 하나
        m = np.zeros(len(idx), dtype=bool)
        k = int(idx.searchsorted(t, side="left"))
        if k < len(idx):
            m[k] = True
    r = com["spx"].copy()
    i = np.flatnonzero(m)
    if len(i):
        r.iloc[i] = 0.003 - r.iloc[i].fillna(0.0) * 0.5
        r.iloc[i[0]] = -0.6 if up else 1.5
    div = com["div"].copy()
    if not day_only:
        dm = np.asarray(idx >= _first_of_month(t, 2))
        div[dm] = div[dm] * 2.0 + 1e-5
    ratio = com["spx_open"].copy()
    if day_only:                                                                # SPX 종가만 바꾼다: 시가 값 = 종가 × 비율이 그대로이도록 비율을 맞춘다(V18)
        ratio[m] = ratio[m] * (1.0 + com["spx"][m].to_numpy()) / (1.0 + r[m].to_numpy())
    else:
        ratio[m] = ratio[m] * 1.07
    fx = com["fx"].copy()
    fx[m] = fx[m] * 1.37
    return {**com, "spx": r, "spx_open": ratio, "fx": fx, "div": div}


def spells_alt(spells, t):
    """t 뒤 구성종목을 바꾼다: 나중 편입·편출 날짜를 미루고, 이미 빠진 종목에는 한참 뒤 새 구간을 더한다(뒤 구간을 보고 앞 구간을 빼는 코드를 잡는다)."""
    t = pd.Timestamp(t)
    day = str(t.date())
    shift = lambda x: None if x is None else (str((pd.Timestamp(x) + pd.Timedelta(days=10)).date()) if x > day else x)  # noqa: E731
    out = [M.Spell(s.ticker, shift(s.start), shift(s.end)) for s in spells]
    ended = {s.ticker for s in spells if s.end is not None and s.end <= day} - {s.ticker for s in spells if s.end is None or s.end > day}
    late = str((t + pd.Timedelta(days=400)).date())
    return out + [M.Spell(tk, late, None) for tk in sorted(ended) if late <= str(BD.US_LAST.date())]


def alt_raw(raw, t, variant: int, kind: str, up: bool):
    """자르는 때 t(kind: 'us' · 한국 'a'/'b')와 변형으로 바꾼 가공 전 자료 사본."""
    kr = raw["market"] == "kr"
    cells = mutate(to_cells(raw), t, variant, kr)
    out = from_cells(raw, *cells)
    if variant == 2:
        out = {**out, "common": common_alt(raw["common"], t, "a" if (kr and kind == "a") else "b", up)}
        if raw["market"] == "us":
            out["spells"] = spells_alt(raw["spells"], t)
        else:
            k = raw["k"].astype(float)
            m = np.asarray(k.index > pd.Timestamp(t))
            out["k"] = k.where(~m, k * (0.3 if up else 3.0))
    return out


def alt_day(raw, t, stage: str, up: bool):
    """G2: t 당일의 값만 바꾼 사본. 시가 단계 = 시가·기준가·주식수·전 거래일 환율은 그대로, 고가·저가·종가·거래량 크기·그날 환율·SPX 종가·(한국) 그날 밤 미국 값을 바꿈.
    장중 단계 = 고가·저가·시가도 그대로, 종가(저가와 고가 사이의 다른 값)·종가 환율·SPX 종가만. 한국은 기준가를 그대로 두고 전일 대비·등락률을 새 종가에 맞춘다."""
    cal, codes, F, row = to_cells(raw)
    F = {k: v.copy() for k, v in F.items()}
    ti = int(cal.searchsorted(pd.Timestamp(t), side="right") - 1)
    kr = raw["market"] == "kr"
    rng = _rng(ti, 90 + (stage == "장중"))
    m = row[ti]
    old = F["close"][ti].copy()
    if stage == "시가":
        hi = F["high"][ti] * rng.uniform(1.0, 1.08, len(codes))
        lo = F["low"][ti] * rng.uniform(0.92, 1.0, len(codes))
        F["high"][ti], F["low"][ti] = np.where(m, hi, F["high"][ti]), np.where(m, lo, F["low"][ti])
        newc = np.clip(F["close"][ti] * rng.uniform(0.9, 1.1, len(codes)), F["low"][ti], F["high"][ti])
        F["volume"][ti] = np.where(m & (F["volume"][ti] > 0), F["volume"][ti] * rng.uniform(0.3, 4.0, len(codes)) + 1.0, F["volume"][ti])
    else:
        newc = np.where(m, F["low"][ti] + (F["high"][ti] - F["low"][ti]) * rng.uniform(0.05, 0.95, len(codes)), F["close"][ti])
    F["close"][ti] = np.where(m, newc, F["close"][ti])
    if kr and "ret" in F:
        with np.errstate(invalid="ignore", divide="ignore"):
            base = old / (1.0 + F["ret"][ti])
            F["ret"][ti] = np.where(m & np.isfinite(base) & (base > 0), F["close"][ti] / base - 1.0, F["ret"][ti])
            if "chg" in F:
                F["chg"][ti] = np.where(m & np.isfinite(base) & (base > 0), F["close"][ti] - base, F["chg"][ti])
    out = from_cells(raw, cal, codes, F, row)
    return {**out, "common": common_alt(raw["common"], t, "a" if kr else "b", up, day_only=True)}


def pull_one_day(raw) -> dict:
    """G3: 모든 원자료를 하루 당긴 사본(t 줄이 다음 줄 값을 갖는다). 한국은 후보를 정하는 달 끝 시총도 같이 당겨진다."""
    back = lambda x: x if x is None else _back(x)  # noqa: E731
    com = {**raw["common"], **{k: _back(raw["common"][k]) for k in ("spx", "fx", "div", "spx_open")}}
    if raw["market"] == "us":
        day = lambda x: None if x is None else str((pd.Timestamp(x) - pd.Timedelta(days=1)).date())  # noqa: E731
        return {**raw, "common": com, "px": {k: _back(f) for k, f in raw["px"].items()}, "spells": [M.Spell(s.ticker, day(s.start), day(s.end)) for s in raw["spells"]]}
    q = copy.copy(raw["stock"]["panel"])
    for a in ("open", "high", "low", "close", "adj", "ret", "value", "mcap", "traded", "listed", "volume", "shares"):
        setattr(q, a, back(getattr(q, a)))
    st = raw["stock"]
    return {**raw, "common": com, "stock": {**st, "panel": q, "ret": _back(st["ret"]), "name": _back(st["name"]), "chg": back(st.get("chg")), "mcap_raw": back(st.get("mcap_raw"))},
            "k": _back(raw["k"])}


def _back(x):
    y = x.copy()
    if len(x) > 1:
        y.iloc[:-1] = x.iloc[1:].to_numpy()
    return y


# ---------------------------------------------------------------- 장부 흔적

class _Done(Exception):
    """볼 날까지 다 돌았음(내부용)."""


class Trace(DB._Run):
    """장부를 t까지만 돌리며 그날그날 정한 매수 주문(asked)과 종가에 걸려 있는 매도 주문(open)·든 종목 목록을 적는다."""

    def __init__(self, *a, stop, **k):
        super().__init__(*a, **k)
        self.stop, self.asked, self.open, self.held, self.acct = pd.Timestamp(stop), [], [], [], []

    def _judge(self, t):
        d = self.p.cal[t]
        if d > self.stop:
            raise _Done
        out = super()._judge(t)
        self.asked += [(d, self.p.cols[o["j"]], float(o["amt"]), float(o["ref"]), float(o["stop"])) for o in out]
        return out

    def _trend(self, t):
        super()._trend(t)
        self.open += [(self.p.cal[t], x.col, x.exit or "", float(x.entry if x.armed >= 0 else x.stop), float("nan") if x.armed >= 0 else float(x.target)) for x in self.pos]

    def _mark(self, t):
        super()._mark(t)
        self.held.append((t, tuple(x.j for x in self.pos)))

    def _note(self, rt):
        super()._note(rt)
        self.acct.append(({k: float(v) for k, v in self.a.tax_kind.items()}, {k: float(v) for k, v in self.a.cost_kind.items()}))      # 그날 끝까지 쌓인 세금·비용(순자산 기록과 같은 시각)


def run_until(pack, table, name, a, z, t, *, plan=None, seed=None, variant=None):
    """판 하나의 장부를 구간 (a, z)에서 t까지. → Trace(실행을 마친 것). plan·seed는 무작위 맞수."""
    rng = None if plan is None else np.random.default_rng([DB.SEED, pd.Timestamp(a).year, int(seed)])
    run = Trace(pack, table, a, z, BK.PLATES[name], variant or DB.Variant(), None, plan, rng, stop=t)
    try:
        run.run_us() if run.us else run.run_kr()
    except _Done:
        pass
    return run


def _fills(run, t, kind, plate, phases=None, exempt=False):
    """t까지(포함)의 체결 목록. 한국 ⓐ는 t의 미국 체결(그날 밤)을 뺀다."""
    out = []
    for f in run.fills:
        if f["date"] > t:
            continue
        if not run.us and kind == "a" and f["date"] == t and (f["asset"] == R.SPX or f["why"] == "연말 세금"):
            continue
        if phases is not None and f["date"] == t and f["phase"] not in phases:
            continue
        if exempt and f["date"] == t and f["phase"] == "open" and f["why"] == EXEMPT_WHY and plate in ("P", "PB"):
            continue
        out.append((f["date"], f["asset"], f["side"], f["why"], f["price"], f["qty"], f["krw"]))
    return out


def book_record(run, t, kind, plate, phases=None, exempt=False):
    """주문·걸린 매도·체결 + 순자산·비용·세금(설계 G1 '판 7개' 항목). 한국 ⓐ는 t의 미국 체결과 그 뒤 순자산이 허용 예외라 순자산은 t 앞 날까지, 비용·세금은 비교하지 않는다."""
    ka = (not run.us) and kind == "a"
    keep = [(d, float(v), ac) for d, v, ac in zip(run.W, run.nav, run.acct) if (d < t if ka else d <= t)]
    return {"asked": run.asked, "open": run.open, "fills": _fills(run, t, kind, plate, phases, exempt), "nav": [(d, v) for d, v, _ in keep],
            "tax": {} if ka or not keep else keep[-1][2][0], "cost": {} if ka or not keep else keep[-1][2][1]}


def _us_limit(pack, t, kind):
    """W 판·기준이 보는 미국 달력의 끝: 한국 ⓐ는 t 앞 미국 거래일까지, 그 밖에는 t까지."""
    idx = pack.rets.index
    got = idx[idx < pd.Timestamp(t)] if (kind == "a" and pack.market == "kr") else idx[idx <= pd.Timestamp(t)]
    return got[-1] if len(got) else None


def w_record(pack, table, a, z, t, kind, rebal) -> dict:
    """W_M·W_Q 장부(설계 G1 '고루 들기·W_M·W_Q'): 구간 전체를 돌리되 t(한국 ⓐ는 t 앞 미국 거래일)까지의 보유 수량과 순자산을 적는다. 결정일의 목표 비중은 snapshot의 leader."""
    lim, seen = _us_limit(pack, t, kind), []

    def on_day(d, q, row, rt, nav):
        if lim is not None and d <= lim:
            seen.append((d, sorted((k, float(v)) for k, v in q.items() if v), float(nav)))
    try:
        B.run_window(pack.rets, pack.fx, pack.div, a, z, DB.leader_decide(pack, table), 1, 10, rebal, pack.kind_of, kr_buy_lag=int(pack.market == "kr"), tradable=pack.tradable,
                     no_stop=pack.pause, end_scale=pack.end_factor(z), year_skip=pack.blank_cols, on_day=on_day)
    except ValueError:
        return {"error": "구간"}
    return {"days": seen}


def bench_record(pack, a, t, kind) -> dict:
    """S&P 보유와 세금 중립 기준(환전비 뺀 것·옛 것)을 구간 시작부터 t까지 돌린 값(설계 G1 '기준'). 자료가 t 뒤에 달라도 같아야 한다."""
    lim = _us_limit(pack, t, kind)
    if lim is None or lim <= a:
        return {}
    r = pack.rets[[R.SPX]]
    try:
        return {"hold": B.bench_window(r, pack.fx, pack.div, a, lim), "harvest": B.bench_window_harvest(r, pack.fx, pack.div, a, lim, no_fx=True),
                "harvest_old": B.bench_window_harvest(r, pack.fx, pack.div, a, lim)}
    except ValueError:
        return {"error": "구간"}


def plan_of(run) -> dict:
    return DB.random_plan(run.p, {"ordered": run.ordered, "buys_log": run.buys_log})


# ---------------------------------------------------------------- 같은가

def same(a, b) -> bool:
    """사전·목록·배열·숫자·글을 재귀로 비교(숫자는 상대 오차 TOL, NaN끼리 같음)."""
    if isinstance(a, dict):
        return isinstance(b, dict) and a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, (list, tuple)):
        return isinstance(b, (list, tuple)) and len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, np.ndarray) or isinstance(b, np.ndarray):
        x, y = np.asarray(a), np.asarray(b)
        if x.shape != y.shape:
            return False
        if x.dtype.kind in "fiu" and y.dtype.kind in "fiu":
            return bool(np.allclose(x.astype(float), y.astype(float), rtol=TOL, atol=0.0, equal_nan=True))
        return bool(np.array_equal(x, y))
    if isinstance(a, (float, np.floating)) or isinstance(b, (float, np.floating)):
        return bool(np.allclose(float(a), float(b), rtol=TOL, atol=0.0, equal_nan=True))
    return a == b


TABLES = ("o", "h", "l", "c", "last", "val", "open_ok", "limit_open", "off", "dead", "blank", "cand", "traded", "live")


def equal_record(pack, a, z, t, kind):
    """고루 들기가 t까지 낸 계획·거래(G1 비교 항목, G2 한국 수량 비교도 쓴다)."""
    trades, plans = [], []
    try:
        DB.equal_hold_window(pack, a, z, trace=trades, plans=plans)
    except ValueError:
        return {"error": "구간"}
    idx = pack.rets.index
    year_end = bool(((idx.year == t.year) & (idx > t)).sum() == 0) and t in idx                                   # t가 그해 마지막 미국 거래일이면 그날 밤 연말 정산이 한국 종목 비례 매도도 만든다
    keep = lambda x: x["date"] < t or (x["date"] == t and (kind != "a" or pack.market != "kr" or (x["ticker"] != R.SPX and not year_end)))  # noqa: E731
    return {"plans": [p for p in plans if p[0] <= t], "trades": [(x["date"], x["ticker"], x["side"], round(x["krw"], 6)) for x in trades if keep(x)]}


def snapshot(pack, table, t, kind, spans, plates=DAY_PLATES, n_rival=2):
    """t까지 알 수 있어야 하는 모든 것(G1 비교 항목): 자료 표·신호·판·비교 장치. 한국 ⓐ의 미국 값(SPX·환율·배당)은 t 앞까지만 본다."""
    t = pd.Timestamp(t)
    n = pack.pos(t) + 1
    codes = {c: j for j, c in enumerate(pack.codes)}
    out = {"cal": np.asarray(pack.cal[:n].asi8), "gate": pack.gate[:n]}
    out["table"] = {c: {f: np.asarray(getattr(pack, f)[:n, j]) for f in TABLES} for c, j in codes.items()}
    out["signal"] = {c: {k: np.asarray(getattr(table, k)[:n, j]) for k in ("peak", "trough", "hit", "down", "up", "ratio", "high252")} for c, j in codes.items()}
    lim = (pack.rets.index < t) if kind == "a" and pack.market == "kr" else (pack.rets.index <= t)
    out["us_cols"] = {"spx": pack.rets.loc[lim, R.SPX].to_numpy(dtype=float), "fx": pack.fx.loc[lim].to_numpy(dtype=float), "div": pack.div.loc[lim, R.SPX].to_numpy(dtype=float)}
    uni = pack.rets.index <= t
    out["us_tables"] = {c: {"rets": pack.rets.loc[uni, pack.cols[j]].to_numpy(dtype=float), "div": pack.div.loc[uni, pack.cols[j]].to_numpy(dtype=float),
                            "buy": pack.tradable["buy"].loc[uni, pack.cols[j]].to_numpy(bool), "sell": pack.tradable["sell"].loc[uni, pack.cols[j]].to_numpy(bool),
                            "pause": pack.pause.loc[uni, pack.cols[j]].to_numpy(bool)} for c, j in codes.items()}
    out["w_cand"] = sorted(pack.codes[j] for j in pack.w_candidates(t))
    span = next(((a, z) for a, z in spans if a <= t < z), None)
    out["books"] = {}
    if span is None:
        return out
    a, z = span
    runs = {}
    for name in plates:
        runs[name] = run_until(pack, table, name, a, z, t)
        out["books"][name] = book_record(runs[name], t, kind, name)
    if "S" in runs:
        plan = plan_of(runs["S"])
        for k in range(n_rival):
            r = run_until(pack, table, "S", a, z, t, plan=plan, seed=k)
            out["books"][f"rival{k}"] = book_record(r, t, kind, "S")
    out["books"]["equal"] = equal_record(pack, a, z, t, kind)
    for rebal in ("M", "Q"):
        out["books"][f"W_{rebal}"] = w_record(pack, table, a, z, t, kind, rebal)
    out["books"]["bench"] = bench_record(pack, a, t, kind)
    dec = DB.leader_decide(pack, table)
    days = [d for d in MD.decision_days(pack.rets.index) if a <= d <= t]
    out["books"]["leader"] = {str(d.date()): sorted((k, round(float(v), 12)) for k, v in dec(d).items()) for d in days}
    return out


def diff_names(s0, s1) -> list:
    """두 스냅샷에서 다른 항목 이름. 한쪽 묶음에만 있는 종목은 t까지 후보였던 날이 없어야 한다."""
    bad = []
    keys0, keys1 = set(s0["table"]), set(s1["table"])
    for side, snap, other in ((0, s0, keys1), (1, s1, keys0)):
        if any(snap["table"][c]["cand"].any() for c in set(snap["table"]) - other):
            bad.append("후보 목록")
    both = sorted(keys0 & keys1)
    for item in ("cal", "gate", "us_cols", "w_cand"):
        if not same(s0[item], s1[item]):
            bad.append(item)
    for item in ("table", "signal", "us_tables"):
        if not same({c: s0[item][c] for c in both}, {c: s1[item][c] for c in both}):
            bad.append(item)
    for name in sorted(set(s0["books"]) | set(s1["books"])):
        if not same(s0["books"].get(name), s1["books"].get(name)):
            bad.append(f"판:{name}")
    return bad


# ---------------------------------------------------------------- 날짜 고르기

def _three(xs):
    xs = sorted(dict.fromkeys(xs))
    if len(xs) <= PER_GROUP:
        return xs
    return [xs[int(round(i * (len(xs) - 1) / (PER_GROUP - 1)))] for i in range(PER_GROUP)]


def pick_days(pack, table, spans, plate_run=None) -> dict:
    """G1 날짜 묶음(설계 표): 신호일·빈 날·빈 날 경계·정지 날·달 끝. 묶음 이름 → 날짜 목록(그 시장 달력). 자연히 모자란 것은 건수로 보고한다."""
    cal = pack.cal
    inside = lambda d: any(a <= d < z for a, z in spans)  # noqa: E731
    hit = (table.hit & pack.cand).any(axis=1)
    sig = [cal[i] for i in np.flatnonzero(hit) if inside(cal[i])]
    held = {} if plate_run is None else {t: js for t, js in plate_run.held if inside(cal[t])}
    blank = sorted({cal[t] for t, js in held.items() if any(pack.blank[t, j] for j in js)})
    halt = sorted({cal[t] for t, js in held.items() if any(pack.off[t, j] > 0 and not pack.blank[t, j] for j in js)})
    edge = []
    for t, js in held.items():
        for j in js:
            if pack.blank[t, j] and not (t > 0 and pack.blank[t - 1, j]):
                edge += [cal[k] for k in (t, t + 18, t + 19) if k < len(cal) and pack.blank[k, j]]
    months = []
    if sig:
        y = sig[len(sig) // 2].year
        us = pack.rets.index
        for m in (1, 6, 12):
            ok = us[(us.year == y) & (us.month == m)]
            if len(ok):
                months.append(ok[-1])
    return {"신호일": _three(sig), "빈 날": _three(blank), "빈 날 경계": _three(edge), "정지 날": _three(halt), "달 끝": months}


# ---------------------------------------------------------------- G1·G2·G3·G4

def _pack(raw, cut=None):
    return dc.replace(BD.build(raw, cut), raw=None)


def _kinds(market):
    return ("a", "b") if market == "kr" else ("us",)


def g1(raw, pack, table, spans, days: dict, *, plates=DAY_PLATES, variants=(1, 2, 3, 4, 5), n_rival=2) -> dict:
    """G1 날짜 잘라 비교: 모든 변형을 모든 날짜에, 한국은 ⓐⓑ 둘 다. → {'checked','leaks','by_variant','where'(이름만)}."""
    kr = pack.market == "kr"
    out = {"checked": 0, "leaks": 0, "by_variant": {}, "groups": {g: len(v) for g, v in days.items()}, "items": {}}
    for kind in _kinds(pack.market):
        for g, ds in days.items():
            for t0 in ds:
                t = t0 if kind != "b" else (pack.rets.index[pack.rets.index <= t0][-1] if (pack.rets.index <= t0).any() else t0)
                up = bool(pack.gate[pack.pos(t)])
                base = snapshot(pack, table, t, kind, spans, plates, n_rival)
                for v in variants:
                    if v == 5 and not kr:
                        continue
                    alt = _pack(alt_raw(raw, t, v, kind, up))
                    tab = BK.table(alt.arrays())
                    got = snapshot(alt, tab, t, kind, spans, plates, n_rival)
                    bad = diff_names(base, got)
                    out["checked"] += 1
                    if bad:
                        out["leaks"] += 1
                        out["by_variant"][VARIANTS[v]] = out["by_variant"].get(VARIANTS[v], 0) + 1
                        for b in bad:
                            out["items"][b] = out["items"].get(b, 0) + 1
                    del alt, tab
    return out


def g2_days(run) -> dict:
    """G2 날짜: 체결이 있던 날의 처음·가운데·끝 + 시가 손절이 있던 날 1 + 장중 손절이 있던 날 1 + (한국) 재개일 체결이 있던 날 1."""
    fills = [f for f in run.fills if f["asset"] != R.SPX]
    days = sorted({f["date"] for f in fills})
    open_stop = sorted({f["date"] for f in fills if f["why"] == BK.STOP and f["phase"] == "open"})[:1]
    intra_stop = sorted({f["date"] for f in fills if f["why"] == BK.STOP and f["phase"] == "intra"})[:1]
    p, at = run.p, {c: j for j, c in enumerate(run.p.cols)}
    back = sorted({f["date"] for f in fills if p.pos(f["date"]) > 0 and p.off[p.pos(f["date"]) - 1, at[f["asset"]]] > 0 and p.traded[p.pos(f["date"]), at[f["asset"]]]})[:1]
    return {"체결일": _three(days), "시가 손절": open_stop, "장중 손절": intra_stop, "재개일": back}


def _equal_days(pack, spans) -> list:
    """G2 한국 고루 들기: 고루 들기가 한국 주식을 사고판 날의 처음·가운데·끝(수량이 정해지는 날)."""
    days = []
    for a, z in spans:
        trades = []
        try:
            DB.equal_hold_window(pack, a, z, trace=trades)
        except ValueError:
            continue
        days += [x["date"] for x in trades if x["ticker"] != R.SPX and a < x["date"] < z]
    return _three(days)


def g2(raw, pack, table, spans, run_s, *, plates=("P", "S"), n_rival=2, days=None) -> dict:
    """G2 당일 값 바꾸기: 시가 단계 기록과(장중은 장중 체결까지) t 당일의 값을 바꿔도 같아야 한다."""
    out = {"checked": 0, "leaks": 0, "items": {}}
    for stage, phases in (("시가", ("open",)), ("장중", ("open", "intra"))):
        for g, ds in (g2_days(run_s) if days is None else {"모든 날": days}).items():
            for t in ds:
                if not any(a < t < z for a, z in spans):
                    continue
                a, z = next((a, z) for a, z in spans if a < t < z)
                up = bool(pack.gate[pack.pos(t)])
                alt = _pack(alt_day(raw, t, stage, up))
                tab = BK.table(alt.arrays())
                for name in plates:
                    r0, r1 = run_until(pack, table, name, a, z, t), run_until(alt, tab, name, a, z, t)
                    if name == "S":
                        plan0, plan1 = plan_of(r0), plan_of(r1)
                        rv0, rv1 = run_until(pack, table, "S", a, z, t, plan=plan0, seed=0), run_until(alt, tab, "S", a, z, t, plan=plan1, seed=0)
                        pairs = [(name, r0, r1), ("rival", rv0, rv1)]
                    else:
                        pairs = [(name, r0, r1)]
                    for nm, x, y in pairs:
                        out["checked"] += 1
                        if not same(book_record(x, t, "us", name, phases, True)["fills"], book_record(y, t, "us", name, phases, True)["fills"]):
                            out["leaks"] += 1
                            out["items"][f"{stage}:{nm}"] = out["items"].get(f"{stage}:{nm}", 0) + 1
                del alt, tab
    if pack.market == "kr":                                                           # 한국 고루 들기 수량: 그날 밤 미국 값만 바꿔 비교(종가를 바꾸면 정상 코드의 수량도 달라진다)
        days_ = sorted({t for ds in ([days] if days is not None else g2_days(run_s).values()) for t in ds} | set(_equal_days(pack, spans)))
        for t in days_:
            if not any(a < t < z for a, z in spans):
                continue
            a, z = next((a, z) for a, z in spans if a < t < z)
            up = bool(pack.gate[pack.pos(t)])
            alt = _pack({**raw, "common": common_alt(raw["common"], t, "a", up, day_only=True)})
            out["checked"] += 1
            if not same(equal_record(pack, a, z, t, "a"), equal_record(alt, a, z, t, "a")):
                out["leaks"] += 1
                out["items"]["밤 미국 값:고루 들기 수량"] = out["items"].get("밤 미국 값:고루 들기 수량", 0) + 1
            del alt
    return out


def pull_members(raw) -> dict:
    """G3: 후보를 정하는 값만 하루 당긴 사본. 미국 = 구성종목 편입일만, 한국 = 후보를 정하는 달 끝 시총만(다른 값은 그대로)."""
    if raw["market"] == "us":
        cal = raw["common"]["spx"].index
        cal = cal[cal <= BD.US_LAST]

        def day(x):                                                                  # 편입일 앞 거래일(월요일·휴일 다음 날 편입도 당겨진다)
            k = int(cal.searchsorted(pd.Timestamp(x)))
            return str(cal[max(0, min(k, len(cal) - 1) - 1)].date()) if len(cal) else x
        return {**raw, "spells": [M.Spell(s.ticker, day(s.start), s.end) for s in raw["spells"]]}
    q = copy.copy(raw["stock"]["panel"])
    q.mcap = _back(q.mcap)
    return {**raw, "stock": {**raw["stock"], "panel": q}}


def member_days(pack, spans) -> list:
    """G3: 후보가 바뀌는 날: 미국 = 구간 안 편입일의 앞 거래일, 한국 = 구간 안 새 달의 첫 거래일(후보를 그 앞 달 끝 시총으로 정함)."""
    cal = pack.cal
    if pack.market == "us":
        raw = pack.raw
        days = sorted({cal[max(0, min(int(cal.searchsorted(pd.Timestamp(s.start))), len(cal) - 1) - 1)] for s in raw["spells"]}) if raw is not None else []   # 편입일 하루 앞 날(하루 당기면 이날부터 후보)
    else:
        days = [cal[i] for i in range(1, len(cal)) if (cal[i].year, cal[i].month) != (cal[i - 1].year, cal[i - 1].month)]
    return _three([d for d in days if any(a <= d < z for a, z in spans)])


def g3(raw, pack, table, spans, days, *, plates=("P", "S")) -> dict:
    """G3 하루 당기기: 하루 당긴 자료로는 결과가 달라야 한다(관문이 아무것도 못 보는 것이 아님). 전부 당긴 자료 하나 + 후보를 정하는 값만 당긴 자료(미국 편입일만 · 한국 달 끝 시총만)도 따로 달라야 한다."""
    kind = "a" if pack.market == "kr" else "us"

    def changed(alt_raw_, ds):
        alt = _pack(alt_raw_)
        tab = BK.table(alt.arrays())
        return sum(1 for t in ds if diff_names(snapshot(pack, table, t, kind, spans, plates, 1), snapshot(alt, tab, t, kind, spans, plates, 1)))
    differ = changed(pull_one_day(raw), days)
    mdays = member_days(pack, spans)
    members = changed(pull_members(raw), mdays) if mdays else 0
    return {"days": len(days), "changed": differ, "member_days": len(mdays), "member_changed": members, "ok": differ > 0 and members > 0}


def price_coverage_by_year(pack):
    """미국 해마다 시세 확보율 = 그해 지수 안 종목 중 후보가 된 비율(C11). 미국이 아니거나 원자료가 없으면 None(모름)."""
    if pack.market != "us" or pack.raw is None:
        return None
    yrs, cov = pack.cal.year, {}
    for y in sorted(set(int(v) for v in yrs)):
        lo, hi = pd.Timestamp(y, 1, 1), pd.Timestamp(y, 12, 31)
        inside = {s_.ticker for s_ in pack.raw["spells"] if pd.Timestamp(s_.start) <= hi and (s_.end is None or pd.Timestamp(s_.end) >= lo)}
        got = {pack.codes[j] for j in np.flatnonzero(pack.cand[np.asarray(yrs == y)].any(axis=0))}
        if inside:
            cov[str(y)] = round(len(got & inside) / len(inside), 3)
    return cov


def g4(pack, runs=None, spans=None, table=None) -> dict:
    """G4 건수 점검(수익 아님). 문턱을 넘으면 자료 대기. 나머지는 적기만 한다.
    runs = 진짜 판 S의 구간별 장부(구간 끝 보유·연말 세금 매도 건수), table·spans가 있으면 무작위 맞수의 상한가 시가 매수도 센다."""
    N, T = len(pack.cols), len(pack.cal)
    gone_back = int(sum(1 for j in range(N) if pack.gone[j] < T and pack.traded[pack.gone[j]:, j].any()))      # 20거래일 넘게 비었다가 줄이 돌아온 종목
    out = {"returned_after_gone": gone_back, "returned_share": gone_back / N if N else 0.0, "gone_stocks": int((pack.gone < T).sum()),
           "short_holes": int(sum(1 for j in range(N) if _holes(pack.blank[:, j], 1, 19))), "off_21_days": int((pack.off > BD.GONE_DAYS).sum()),
           "limit_open_days": int(pack.limit_open.sum()), "wait": []}
    out["broken_open_days"] = int((pack.open_ok & ~pack.live).sum())                                        # 시가는 정상인데 값(고·저·종가)이 깨진 날
    if runs is not None:
        end_idle, ye_kr = 0, 0
        for r in runs:
            if r.held:
                t_end, js = r.held[-1]
                end_idle += int(sum(1 for j in js if pack.off[t_end, j] > 0))                                 # 구간 끝에 거래 없던 보유
            ye_kr += sum(1 for f in r.fills if f["why"] == "연말 세금" and f["asset"] != R.SPX)
        out["end_idle_holdings"] = end_idle
        out["year_end_kr_sells"] = ye_kr if pack.market == "kr" else 0                                      # 연말 세금 매도 중 한국 주식
    if runs is not None and table is not None and spans is not None and pack.limit_up_open is not None:
        lim = 0
        for (a, z), r in zip(spans, runs):
            rv = run_until(pack, table, "S", a, z, z, plan=plan_of(r), seed=0)
            at = {c: j for j, c in enumerate(pack.cols)}
            lim += sum(1 for f in rv.fills if f["side"] == "buy" and f["asset"] != R.SPX and f["phase"] == "open" and pack.pos(f["date"]) >= 0
                       and bool(pack.limit_up_open[pack.pos(f["date"]), at[f["asset"]]]))
        out["rival_limit_open_buys"] = lim                                                                  # 맞수의 상한가(위쪽) 시가 매수
    cov = price_coverage_by_year(pack)
    if cov is not None:
        out["price_coverage_by_year"] = cov
    if out["returned_share"] > 0.02:
        out["wait"].append(f"20거래일 넘게 비었다가 줄이 돌아온 종목 {gone_back}개(종목 수의 2% 초과)")
    if pack.market == "kr":
        p = pack.raw["stock"]["panel"] if pack.raw else None
        if p is not None:
            m = pd.Series(p.listed.sum(axis=1).to_numpy(), index=p.dates).groupby([p.dates.year, p.dates.month]).last()
            drop = int(((m / m.shift(1) - 1.0) < -0.2).sum())
            out["month_drops"] = drop
            if drop:
                out["wait"].append(f"한국 달별 종목 수가 앞 달보다 20% 넘게 준 달 {drop}개")
    out["counts"] = {k: int(v) for k, v in pack.counts.items() if isinstance(v, (int, np.integer))}
    out["resume_share_changes"] = out["counts"].get("재개 뒤 20거래일 안 주식수 10% 넘게 바뀜", 0)
    return out


def _holes(blank_col, lo, hi) -> bool:
    run = 0
    for b in blank_col:
        if b:
            run += 1
        else:
            if lo <= run <= hi:
                return True
            run = 0
    return False


# ---------------------------------------------------------------- 묶음 나눠 돌리기·합치기

def groups_of(days: dict, part: int, parts: int) -> dict:
    """날짜 묶음을 parts개로 나눠 part번째(0부터)만 고른다(묶음 하나가 150분을 넘지 않게). 모든 묶음의 날짜가 한 번씩 들어간다."""
    flat = [(g, d) for g, ds in days.items() for d in ds]
    mine = [x for i, x in enumerate(flat) if i % int(parts) == int(part)]
    out = {g: [] for g in days}
    for g, d in mine:
        out[g].append(d)
    return out


def merge(parts: list, expected: int, code: str) -> dict:
    """묶음 결과 합치기: 모든 묶음이 모였고 코드 지문이 같을 때만 통과(하나라도 빠지거나 섞이면 통과가 아니다)."""
    got = [p for p in parts if isinstance(p, dict)]
    ids = sorted(p.get("part", -1) for p in got)
    out = {"ok": False, "version": VERSION, "parts": len(got), "expected": int(expected), "leaks": sum(int(p.get("leaks", 0)) for p in got),
           "checked": sum(int(p.get("checked", 0)) for p in got)}
    if ids != list(range(int(expected))):
        out["why"] = "묶음이 다 모이지 않음"
    elif {p.get("code") for p in got} != {code}:
        out["why"] = "코드 지문이 섞임"
    elif out["leaks"] or any(not p.get("ok") for p in got):
        out["why"] = "누수 또는 묶음 실패"
    else:
        out["ok"] = True
    return out
