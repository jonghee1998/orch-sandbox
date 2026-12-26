"""추세선 돌파(Fable 설계 #808, TK_RULE_10·11) 관문: 자료 읽기 · 하루 평균 후보 수 · SPY 빈 날 · 잘린 구간 · 코스피200 빈 날·거래일 간격 · 봉인 뒤 0줄 · 흔들기 · 시간.

- 시도 0: 장부 줄·잠금이 없고 수익률은 로그·json에 쓰지 않는다. 공개 산출물에는 건수·날짜·분·이유만(종목 코드·이름 없음).
- data_items는 확인(borun.run_oos)의 잠그기 전 점검도 함께 쓴다.
- 흔들기: 확인 구간 안에서 신호가 난 처음·가운데·끝 날 t마다 원자료의 t 뒤 줄을 바꿔 묶음을 다시 만들고, t까지의 고점·선·신호와 P·S 장부의 t까지 주문·체결이 같은지 본다.
  하루 당긴 자료로 만든 묶음은 달라야 한다. 묶음을 다시 만드는 것은 id마다 최대 4번이고 바꾼 묶음은 한 번에 하나만 든다.
  한국은 같은 날짜의 미국 종가가 한국 종가보다 나중이라 미국 줄은 날짜 t부터 바꾼다(신호일 밤 값을 미리 쓰는 코드도 잡는다).
- 시간: 첫·끝 구간의 판 하나씩을 재어 id 하나의 전체 분을 어림하고, 맞수 200개로 150분을 넘으면 100개로, 그래도 넘으면 실행 불가.
"""
from __future__ import annotations

import dataclasses as _dc
import os
import time

import numpy as np
import pandas as pd

from quant.lab.track import bodata as BD
from quant.lab.track import book as B
from quant.lab.track import borun as BX
from quant.lab.track import codekey
from quant.lab.track import cutcheck as CP
from quant.lab.track import daybook as DB
from quant.lab.track import rules as R
from quant.lab.track import run as TR
from quant.lab.track import tests_bo as TB

LIMIT_MIN = 150.0
TOL = 1e-9
MAX_DATES = 3
_PANEL = ("open", "high", "low", "close", "adj", "ret", "value", "mcap", "traded", "listed")
_COMMON = ("spx", "fx", "div", "spx_open")


# ---------------------------------------------------------------- 자료 항목(관문과 잠그기 전 점검이 함께 씀)

def _late(x, last) -> int:
    return int((x.index > last).sum()) if isinstance(x, (pd.DataFrame, pd.Series)) else 0


def rows_after_seal(pack) -> int:
    """봉인(2025-06-30) 뒤 줄 수. 미국 주식은 2022-12-31 뒤도 센다. 원자료를 모르면 예외(모름은 실패)."""
    raw = pack.raw
    if raw is None:
        raise ValueError("원자료 없음")
    n = sum(_late(raw["common"][k], R.LAST) for k in _COMMON) + _late(pack.rets, R.LAST) + _late(pack.fx, R.LAST) + _late(pack.div, R.LAST)
    if pack.market == "us":
        return n + sum(_late(f, BD.US_LAST) for f in raw["px"].values()) + int((pack.cal > BD.US_LAST).sum())
    p = raw["stock"]["panel"]
    return n + sum(_late(t, R.LAST) for t in (*(getattr(p, a) for a in _PANEL), raw["stock"]["ret"], raw["stock"]["name"], raw["k"])) + int((pack.cal > R.LAST).sum())


def _blank(s, inside) -> int:
    v = pd.to_numeric(s, errors="coerce").to_numpy(dtype=float)
    return int((inside & ~np.isfinite(v)).sum())


def data_items(pack, years) -> dict:
    """→ {'ok', 'wait': [모자란 것(이유·건수만)], 'cands': {해: 하루 평균 후보 수}, …}. 하나라도 모자라면 자료 대기(잠그지 않음)."""
    years = [int(y) for y in years]
    lo, hi = pd.Timestamp(years[0], 1, 1), pd.Timestamp(years[-1] + R.WINDOW_YEARS - 1, 12, 31)
    idx, wait, out = pack.rets.index, [], {}
    late = rows_after_seal(pack)
    out["rows_after_seal"] = late
    if late:
        wait.append(f"봉인 뒤 자료 {late}줄")
    inside = np.asarray((idx >= lo) & (idx <= hi))
    if not inside.any():
        wait.append("구간 날짜 없음")
    op = pack.spx_open.reindex(idx)
    blank = {"SPY 종가": _blank(pack.rets[R.SPX], inside), "SPY 시가": _blank(op.where(op > 0), inside), "원/달러 환율": _blank(pack.fx.reindex(idx), inside)}
    out["blank_days"] = blank
    wait += [f"{k}(빈 날 {n}일)" for k, n in blank.items() if n]
    cut = sum(1 for y in years if not B.window_bounds(idx, [y], us_calendar=True))
    out["cut_windows"] = cut
    if cut:
        wait.append(f"구간 {cut}개 잘림(날짜 모자람)")
    per_day, cy = pack.cand.sum(axis=1), np.asarray(pack.cal.year)
    avg = {str(y): float(per_day[cy == y].mean()) if (cy == y).any() else 0.0 for y in range(years[0], years[-1] + R.WINDOW_YEARS)}
    out["cands"] = {y: round(v, 1) for y, v in avg.items()}
    floor = TB.MIN_CANDS[pack.market]
    few = [y for y, v in avg.items() if not v >= floor]                       # 반올림 전 값으로 본다
    if few:
        wait.append(f"하루 평균 후보 {floor}개 미만인 해 {len(few)}개({', '.join(few)})")
    if pack.market == "kr":
        first = pd.Timestamp(years[0] - 1, 1, 1)                              # 시장 필터의 200거래일 평균이 쓰는 앞 해부터
        cal = pack.cal[(pack.cal >= first) & (pack.cal <= hi)]
        k = pd.to_numeric(pack.raw["k"], errors="coerce").reindex(cal)
        out["k_blank_days"] = int((~(k > 0)).sum()) if len(cal) else None
        if out["k_blank_days"] != 0:
            wait.append(f"코스피200(빈 날 {out['k_blank_days']}일)" if len(cal) else "코스피200(값 없음)")
        edge = pd.DatetimeIndex([first, *cal, hi])                            # 앞·뒤가 모자란 것도 간격으로 센다
        out["calendar_gaps"] = int((edge[1:] - edge[:-1] > TR.KR_MAX_GAP).sum())
        if out["calendar_gaps"]:
            wait.append(f"한국 거래일 간격 14일 초과 {out['calendar_gaps']}건")
        ends = B.window_bounds(idx, years[-1:], us_calendar=True)
        if ends and not (len(pack.cal) and pack.cal[-1] >= ends[0][1]):       # 시세가 마지막 구간 끝 날보다 먼저 끝나면 청산 값을 모른다
            wait.append("한국 주식 시세가 마지막 구간 끝보다 먼저 끝남")
    out["wait"], out["ok"] = wait, not wait
    return out


# ---------------------------------------------------------------- 누수 관문(G1~G4): 가공 전 자료를 바꿔 묶음을 다시 만들어 본다(cutcheck.py)

class _Held:
    """진짜 판 S의 든 종목·체결 기록(날짜 고르기·G2용)."""

    def __init__(self, runs):
        self.held = [h for r in runs for h in r.held]
        self.fills = [f for r in runs for f in r.fills]
        self.p = runs[0].p if runs else None


def _s_runs(pack, table, bounds):
    return [CP.run_until(pack, table, "S", a, z, z) for a, z in bounds]


def make_cases(raw, pack, table, bounds) -> tuple[dict, int]:
    """자연히 3개가 안 되는 빈 날·정지 날을 관문이 만든다: 진짜 판이 산 종목의 매수 3거래일 뒤부터 줄을 지우거나(영영·며칠) 거래량을 0으로 한 자료를 바탕으로 삼는다.
    → (바탕 원자료, 만든 건수). 건수만 적는다(종목 이름 없음)."""
    runs = _s_runs(pack, table, bounds)
    buys, seen = [], set()
    for r in runs:
        for f in r.fills:
            if f["side"] == "buy" and f["asset"] != R.SPX and f["asset"] not in seen:
                seen.add(f["asset"])
                buys.append((f["asset"], r.p.pos(f["date"])))
    cal, codes, F, row = CP.to_cells(raw)
    F = {k: v.copy() for k, v in F.items()}
    at = {pack.cols[j]: codes.index(c) if c in codes else -1 for j, c in enumerate(pack.codes)}
    made = 0
    for k, (asset, b) in enumerate(buys[:3]):
        j, t = at.get(asset, -1), b + 3
        if j < 0 or t >= len(cal):
            continue
        if k == 0:
            row[t:, j] = False                                            # 영영 사라짐
        elif k == 1:
            row[t:t + 5, j] = False                                       # 며칠 비었다 돌아옴
        elif raw["market"] == "kr" and "volume" in F:
            F["volume"][t:t + 25, j] = 0.0                                # 정지 25일 뒤 재개
        else:
            row[t:t + 22, j] = False                                      # 미국: 21일 넘게 비었다 돌아옴(쉰 날 21일째부터 깎음)
        made += 1
    return (CP.from_cells(raw, cal, codes, F, row) if made else raw), made


def cut_gate(pack, years, *, part: int = 0, parts: int = 1, plates=CP.DAY_PLATES, n_rival: int = 2, code: str = "") -> dict:
    """G1~G4. 한 묶음(part/parts)만 돌려 부분 결과를 준다(모든 묶음이 같은 코드 지문으로 모여야 통과: cutcheck.merge). 수익률은 적지 않는다."""
    raw = pack.raw
    if raw is None:
        raise ValueError("원자료 없음")
    ctx = BX.Ctx(pack, years)
    bounds = ctx.bounds()
    table = ctx.base()
    out = {"part": int(part), "parts": int(parts), "code": code, "version": CP.VERSION, "ok": False}
    s_runs = _s_runs(pack, table, bounds)
    out["g4"] = CP.g4(pack, s_runs, bounds, table)                                # 건수는 원래 자료로(관문이 만든 구멍은 세지 않는다)
    days = CP.pick_days(pack, table, bounds, _Held(s_runs))
    natural = {g: len(v) for g, v in days.items()}
    made = 0
    thin = any(len(days[g]) < MAX_DATES for g in ("빈 날", "빈 날 경계")) or (pack.market == "kr" and len(days["정지 날"]) < MAX_DATES)
    if thin:
        raw, made = make_cases(raw, pack, table, bounds)
        if made:
            pack = _dc.replace(BD.build(raw), raw=raw)
            ctx = BX.Ctx(pack, years)
            table = ctx.base()
            days = CP.pick_days(pack, table, bounds, _Held(_s_runs(pack, table, bounds)))
    mine = CP.groups_of(days, part, parts)
    out["natural"], out["made"] = natural, made
    out["g1"] = CP.g1(raw, pack, table, bounds, mine, plates=plates, n_rival=n_rival)
    out["g2"] = CP.g2(raw, pack, table, bounds, _Held(s_runs if not made else _s_runs(pack, table, bounds)), plates=("P", "S"), n_rival=n_rival)
    out["g3"] = CP.g3(raw, pack, table, bounds, [d for ds in mine.values() for d in ds][:MAX_DATES], plates=("P", "S"))
    out["checked"] = out["g1"]["checked"] + out["g2"]["checked"]
    out["leaks"] = out["g1"]["leaks"] + out["g2"]["leaks"]
    out["ok"] = out["leaks"] == 0 and out["g1"]["checked"] > 0 and out["g3"]["ok"] and not out["g4"]["wait"]
    return out


# ---------------------------------------------------------------- 시간

N_DAY = len(BX.DAY_PLATES)                                                        # P·PA·PB·H·S
N_LEADER = len(TB.PLATES) - N_DAY                                                 # W_M·W_Q
N_NEIGHBOR = 2 * len(TB.KNOBS)
N_BEST = 1                                                                        # 가장 좋은 거래 뺀 판
N_TABLES = 1 + 4                                                                  # 기본 신호 표 + 배수·앞뒤 일수 이웃


def estimate_min(sec: dict, n_windows: int, n_random: int, n_report: int) -> float:
    """id 하나의 전체 분 = 자료 읽기 + 신호 표들 + 구간 수 × (매일 장부 판 전부 + W 판 + 고루 들기 + 무작위 맞수). sec = 구간 하나의 초."""
    per = sec["s"] * (N_DAY + N_NEIGHBOR + n_report + N_BEST) + sec["w"] * N_LEADER + sec["equal"] + sec["random"] * n_random * 2
    return (sec["load"] + sec["table"] * N_TABLES + n_windows * per) / 60.0


def pick_random(estimate, limit: float = LIMIT_MIN):
    """→ (맞수 수 | None, 분). 200개로 한도를 넘으면 100개, 그래도 넘으면 None(실행 불가). 정확히 한도는 넘은 것이 아니다."""
    for n in BX.N_RANDOM_OK:
        m = estimate(n)
        if m <= limit:
            return n, m
    return None, m


def time_items(pack, years, clock, load_sec: float) -> dict:
    """첫·끝 구간에서 S(기준 포함)·무작위 맞수·W·고루 들기를 하나씩 재어 큰 값으로 어림한다. 수익률은 적지 않는다."""
    def took(fn):
        t0 = clock()
        got = fn()
        return got, max(0.0, clock() - t0)
    years = [int(y) for y in years]
    sec = {"load": float(load_sec), "table": 0.0, "s": 0.0, "w": 0.0, "equal": 0.0, "random": 0.0}
    for y in dict.fromkeys((years[0], years[-1])):
        ctx = BX.Ctx(pack, [y])
        a, z = ctx.bounds()[0]
        _, x = took(ctx.base)
        sec["table"] = max(sec["table"], x)
        (_, runs), x = took(lambda: BX.plate(ctx, TB.REP))
        sec["s"] = max(sec["s"], x)
        for key, fn in (("w", lambda: BX.leader_rows(ctx, "M")), ("equal", lambda: DB.equal_hold_window(pack, a, z)),
                        ("random", lambda: DB.run_random(pack, ctx.base(), a, z, runs[y], 0))):
            sec[key] = max(sec[key], took(fn)[1])
    n, m = pick_random(lambda k: estimate_min(sec, len(years), k, len(BX.report_plates(pack.market))))
    return {"ok": n is not None, "n_random": n, "total_min": round(m, 2), "limit_min": LIMIT_MIN, "sec": {k: round(v, 3) for k, v in sec.items()}}


# ---------------------------------------------------------------- 관문 하나

def gate(pack, years, *, clock=time.monotonic, load_sec: float = 0.0, part: int = 0, parts: int = 1, code: str = "") -> dict:
    """묶음 하나의 관문. 하나라도 실패하면 pass False. cut = 누수 관문(G1~G4) 결과(G6: 이것이 ok이고 지금 버전일 때만 확인이 돈다)."""
    t = {"pass": False, "reasons": [], "data": data_items(pack, years)}
    if not t["data"]["ok"]:                                                       # 자료가 모자라면 장부가 오류로 멈추므로 누수 관문·시간은 재지 않는다
        t["reasons"] = [f"{TR.WAIT}: {x}" for x in t["data"]["wait"]]
        t["cut"] = {"ok": False, "version": CP.VERSION, "why": "자료 대기"}
        return t
    t["cut"] = cut_gate(pack, years, part=part, parts=parts, code=code)
    if not t["cut"]["ok"]:
        t["reasons"].append("누수 관문 실패(그 시각에 모르던 값을 쓰거나, 하루 당겨도 같거나, 건수 문턱 초과)")
    t["time"] = time_items(pack, years, clock, load_sec)
    if not t["time"]["ok"]:
        t["reasons"].append(f"실행 불가: 맞수 {BX.N_RANDOM_OK[-1]}개로도 {LIMIT_MIN:.0f}분 초과")
    t["pass"] = not t["reasons"]
    return t


def part_env() -> tuple[int, int]:
    """TK_GATE_PART='i/n'(i는 1부터 n까지): 날짜 묶음을 n개로 나눠 i번째만 돌린다(묶음 하나가 150분을 넘지 않게). → (0부터 센 번호, n).
    없거나 틀린 값이면 나누지 않고 한 번에 다 돈다. 1/3·2/3·3/3이 모두 모여야 합쳐진다."""
    try:
        i, n = (int(x) for x in os.environ.get("TK_GATE_PART", "").split("/"))
        if n >= 1 and 1 <= i <= n:
            return i - 1, n
    except ValueError:
        pass
    return 0, 1


def one(conn, store, spec, clock) -> dict:
    """등록된 id 하나의 관문(gates.run이 부름). gate_min = 관문 자신이 걸린 분."""
    info, start = TB.BO[spec.id], clock()
    pack, bad = BD.load(conn, store, info.market)
    load_sec = max(0.0, clock() - start)
    if bad:
        t = {"pass": False, "reasons": [f"{TR.WAIT}: {x}" for x in bad], "cut": {"ok": False, "version": CP.VERSION, "why": "자료 대기"}}
    else:
        part, parts = part_env()
        code = codekey.code_key()
        t = gate(pack, info.years, clock=clock, load_sec=load_sec, part=part, parts=parts, code=code)
        if parts > 1 and "g1" in t["cut"]:                                           # 날짜 묶음별로 나눠 돌린 부분 결과를 합친다(모두 모이고 코드 지문이 같아야 통과)
            store.put_json(f"lab/track/gates_parts/{spec.id}/{part}.json", t["cut"])
            got = [store.get_json(f"lab/track/gates_parts/{spec.id}/{i}.json", None) for i in range(parts)]
            t["cut"] = CP.merge([g for g in got if isinstance(g, dict)], parts, code)
            if not t["cut"]["ok"]:
                t["pass"] = False
                t["reasons"] = [*t["reasons"], f"누수 관문 묶음 합치기 실패({t['cut'].get('why', '누수')})"]
    t["gate_min"] = round(max(0.0, clock() - start) / 60.0, 2)
    if t["gate_min"] > LIMIT_MIN:                                                    # 묶음 하나가 150분을 넘으면 실행 불가
        t["pass"] = False
        t["reasons"] = [*t.get("reasons", []), f"실행 불가: 관문이 {t['gate_min']:.0f}분 걸려 {LIMIT_MIN:.0f}분 초과(묶음 하나 기준)"]
    return t


G4_NOTE = ("short_holes", "gone_stocks", "off_21_days", "limit_open_days", "broken_open_days", "end_idle_holdings", "resume_share_changes", "rival_limit_open_buys", "year_end_kr_sells")


def note(t) -> str:
    """관문 log·md 줄 끝: 어림 분·맞수 수·관문이 걸린 분(수익률 없음)."""
    x = t.get("time")
    g4 = (t.get("cut") or {}).get("g4")
    cnt = "" if not g4 else " · G4 " + " ".join(f"{k} {g4[k]}" for k in G4_NOTE if k in g4)
    est = f" · 확인 어림 {x['total_min']}분 · 무작위 맞수 {'모름' if x['n_random'] is None else x['n_random']}개" if x else ""
    return cnt + est + (f" · 관문 {t['gate_min']}분" if "gate_min" in t else "")
