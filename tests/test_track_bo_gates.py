"""추세선 돌파(Fable 설계 #808) 관문: 흔들기·자료 항목·시간·gates.run 연결. 합성 시세·가짜 종목·가짜 저장소만 — 인터넷·DB 없음."""
import dataclasses
import gc
import json
import re
import weakref

import numpy as np
import pandas as pd
import pytest
from bohelp import BO_WORDS, BO_YEARS, KR_LONG, Bars, BoStore, Conn, D, bo_pack, bo_raw, calm_walk, post_bars, us_store
from mixhelp import FakeConn

from quant.lab.track import bodata as BD
from quant.lab.track import bogates as BG
from quant.lab.track import borun as BX
from quant.lab.track import breakout as BK
from quant.lab.track import cutcheck as CP
from quant.lab.track import daybook as DB
from quant.lab.track import feats as FE
from quant.lab.track import gates as G
from quant.lab.track import rules as R
from quant.lab.track import run as TR
from quant.lab.track import spec as SP
from quant.lab.track import tests_bo as TB

MARKETS = pytest.mark.parametrize("market", ["us", "kr"])
BOTH = {"TK_RULE_10": "us", "TK_RULE_11": "kr"}


@pytest.fixture(autouse=True)
def _small(monkeypatch):
    """합성 종목은 12개라 후보 하한만 낮춘다."""
    monkeypatch.setattr(TB, "MIN_CANDS", {"us": 5, "kr": 5})


class Tick:
    """부를 때마다 step초씩 가는 가짜 시계."""

    def __init__(self, step):
        self.t, self.step = 0.0, step

    def __call__(self):
        self.t += self.step
        return self.t


def gate(pack, clock=None, **kw):
    return BG.gate(pack, BO_YEARS[pack.market], clock=clock or Tick(0.001), **kw)


# ---------------------------------------------------------------- 누수 관문(G1~G4)

@MARKETS
def test_clean_data_passes(market):
    t = gate(bo_pack(market))
    c = t["cut"]
    assert t["pass"] is True and t["reasons"] == [] and c["ok"] and c["leaks"] == 0 and c["g3"]["ok"] and c["g1"]["checked"] > 0 and c["g2"]["checked"] > 0
    assert c["version"] == CP.VERSION and t["data"]["rows_after_seal"] == 0 and not c["g4"]["wait"]


def test_gate_makes_missing_cases_and_counts_them():
    c = gate(bo_pack("us"))["cut"]
    assert c["natural"]["빈 날"] == 0 and c["made"] == 3 and c["g1"]["groups"]["빈 날"] == 3 and c["g1"]["groups"]["빈 날 경계"] == 3      # 자연 건수·만든 건수


def test_leaky_code_fails_the_gate(monkeypatch):
    def tomorrow(self, d):                                       # 고루 들기·W가 다음 날 후보를 보는 누수(G5 ⑨)
        i = self.pos(d)
        return [int(j) for j in np.flatnonzero(self.cand[min(i + 1, len(self.cal) - 1)])] if i >= 0 else []
    monkeypatch.setattr(BD.Pack, "candidates", tomorrow)
    t = gate(bo_pack("us"))
    assert t["pass"] is False and t["cut"]["ok"] is False and t["cut"]["leaks"] > 0 and any("누수 관문 실패" in r for r in t["reasons"])


def test_same_when_pulled_fails_and_g4_wait_blocks(monkeypatch):
    monkeypatch.setattr(CP, "pull_one_day", lambda raw: raw)       # 하루 당겨도 같으면 관문이 눈이 먼 것
    assert gate(bo_pack("us"))["cut"]["g3"]["ok"] is False
    monkeypatch.undo()
    pack = bo_pack("us")
    pack.gone[:] = 100                                            # 모든 종목이 사라졌다 돌아오면 건수 문턱(2%)을 넘어 자료 대기
    assert CP.g4(pack)["wait"] and any("2%" in w for w in CP.g4(pack)["wait"])


def test_parts_are_split_and_merged(tmp_path, monkeypatch):
    monkeypatch.setenv("TK_GATE_PART", "1/3")
    assert BG.part_env() == (0, 3)                                # 문서대로 1부터 센다: 1/3·2/3·3/3 → 안쪽 번호 0·1·2
    monkeypatch.setenv("TK_GATE_PART", "3/3")
    assert BG.part_env() == (2, 3)
    monkeypatch.setenv("TK_GATE_PART", "0/3")
    assert BG.part_env() == (0, 1)                                # 0이나 n 넘는 값은 틀린 값 → 나누지 않고 한 번에
    pack = bo_pack("us")
    parts = [gate(pack, part=i, parts=3, code="c1")["cut"] for i in range(3)]
    assert sum(p["g1"]["checked"] for p in parts) == gate(pack, code="c1")["cut"]["g1"]["checked"]      # 나눠 돌려도 점검 수는 같다
    assert CP.merge(parts, 3, "c1")["ok"] is True and CP.merge(parts[:2], 3, "c1")["ok"] is False


# ---------------------------------------------------------------- 자료 항목

@MARKETS
def test_candidate_floor(monkeypatch, market):
    pack, years = bo_pack(market), BO_YEARS[market]
    cands = BG.data_items(pack, years)["cands"]
    assert list(cands) == [str(y) for y in range(years[0], years[0] + 4)]
    monkeypatch.setitem(TB.MIN_CANDS, market, 12)
    c = np.tile(np.arange(len(pack.cols)) < 12, (len(pack.cal), 1))
    full = dataclasses.replace(pack, cand=c)
    assert BG.data_items(full, years)["ok"] is True                                           # 정확히 하한이면 통과
    c[np.flatnonzero(pack.cal.year == years[0] + 2)[0], 0] = False                             # 한 해에 하루 하나만 모자라도
    got = gate(full)
    assert got["pass"] is False and got["reasons"] == [f"자료 대기: 하루 평균 후보 12개 미만인 해 1개({years[0] + 2})"] and "shake" not in got
    assert got["data"]["cands"][str(years[0] + 2)] == 12.0                                     # 반올림한 값이 아니라 실제 평균으로 본다


def test_rows_after_seal():
    pack = bo_pack("us")
    raw, row = pack.raw, lambda x, d: pd.concat([x, x.iloc[-1:].set_axis([D(d)])])
    late = {**raw, "px": {**raw["px"], "TEST03": row(raw["px"]["TEST03"], "2023-01-03")}}
    ok = {**raw, "px": {**raw["px"], "TEST03": row(raw["px"]["TEST03"], "2022-12-30")}}
    seal = {**raw, "common": {**raw["common"], "fx": row(raw["common"]["fx"], "2025-07-01")}}
    for r, n in ((ok, 0), (late, 1), (seal, 1)):
        t = gate(dataclasses.replace(pack, raw=r))
        assert t["data"]["rows_after_seal"] == n and t["pass"] is (n == 0) and (n == 0 or t["reasons"] == ["자료 대기: 봉인 뒤 자료 1줄"])
    kr = bo_pack("kr")
    t = gate(dataclasses.replace(kr, raw={**kr.raw, "k": row(kr.raw["k"], "2025-07-01")}))
    assert t["pass"] is False and t["data"]["rows_after_seal"] == 1
    with pytest.raises(ValueError):
        BG.data_items(dataclasses.replace(pack, raw=None), BO_YEARS["us"])                      # 원자료를 모르면 통과시키지 않는다


def test_blank_days_and_cut_windows():
    pack = bo_pack("us")

    def hole(name, d):
        s = getattr(pack, name).copy()
        s.loc[D(d)] = np.nan
        return dataclasses.replace(pack, **{name: s})
    r = pack.rets.copy()
    r.loc[D("2005-05-03"), R.SPX] = np.nan
    for p, want in ((hole("spx_open", "2004-05-03"), "SPY 시가(빈 날 1일)"), (hole("fx", "2004-05-03"), "원/달러 환율(빈 날 1일)"), (dataclasses.replace(pack, rets=r), "SPY 종가(빈 날 1일)")):
        t = gate(p)
        assert t["pass"] is False and t["reasons"] == [f"자료 대기: {want}"] and "time" not in t
    assert BG.data_items(hole("spx_open", "2002-05-03"), BO_YEARS["us"])["ok"] is True          # 구간 기간 밖
    assert BG.data_items(pack, [2003, 2004, 2005])["cut_windows"] == 1


def test_korean_calendar_holes():
    pack, years = bo_pack("kr"), BO_YEARS["kr"]
    keep = lambda f: dataclasses.replace(pack, cal=pack.cal[f(pack.cal)], cand=pack.cand[f(pack.cal)])  # noqa: E731
    look = lambda p: BG.data_items(p, years)["wait"]  # noqa: E731
    assert look(pack) == []
    out14 = keep(lambda c: ~((c > D("2012-03-01")) & (c < D("2012-03-15"))))                   # 3월 1일 → 15일 = 14일: 넘지 않음
    assert look(out14) == []
    assert look(keep(lambda c: ~((c > D("2012-03-01")) & (c < D("2012-03-16"))))) == ["한국 거래일 간격 14일 초과 1건"]
    assert "한국 주식 시세가 마지막 구간 끝보다 먼저 끝남" in look(keep(lambda c: c < D("2014-12-30")))
    assert any("14일 초과" in w for w in look(keep(lambda c: c > D("2010-02-01"))))              # 앞이 늦게 시작
    k = pack.raw["k"].drop(D("2012-05-02"))
    assert look(dataclasses.replace(pack, raw={**pack.raw, "k": k})) == ["코스피200(빈 날 1일)"]


# ---------------------------------------------------------------- 시간

def test_time_limit_boundaries():
    sec = {"load": 0.0, "table": 0.0, "s": 0.0, "w": 0.0, "equal": 0.0, "random": 1.0}
    est = lambda windows: (lambda n: BG.estimate_min(sec, windows, n, 5))  # noqa: E731
    assert BG.LIMIT_MIN == 150.0
    assert BG.pick_random(est(22.5)) == (200, 150.0)                                           # 맞수는 두 판이라 22.5 × 400초 = 정확히 150분
    n, m = BG.pick_random(est(23))
    assert n == 100 and m == pytest.approx(23 * 200 / 60)
    assert BG.pick_random(est(45)) == (100, 150.0) and BG.pick_random(est(45.5))[0] is None
    assert BG.pick_random(lambda n: float("nan"))[0] is None                                   # 모르면 실행 불가
    one = dict.fromkeys(sec, 1.0)                                                             # 판 7 + 이웃 6 + 보고만 5 + 뺀 판 1 + 고루 들기 1 + 맞수를 모두 셈
    assert BG.estimate_min(one, 18, 200, 5) == pytest.approx((1 + 5 + 18 * (7 + 6 + 5 + 1 + 1 + 200 * 2)) / 60)      # 무작위 맞수는 두 판(대표·깎기 없는 판)이라 두 배
    assert len(BX.report_plates("us")) == 6 and len(BX.report_plates("kr")) == 6


def test_time_gate_with_fake_clock(monkeypatch):
    with monkeypatch.context() as mp:                                                           # 관문 묶음 하나가 150분을 넘으면 실행 불가(170분 막힘, 100분 통과)
        mp.setattr(BD, "load", lambda conn, store, market: (bo_pack(market), []))
        mp.setattr(BG, "gate", lambda pack, years, **k: {"pass": True, "reasons": [], "cut": {"ok": True}})
        for minutes, ok in ((170, False), (100, True)):
            ticks = iter([0.0, 0.0] + [minutes * 60.0] * 20)
            t = BG.one(None, BoStore(), SP.REGISTRY["TK_RULE_10"], lambda: next(ticks))
            assert t["gate_min"] == float(minutes) and t["pass"] is ok and (not ok) is any("실행 불가" in r for r in t["reasons"])
    pack = bo_pack("us")
    total = lambda n: 5 + 2 * (21 + 2 * n)  # noqa: E731                                            한 항목이 1초일 때 구간 2개의 전체 초
    for step, n in ((9000 / total(200) * 0.999, 200), (9000 / total(200) * 1.001, 100), (9000 / total(100) * 0.999, 100), (9000 / total(100) * 1.001, None)):
        t = gate(pack, Tick(step))
        assert t["time"]["n_random"] == n and t["pass"] is (n is not None) and t["time"]["ok"] is (n is not None)
        assert t["time"]["total_min"] == pytest.approx(step * total(n or 100) / 60, abs=0.01)
    assert t["reasons"] == ["실행 불가: 맞수 100개로도 150분 초과"]
    assert gate(pack, Tick(0.001), load_sec=9000.1)["time"]["n_random"] is None                 # 자료 읽기도 센다


def test_too_slow_gate_blocks_the_lock(tmp_path, monkeypatch):
    """100개로도 넘으면 관문이 실패로 적히고 확인이 잠그지 않는다(관문 → gates.json → 확인을 이어서)."""
    _stub_cut(monkeypatch)
    monkeypatch.setattr(SP, "REGISTRY", {k: SP.REGISTRY[k] for k in BOTH})
    monkeypatch.setattr(BD, "load", lambda conn, store, market: (bo_pack(market), []))
    monkeypatch.setattr(TB, "BO", {k: dataclasses.replace(v, years=tuple(BO_YEARS[v.market])) for k, v in TB.BO.items()})
    store, conn = _Live(), FakeConn()
    assert G.run(conn, store, "sha", tmp_path, lambda s: None, clock=Tick(60.0), code="CODE") == 0
    assert store.puts["lab/track/gates.json"]["tests"]["TK_RULE_10"]["pass"] is False
    assert BX.run_oos(conn, store, SP.REGISTRY["TK_RULE_10"], "sha", "CODE", tmp_path, lambda s: None, pack=bo_pack("us"), years=BO_YEARS["us"]) == 0 and conn.rows == []
    assert G.run(conn, store, "sha", tmp_path, lambda s: None, clock=Tick(15.0), code="CODE") == 0
    seen = []
    monkeypatch.setattr(BX, "random_means", lambda ctx, runs, n: seen.append(n) or [0.0] * n)
    BX.run_oos(conn, store, SP.REGISTRY["TK_RULE_10"], "sha", "CODE", tmp_path, lambda s: None, pack=bo_pack("us"), years=BO_YEARS["us"])
    assert seen == [100, 100] and conn.locks() == ["TK_RULE_10_OOS_LOCK"]                          # 관문이 줄인 100개로 돈다


class _Live(BoStore):
    """저장한 gates.json을 다시 읽어 주는 저장소."""

    def get_json(self, key, default=None):
        return self.puts.get(key, default)


# ---------------------------------------------------------------- gates.run 연결

def _stub_cut(monkeypatch):
    """누수 관문은 위에서 따로 시험했으니 연결 시험은 빠른 가짜로(연결·gates.json 모양을 보는 시험)."""
    monkeypatch.setattr(BG, "cut_gate", lambda pack, years, **k: {"ok": True, "version": CP.VERSION, "leaks": 0, "checked": 1, "g1": {}, "g2": {}, "g3": {}, "g4": {}, "natural": {}, "made": 0})


def _run_gates(tmp_path, monkeypatch, load, ids=tuple(BOTH), clock=None, real=False):
    if not real:
        _stub_cut(monkeypatch)
    monkeypatch.setattr(SP, "REGISTRY", {k: SP.REGISTRY[k] for k in ids})
    monkeypatch.setattr(BD, "load", load)
    monkeypatch.setattr(TB, "BO", {k: dataclasses.replace(v, years=tuple(BO_YEARS[v.market])) for k, v in TB.BO.items()})
    store, conn, said = _Live(), FakeConn(), []
    rc = G.run(conn, store, "sha", tmp_path, said.append, clock=clock or Tick(0.01), code="CODE")
    assert conn.rows == []                                                                    # 장부 줄 0·잠금 0
    return rc, store.puts["lab/track/gates.json"], said


@pytest.mark.parametrize("bad", ["us", "kr"])
def test_one_gate_error_keeps_others(tmp_path, monkeypatch, bad):
    def load(conn, store, market):
        if market == bad:
            raise ZeroDivisionError("KS_900010 TEST01")
        return bo_pack(market), []
    rc, js, said = _run_gates(tmp_path, monkeypatch, load)
    hurt, fine = (next(i for i, m in BOTH.items() if (m == bad) is x) for x in (True, False))
    assert rc == 3 and js["tests"][hurt] == {"pass": False, "reasons": ["관문 오류(ZeroDivisionError)"], "cut": {"ok": False, "version": CP.VERSION, "why": "연결 함수 없음 — 실행 불가"}}
    assert js["tests"][fine]["pass"] is True and js["tests"][fine]["time"]["n_random"] == 200


def test_gate_dispatch(tmp_path, monkeypatch):
    seen, reg = {}, SP.REGISTRY
    for mod, name in ((BG, "one"), (G, "_one_mix"), (G, "_one")):
        monkeypatch.setattr(mod, name, lambda conn, store, spec, clock, name=name: seen.setdefault(spec.id, name) and {"pass": False, "reasons": ["가짜"]})
    assert G.run(None, BoStore(), "sha", tmp_path, lambda s: None) == 0
    mix = {f"TK_RULE_{i}" for i in range(5, 10)}
    assert seen == {i: "one" if i in BOTH else "_one_mix" if i in mix else "_one" for i in reg} and len(seen) == 21


@MARKETS
def test_gate_output_has_no_names_or_returns(tmp_path, monkeypatch, market):
    sid = next(i for i, m in BOTH.items() if m == market)
    rc, js, said = _run_gates(tmp_path, monkeypatch, lambda conn, store, m: (bo_pack(m), []), ids=(sid,), real=True)
    text = "\n".join([*said, *(p.read_text(encoding="utf-8") for p in tmp_path.iterdir())])
    t = js["tests"][sid]
    assert rc == 0 and t["pass"] is True and not [w for w in BO_WORDS if w in text]
    assert any(re.search(r"확인 어림 [\d.]+분 · 무작위 맞수 200개 · 관문 [\d.]+분", s) for s in said) and "gate_min" in t
    assert not re.search(r"%p|liq|strat|diff|bench|nav|연율|수익", text)
    keys = {"pass", "reasons", "data", "cut", "time", "gate_min"}
    assert set(t) == keys and {"ok", "leaks", "checked", "g1", "g2", "g3", "g4", "version", "natural", "made"} <= set(t["cut"])
    assert set(t["time"]) == {"ok", "n_random", "total_min", "limit_min", "sec"} and set(t["data"]) <= {"rows_after_seal", "blank_days", "cut_windows", "cands", "k_blank_days", "calendar_gaps", "wait", "ok"}


def test_gate_waits_when_data_cannot_be_read(tmp_path, monkeypatch):
    rc, js, said = _run_gates(tmp_path, monkeypatch, BD.load)                                  # 빈 저장소·연결: 실제 읽기 경로
    for sid in BOTH:
        t = js["tests"][sid]
        assert t["pass"] is False and t["reasons"] and all(r.startswith(f"{TR.WAIT}: ") for r in t["reasons"]) and "gate_min" in t
    assert rc == 0 and not [w for w in BO_WORDS if w in "\n".join(said) + json.dumps(js, ensure_ascii=False)]


def test_gate_output_has_no_names_when_stock_files_fail(tmp_path, monkeypatch):
    """종목 파일 하나는 읽기 예외, 하나는 없음(실제 읽기 경로): 로그·gates.json·md에 종목 이름 없이 이유와 건수만 남는다."""
    def tweak(st):
        st.boom.add("prices/TEST02.parquet")
        del st.frames["prices/TEST03.parquet"]
    store, puts, said = us_store(3, tweak=tweak), {}, []
    store.put_json = puts.__setitem__
    monkeypatch.setattr(SP, "REGISTRY", {k: SP.REGISTRY[k] for k in BOTH})
    assert G.run(Conn(), store, "sha", tmp_path, said.append, clock=Tick(0.01), code="CODE") == 0
    assert "prices/TEST02.parquet" in store.asked and "prices/TEST03.parquet" in store.asked      # 이름이 샐 수 있는 길을 실제로 지났다
    files = {p.name: p.read_text(encoding="utf-8") for p in tmp_path.iterdir()}
    assert set(files) == {"track-gates.md", "track-gates.json"}
    for text in ("\n".join(said), files["track-gates.md"], files["track-gates.json"], json.dumps(puts, ensure_ascii=False)):
        assert "미국 종목 시세 1건(읽기 실패 RuntimeError)" in text and "미국 종목 시세 1건(파일 없음)" in text
        assert not [w for w in BO_WORDS if w in text]


def test_calm_walk_is_deterministic():
    a, b = calm_walk(KR_LONG, 3), calm_walk(KR_LONG, 3)
    assert (a.c == b.c).all() and (a.v == b.v).all()
