"""추세선 돌파 누수 관문 자신을 시험(Fable 설계 #816 G5): 합성 자료에서 누수 없는 코드는 통과하고, 알려진 누수 11가지는 하나씩 넣을 때마다 막힌다. 가짜 종목·가짜 값만."""
import dataclasses as dc
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from bohelp import KR_IDX, US_IDX
from g5help import K, S, data, days_of, run_all

from quant.dl import members as M
from quant.lab.track import bodata as BD
from quant.lab.track import breakout as BK
from quant.lab.track import cutcheck as CP
from quant.lab.track import daybook as DB

MARKETS = pytest.mark.parametrize("market", ["us", "kr"])


def leaks(market, **kw):
    r1, r2 = run_all(market, **kw)
    return r1["leaks"] + (r2["leaks"] if r2 else 0), r1, r2


@MARKETS
def test_clean_code_passes_every_day_of_the_window(market):
    """누수를 안 넣으면 구간 안 모든 거래일의 G1(변형 1~5, 한국은 ⓐⓑ)·G2(시가·장중)가 통과한다."""
    n, r1, r2 = leaks(market, days=days_of(BD.build(data(market)), market)[::2] if market == "kr" else None)
    assert n == 0 and r1["checked"] > 0 and r2["checked"] > 0, (r1, r2)


# ---------------------------------------------------------------- 알려진 누수 11가지: 하나씩 넣는다

def leak_1(mp):                                       # ① 옛 _ends 청산: 마지막 줄 날을 미리 알고 다음 날 마지막 값으로 판다
    orig = DB._Run._open

    def leaky(self, t, d, rt):
        p = self.p
        for x in list(self.pos):
            rows = np.flatnonzero(np.isfinite(p.c[:, x.j]))
            if len(rows) and rows[-1] < len(p.cal) - 1 and t == rows[-1] + 1:
                self._sell(x, float(p.last[rows[-1], x.j]), t, d, rt, "끊긴 종목")
        return orig(self, t, d, rt)
    mp.setattr(DB._Run, "_open", leaky)


def leak_2(mp):                                       # ② 맞수가 다음 날 거래 여부를 본다
    orig = DB._Run._rival

    def leaky(self, t, nxt, held):
        real = self.p
        if nxt is not None:
            cand = real.cand.copy()
            cand[t] = cand[t] & real.live[nxt]
            self.p = dc.replace(real, cand=cand)
        try:
            return orig(self, t, nxt, held)
        finally:
            self.p = real
    mp.setattr(DB._Run, "_rival", leaky)


def leak_3(mp):                                       # ③ 당일 종가로 시가 매수를 거른다
    orig = DB._Run._terms

    def leaky(self, o, t):
        price, stop = orig(self, o, t)
        if price is not None and self.p.c[t, o["j"]] < self.p.o[t, o["j"]] * 0.995:
            return None, BK.NO_TRADE
        return price, stop
    mp.setattr(DB._Run, "_terms", leaky)


def leak_4(mp):                                       # ④ 종일 하한가(고가 = 저가)를 시가에 안다
    orig = DB._Run._open

    def leaky(self, t, d, rt):
        real = self.p
        self.p = dc.replace(real, limit_open=(real.h == real.l) & real.live)
        try:
            return orig(self, t, d, rt)
        finally:
            self.p = real
    mp.setattr(DB._Run, "_open", leaky)


def leak_5(mp):                                       # ⑤ 편입일을 하루 당긴다(내일 편입을 오늘 안다)
    orig = BD.build_us

    def leaky(raw, cut=None):
        sp = [M.Spell(s.ticker, str((pd.Timestamp(s.start) - pd.Timedelta(days=1)).date()), s.end) for s in raw["spells"]]
        return orig({**raw, "spells": sp}, cut)
    mp.setattr(BD, "build_us", leaky)


def leak_6(mp):                                       # ⑥ 시가 체결에 당일 환율을 쓴다
    o_open, o_enter = DB._Run._open, DB._Run._enter_us
    mp.setattr(DB._Run, "_open", lambda self, t, d, rt: o_open(self, t, d, float(self.rate[self.W.get_loc(d)])))
    mp.setattr(DB._Run, "_enter_us", lambda self, orders, t, d, rt, px: o_enter(self, orders, t, d, float(self.rate[self.W.get_loc(d)]), px))


def leak_7(mp):                                       # ⑦ 한국 고루 들기가 그날 밤 미국 값으로 수량을 정한다
    orig = DB.equal_hold_window
    mp.setattr(DB, "equal_hold_window", lambda *a, **k: orig(*a, same_day_us=True, **k))


def leak_8(mp):                                       # ⑧ 뒤 구성 줄을 보고 앞 구간 후보를 뺀다(같은 기호의 구간 사이가 365일을 넘으면 통째로 뺌)
    orig = BD.build_us

    def leaky(raw, cut=None):
        by, drop = {}, set()
        for s in raw["spells"]:
            by.setdefault(s.ticker, []).append(s)
        for t, ss in by.items():
            ss = sorted(ss, key=lambda s: s.start)
            drop |= {t for a, b in zip(ss, ss[1:]) if a.end is not None and (pd.Timestamp(b.start) - pd.Timestamp(a.end)).days > 365}
        return orig({**raw, "px": {k: v for k, v in raw["px"].items() if k not in drop}}, cut)
    mp.setattr(BD, "build_us", leaky)


def leak_9(mp):                                       # ⑨ 고루 들기·W가 다음 날 후보를 본다
    def leaky(self, d):
        i = self.pos(d)
        return [int(j) for j in np.flatnonzero(self.cand[min(i + 1, len(self.cal) - 1)])] if i >= 0 else []
    mp.setattr(BD.Pack, "candidates", leaky)


def leak_10(mp):                                      # ⑩ 재개일을 보고 정지 중 지수를 고친다
    orig = BD.kr_holder_index

    def leaky(close, ret, chg, open_, shares, mcap, row, traded, cut):
        r = orig(close, ret, chg, open_, shares, mcap, row, traded, cut)
        fut = pd.DataFrame(r["idx"]).where(traded).bfill().to_numpy()
        r["idx"] = np.where(row & ~traded & np.isfinite(fut), fut, r["idx"])
        return r
    mp.setattr(BD, "kr_holder_index", leaky)


def leak_11(mp):                                      # ⑪ 장중 체결(목표)이 그날 종가를 본다
    orig = DB._Run._fill

    def leaky(self, x, t):
        got = orig(self, x, t)
        if got and got[0] == BK.TARGET and got[2] == BK.INTRADAY and self.p.c[t, x.j] < got[1] * 0.995:
            return None
        return got
    mp.setattr(DB._Run, "_fill", leaky)


# (누수, 시장, 보는 날 번호 조각, 변형, G2도 보나) — 그 누수가 드러날 만한 날만 골라 시간을 아낀다(누수 없는 코드의 전체 점검은 위 시험)
CASES = {1: ("us", None, (1, 2, 3, 4), False), 2: ("us", None, (1, 3), False), 3: ("us", None, (1,), True), 4: ("kr", slice(2, 6), (1,), True), 5: ("us", None, (2,), False),
         6: ("us", None, (1,), True), 7: ("kr", None, (2,), False), 8: ("us", None, (2,), False), 9: ("us", None, (1,), False),
         10: ("kr", slice(3, 12), (5,), False), 11: ("us", None, (1,), True)}


@pytest.mark.parametrize("n", sorted(CASES))
def test_each_known_leak_is_blocked(n, monkeypatch):
    market, sl, variants, with_g2 = CASES[n]
    globals()[f"leak_{n}"](monkeypatch)
    days = days_of(BD.build(data(market)), market)
    days = days[sl] if sl else days
    if n == 4:                                                  # 종일 하한가 날(K+7) 전후만
        days = [KR_IDX[K + 6], KR_IDX[K + 7]]
    plates = ("P", "S") if n in (2,) else ("P",) if n != 11 else ("P",)
    found, r1, r2 = leaks(market, days=days, variants=variants, plates=plates, g2_too=with_g2, n_rival=1)
    assert found > 0, f"누수 {n}이 관문을 통과했다: {r1}, {r2}"


# ---------------------------------------------------------------- 그 밖의 관문 동작

def test_calendar_stays_when_rows_are_removed_and_gate_reads_only_raw():
    raw = data("us")
    cells = CP.to_cells(raw)
    cut = CP.from_cells(raw, *CP.mutate(cells, US_IDX[S], 1, False))
    a, b = BD.build(raw), BD.build(cut)
    assert a.cal.equals(b.cal) and a.rets.index.equals(b.rets.index)                    # 줄을 모두 지워도 거래일 날짜는 남는다
    assert not b.cand[S + 1:].any() and a.cand[S + 1:].any() and np.array_equal(a.cand[:S + 1], b.cand[:S + 1])


def test_parts_must_all_arrive_with_same_code_and_log_has_no_returns():
    ok = lambda i, code="c1": {"part": i, "code": code, "ok": True, "leaks": 0, "checked": 3}  # noqa: E731
    assert CP.merge([ok(0), ok(1)], 2, "c1")["ok"] is True
    assert CP.merge([ok(0)], 2, "c1")["ok"] is False                                    # 묶음이 다 모이지 않음
    assert CP.merge([ok(0), ok(1, "c2")], 2, "c1")["ok"] is False                       # 코드 지문이 섞임
    assert CP.merge([ok(0), {**ok(1), "leaks": 1}], 2, "c1")["ok"] is False
    days = {"신호일": [1, 2, 3], "달 끝": [4, 5]}
    split = [CP.groups_of(days, i, 2) for i in range(2)]
    assert sorted(x for g in split for v in g.values() for x in v) == [1, 2, 3, 4, 5]          # 묶음마다 겹치지 않고 모든 날짜가 한 번씩
    _, r1, r2 = leaks("us", days=[US_IDX[S + 5]], variants=(1,), plates=("P",), n_rival=1)
    text = json.dumps([r1, r2], ensure_ascii=False, default=str)
    assert not re.search(r"strat|diff|mean|liq|수익|US_|TEST", text)                              # 관문 결과에는 수익률도 종목 이름·코드도 없다


def test_old_leak_names_are_gone_from_the_repo():
    src = "\n".join(p.read_text(encoding="utf-8") for p in Path("quant/lab/track").glob("*.py") if p.name != "cutcheck.py")
    assert not re.search(r"\b_ends\b|\breused\b|\b_after_end\b|\.lock\b|Pack\.lock|delist_zero", src)
    assert not re.search(r"\bdelist\b", Path("quant/lab/track/bodata.py").read_text(encoding="utf-8"))


# ---------------------------------------------------------------- 돌려보낸 뒤 넓힌 비교 항목: 순자산·W 판·기준, G3의 후보 값 하나만 당기기

@pytest.mark.parametrize("which", ["nav", "w_book", "bench"])
def test_g1_sees_leaks_in_nav_w_books_and_benchmark(which, monkeypatch):
    """순자산 기록·W_M/W_Q 장부·S&P 기준이 내일 값을 봐도 막힌다(예전 관문은 이 셋을 비교하지 않아 통과했다)."""
    from quant.lab.track import book as B
    from quant.lab.track import rules as R
    if which == "nav":
        orig = DB._Run._note

        def note(self, rt):
            orig(self, rt)
            i = self.p.pos(self.W[len(self.nav) - 1])
            self.nav[-1] += 1e-3 * float(np.nansum(self.p.c[min(i + 1, len(self.p.cal) - 1)]))          # 내일 종가를 본다
        monkeypatch.setattr(DB._Run, "_note", note)
    elif which == "w_book":
        orig_w = B.run_window

        def run_window(rets, fx, div, a, z, decide, *args, on_day=None, **kw):
            def od(d, q, row, rt, nav):
                nxt = rets[R.SPX].shift(-1).get(d, 0.0)
                on_day(d, q, row, rt, nav * (1.0 + float(np.nan_to_num(nxt))))                         # 내일 SPX 수익을 본다
            return orig_w(rets, fx, div, a, z, decide, *args, on_day=od if on_day else None, **kw)
        monkeypatch.setattr(B, "run_window", run_window)
    else:
        orig_b = B.bench_window
        monkeypatch.setattr(B, "bench_window", lambda rets, fx, div, a, z, **kw: orig_b(rets, fx, div, a, z, **kw) + float(np.nan_to_num(rets[R.SPX].shift(-1).get(z, 0.0))))
    days = days_of(BD.build(data("us")), "us")[::6]
    found, r1, _ = leaks("us", days=days, variants=(2, 3), plates=("P",), g2_too=False, n_rival=1)
    assert found > 0, f"{which} 누수가 관문을 통과했다: {r1}"


@MARKETS
def test_g3_needs_members_only_pull_to_change_the_result(market, monkeypatch):
    """후보를 정하는 값(미국 편입일 · 한국 달 끝 시총)만 하루 당긴 자료로도 달라야 한다. 그 값을 아예 무시하는 코드는 막힌다."""
    from g5help import SPANS

    from quant.lab.track import feats as FE
    raw = data(market)
    if market == "kr":                                                                        # 후보 순위가 달 끝 시총에 달려 있어야 당긴 효과가 보인다: 3월 말 하루만 시총 0인 종목
        import copy
        panel = copy.copy(raw["stock"]["panel"])
        panel.mcap = panel.mcap.copy()
        last_march = panel.dates[(panel.dates.year == 2011) & (panel.dates.month == 3)][-1]
        panel.mcap.loc[last_march, "900170"] = 0.0
        raw = {**raw, "stock": {**raw["stock"], "panel": panel}}

    def g3(r):
        pack = dc.replace(BD.build(r), raw=r)
        table = BK.table(pack.arrays())
        days = days_of(pack, market)[::4]
        return CP.g3(r, pack, table, SPANS[market], days, plates=("P",))
    good = g3(raw)
    assert good["ok"] and good["member_changed"] > 0 and good["member_days"] > 0
    if market == "us":
        orig = BD.build_us
        everyone = lambda r: [M.Spell(s.ticker, "1990-01-02", None) for s in r["spells"]]  # noqa: E731
        monkeypatch.setattr(BD, "build_us", lambda r, cut=None: orig(dict(r, spells=everyone(r)), cut))      # 편입·편출 날짜를 무시
    else:
        fixed = list(raw["stock"]["panel"].codes)
        monkeypatch.setattr(FE, "stock_candidates", lambda stock, d, n=200: fixed[:n])                       # 시총을 무시
    bad = g3(raw)
    assert bad["member_changed"] == 0 and bad["ok"] is False
    monkeypatch.undo()
    if market == "kr":
        _check_g2_kr_equal_hold_sees_leak_7(monkeypatch)                                       # 실제 관문 날짜의 G2가 ⑦을 잡는다
    else:
        _check_g4_counts_and_note(monkeypatch)                                                            # G4 건수와 로그 줄


def _check_g2_kr_equal_hold_sees_leak_7(monkeypatch):
    """⑦(그날 밤 미국 값으로 한국 고루 들기 수량)은 구간 모든 날이 아니라 실제 관문이 고르는 날짜의 G2(cut_gate)에서도 잡힌다. 누수 없을 땐 0."""
    from bohelp import bo_pack

    from quant.lab.track import bogates as BG
    from test_track_bo_gates import BO_YEARS
    pack = bo_pack("kr")
    clean = BG.cut_gate(pack, BO_YEARS["kr"])
    assert clean["g2"]["leaks"] == 0 and clean["g2"]["checked"] > 0
    leak_7(monkeypatch)
    leaky = BG.cut_gate(pack, BO_YEARS["kr"])
    assert leaky["g2"]["leaks"] > 0 and "밤 미국 값:고루 들기 수량" in leaky["g2"]["items"]


def _check_g4_counts_and_note(monkeypatch):
    """G4: 설계가 적으라고 한 건수가 모두 나오고 관문 로그 줄(note)에 찍힌다(수익률 없음). 미국은 해마다 시세 확보율도."""
    from bohelp import bo_pack

    from quant.lab.track import bogates as BG
    from test_track_bo_gates import BO_YEARS
    cut = BG.cut_gate(bo_pack("us"), BO_YEARS["us"])
    g4 = cut["g4"]
    for k in ("end_idle_holdings", "broken_open_days", "rival_limit_open_buys", "year_end_kr_sells", "resume_share_changes", "price_coverage_by_year"):
        assert k in g4
    line = BG.note({"cut": cut})
    assert "G4" in line and "end_idle_holdings 0" in line and "rival_limit_open_buys 0" in line
    for ratio, want in ((1.15, 1), (0.85, 0)):                                                 # 맞수의 상한가 시가 매수: 앞 종가의 1.15배(상한가)면 1건, 0.85배(하한가)면 0건
        _g4_rival_limit(monkeypatch, ratio, want)


def _g4_rival_limit(monkeypatch, ratio, want):
    from bohelp import bo_pack
    pack = bo_pack("kr")
    t, j = pack.pos("2011-03-16"), 0
    rise = ratio - 1.0
    up, dn = np.zeros_like(pack.limit_open), np.zeros_like(pack.limit_open)
    up[t, j], dn[t, j] = rise >= 0.15 - 1e-12, rise <= -0.15 + 1e-12            # 시가 ÷ 앞 종가 − 1 로 위·아래를 가른다
    pack = dc.replace(pack, limit_up_open=up, limit_open=dn)
    fill = {"side": "buy", "asset": pack.cols[j], "phase": "open", "date": pd.Timestamp("2011-03-16")}
    run, rival = type("R", (), {"held": [], "fills": []})(), type("V", (), {"fills": [fill]})()
    with monkeypatch.context() as mp:
        mp.setattr(CP, "run_until", lambda *a, **k: rival)
        mp.setattr(CP, "plan_of", lambda r: {})
        got = CP.g4(pack, runs=[run], spans=[(0, 1)], table=object())["rival_limit_open_buys"]
    assert got == want
