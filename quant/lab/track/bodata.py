"""추세선 돌파(Fable 설계 #808·#816) 자료 묶음: 읽기(load_raw)와 묶음 만들기(build_us·build_kr, 순수 함수)를 나눠 둔다(관문의 흔들기는 원자료를 바꿔 다시 만든다).

- 미국(TK_RULE_10): R2 prices/<기호>.parquet·members.csv·manifest.json(R2 클래스가 앞에 'dl/'을 붙인다), 2022-12-31까지. 한국(TK_RULE_11): R2 kr/px(kr.kr_stock_load)·
  코스피200(kr._k_levels). 공통: 켄 프렌치 달력·실러 배당·원/달러·SPY(data.load), SPY 시가(질의 하나). 종목 시세는 DB에서 읽지 않는다.
- 못 읽음·빈 값·모양 틀림은 모두 목록에 적고 묶음은 None(자료 대기). 목록에는 이유와 건수만 — 종목 기호·파일 이름을 넣지 않는다(공개 로그에 그대로 나간다).
- 가격은 모두 수정 가격(원래 값 × 배율). 미국 배율 = adj_factor, 한국 배율 = 등락률을 이은 지수(Panel.adj) ÷ 종가 — 그날까지 값만(설계 #816).
- 자산 이름: 'SPX', 미국 'US_<기호>', 한국 'KS_<코드>' — 메모리 안에서만 쓴다.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from quant.dl import members as M
from quant.lab.track import breakout as BO
from quant.lab.track import data as TD
from quant.lab.track import feats as FE
from quant.lab.track import kr as KR
from quant.lab.track import mixdata as MD
from quant.lab.track import rules as R

SPX = R.SPX
SPY = "SPY"
US_LAST = pd.Timestamp("2022-12-31")                  # 이 날 뒤 미국 종목 줄은 버린다(받은 자료의 끝)
SAMPLE_N = 200
GONE_DAYS = 20                                         # 줄이 이만큼 이어서 없으면 다음 날(L+21) 사라진 것으로 처리한다(설계 #816 C1)
CUT = {"kr": 0.5, "us": 0.3}                           # 깎기(대표): 거래 없는 날 평가를 이만큼 깎는다(C2)
TOL_BASE, TOL_FIT = 0.001, 0.02                        # 기준가 어긋남 허용 0.1% · 맞춤 허용 2%(C3)
DIV_LAG_MONTHS = 3                                     # SPX 배당률은 세 달 늦춰 쓴다(C5)
ID_MASK = {"WEN": "2008-09-30", "LSI": "2014-05-31", "AGN": "2015-03-31"}   # 정체 제외 구간(C7): 그 날까지는 다른 회사 시세일 수 있어 후보에서 뺀다(자료 한계, 매매 판단 아님)
DIV_MAX = 0.05                                         # 하루 배율 변화가 이보다 크면 분할로 본다
TOP_N = 200                                            # 한국 후보: 시가총액 상위
FIRST_YEAR = {"us": 2003, "kr": 2011}                  # 첫 시작 해 — 시장 필터(200거래일)를 위해 그 앞 해부터 SPX 값이 다 있어야 한다
PX_COLS = ("open", "high", "low", "close", "adj_factor", "volume")
_SPY_SQL = """select p.date, p.open, p.close from prices_daily p join instruments i on i.id = p.instrument_id
              where i.market = 'US' and i.code = 'SPY' and p.date <= %s order by p.date"""
_COMMON_NAMES = {R.MKT_FILE: "미국 시장 달력", SPY: "SPX 일 수익", R.FX_SERIES: "원/달러 환율", R.SHILLER_NAME: "SPX 배당수익률"}


@dataclass
class Pack:
    """한 시장의 묶음. 배열은 모두 그 시장 거래일 달력(cal) × 종목(cols)."""
    market: str
    cal: pd.DatetimeIndex
    codes: list                     # 기호·코드(동점 해시용, 공개 금지)
    cols: list                      # 자산 이름(장부용, 공개 금지)
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray                   # noqa: E741
    c: np.ndarray                   # 수정 종가(줄이 없는 날 NaN)
    last: np.ndarray                # 깎기 전 평가값(수정 종가를 앞 값으로 이은 것, 한국은 정지 중 평가를 넣은 보유 지수)
    turn: np.ndarray                # 거래대금
    traded: np.ndarray              # 줄이 있고 거래량 > 0
    live: np.ndarray                # 거래됐고 값이 깨지지 않은 날(사고팔 수 있는 날)
    cand: np.ndarray                # 그날 후보(지수 안 / 직전 달 끝 시총 상위 · 거래됨 · 거래된 날 252개 이상)
    gate: np.ndarray                # 시장 필터(지수 종가 > 200거래일 평균)
    rets: pd.DataFrame              # 미국 달력 일 수익: SPX + 종목(W 판·고루 들기·기준용)
    div: pd.DataFrame               # 같은 모양의 일 배당률
    fx: pd.Series
    spx_open: pd.Series             # SPX 시가 ÷ 종가
    tradable: dict                  # {'buy','sell'} 표(미국 달력 × 종목)
    kinds: dict
    counts: dict
    dv: str
    w_lists: dict | None = None     # 한국 W 판: 한국 달력 날 번호 → 후보 열 번호(FE.stock_candidates 그대로)
    raw: dict | None = field(default=None, repr=False)
    blank: np.ndarray = None        # 빈 날(첫 줄 뒤 줄이 없는 날)
    off: np.ndarray = None          # 쉰 날 수
    gone: np.ndarray = None         # 사라짐 처리 날 번호(L+21, 없으면 len(cal))
    dead: np.ndarray = None         # 사라짐 처리 날부터 영영 True
    open_ok: np.ndarray = None      # 시가 체결 가능(줄이 있고 시가가 유한한 양수이고 거래량 > 0)
    limit_open: np.ndarray = None   # 시가 하한가(한국만, 그날 시가와 기준가만으로)
    limit_up_open: np.ndarray = None  # 시가 상한가(한국만, 같은 방식 — 관문 G4의 건수용, 거래 규칙엔 안 씀)
    val: np.ndarray = None          # 평가값(깎은 상태면 깎기 전 × (1 − 깎기), 죽은 뒤는 그대로)
    cutstate: np.ndarray = None     # 깎은 상태
    cut: float = 0.0
    pause: pd.DataFrame | None = None   # 깎은 상태 표(미국 달력): W 판 손절 멈춤

    def arrays(self) -> dict:
        return {"o": self.o, "h": self.h, "l": self.l, "c": self.c, "turn": self.turn, "traded": self.traded}

    def pos(self, d) -> int:
        """d까지의 마지막 이 시장 거래일 번호(없으면 -1)."""
        return int(self.cal.searchsorted(pd.Timestamp(d), side="right") - 1)

    def candidates(self, d) -> list[int]:
        """그날 후보의 열 번호. 신호·무작위 맞수·고루 들기·후보 수 세기가 모두 이것 하나를 쓴다."""
        i = self.pos(d)
        return [int(j) for j in np.flatnonzero(self.cand[i])] if i >= 0 else []

    def w_candidates(self, d) -> list[int]:
        """W 판 결정일 후보: 미국은 그날 후보, 한국은 #701의 후보 읽기(결정일 시총 상위 200)."""
        return self.candidates(d) if self.w_lists is None else list(self.w_lists.get(self.pos(d), []))

    def kind_of(self, c):
        return self.kinds.get(c)

    def blank_cols(self, d) -> set:
        """날 d(그 시장 달력에서 d 이전 마지막 거래일로 판단)에 줄이 없는 종목 이름 — 연말 세금용 비례 매도에서 뺀다(C9)."""
        i = self.pos(d)
        return {self.cols[j] for j in np.flatnonzero(self.blank[i])} if i >= 0 and self.blank is not None else set()

    def end_factor(self, d) -> dict:
        """구간 끝 날 d(그 시장 달력에서 d 이전 마지막 거래일로 판단)에 거래 없는 날이지만 평가가 아직 안 깎인 종목 → 1 − 깎기(구간 끝 청산용)."""
        i = self.pos(d)
        if i < 0 or not self.cut:
            return {}
        return {self.cols[j]: 1.0 - self.cut for j in np.flatnonzero((self.off[i] > 0) & ~self.cutstate[i])}


# ---------------------------------------------------------------- 공통 자료

def _digest(x) -> str:
    b = x if isinstance(x, bytes) else json.dumps(x, sort_keys=True, ensure_ascii=False, default=str).encode()
    return hashlib.sha256(b).hexdigest()[:8]


def _spy_open(conn, idx) -> pd.Series | None:
    """SPY 시가 ÷ 종가(모르는 날 NaN). 줄이 없거나 읽기 실패면 None."""
    rows = TD._rows(conn, _SPY_SQL, (R.LAST.date(),))
    if not rows:
        return None
    df = pd.DataFrame(rows, columns=["date", "open", "close"])
    df["date"] = pd.to_datetime(df["date"])
    df = df[df["date"] <= R.LAST].drop_duplicates("date", keep="last").set_index("date").sort_index()
    x = df.apply(lambda s: pd.to_numeric(s, errors="coerce")).astype(float)
    x = x.where(np.isfinite(x) & (x > 0))
    return (x["open"] / x["close"]).reindex(idx)


def load_common(conn, store, market: str):
    """→ (공통 원자료 | None, 못 읽은 것 목록)."""
    from quant.lab.track import run as TR
    rets, fx, div, meta = TD.load(conn, store, [], [SPY])
    bad = []
    for m in meta.get("missing") or []:
        name = next((v for k, v in _COMMON_NAMES.items() if str(m).startswith(k)), "공통 자료")
        bad.append(f"{name}(없거나 모자람)")
    if bad:
        return None, list(dict.fromkeys(bad))
    cut = MD._cut_calendar(rets, fx, div)
    if cut is None:
        return None, ["원/달러 환율(시작 뒤 빈 날)"]
    rets, fx, div = cut
    last = min(US_LAST, R.LAST) if market == "us" else R.LAST
    idx = rets.index[rets.index <= last]
    ratio = _spy_open(conn, idx)
    need = idx >= pd.Timestamp(FIRST_YEAR[market] - 1, 1, 1)
    if not need.any():
        return None, ["SPX 일 수익(구간 날짜 없음)"]
    spx = rets.loc[idx, SPY].astype(float)
    n = int((~np.isfinite(spx[need])).sum())
    if n:
        bad.append(f"SPX 일 수익(빈 날 {n}일)")
    if ratio is None:
        bad.append("SPX 시가(줄 없음)")
    elif int(ratio[need].isna().sum()):
        bad.append(f"SPX 시가(빈 날 {int(ratio[need].isna().sum())}일)")
    if bad:
        return None, bad
    return {"spx": spx, "fx": fx.loc[idx].astype(float), "div": div.loc[idx, SPY].astype(float), "spx_open": ratio, "dv": TR._data_version(meta)}, []


# ---------------------------------------------------------------- 미국 읽기

_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def _spells(data) -> list:
    """members.csv 바이트 → 지수 구간 목록. 열 이름·날짜 모양이 틀리거나 줄이 없으면 ValueError."""
    text = data.decode("utf-8") if isinstance(data, bytes) else data
    if not isinstance(text, str) or not text.strip():
        raise ValueError("빈 글")
    if not {"ticker", "start_date", "end_date"} <= {x.strip() for x in text.splitlines()[0].split(",")}:
        raise ValueError("열 이름 틀림")
    sp = M.parse(text)
    if not sp:
        raise ValueError("줄 없음")
    for s in sp:
        for x in (s.start, *([s.end] if s.end is not None else [])):
            if not _DAY.fullmatch(x):
                raise ValueError("날짜 모양 틀림")
            pd.Timestamp(x)
    return sp


def _clean_rows(df: pd.DataFrame) -> pd.DataFrame:
    """종목 줄: 같은 날짜는 마지막 줄만, 날짜 순 정렬, 숫자로, 2022-12-31 뒤 줄은 버림."""
    x = df[["date", *PX_COLS]].copy()
    x["date"] = pd.to_datetime(x["date"], errors="raise")
    if x["date"].isna().any():
        raise ValueError("날짜 없음")
    x = x.drop_duplicates("date", keep="last").set_index("date").sort_index()
    x = x.apply(lambda s: pd.to_numeric(s, errors="coerce")).astype(float)
    return x[x.index <= US_LAST]


def _usable(x: pd.DataFrame) -> bool:
    """가격 넷과 배율이 모두 유한한 양수이고 거래량을 아는 줄이 하나라도 있나. 없으면 그 종목은 '시세 없음'이 아니라 모름이다."""
    v = x[list(PX_COLS)].to_numpy(dtype=float)
    return bool((np.isfinite(v).all(axis=1) & (v[:, :-1] > 0).all(axis=1)).any())       # 거래량(마지막 열)은 0이어도 아는 값


def _load_us(store, sample_n: int):
    """→ (종목 원자료 사전 | None, 못 읽은 것 목록)."""
    bad, spells, man, dv = [], None, None, []
    try:
        blob = store.get("members.csv")
        if blob is None:
            bad.append("지수 구성종목 목록(없음)")
        else:
            spells = _spells(blob)
            dv.append(f"members:{_digest(blob if isinstance(blob, bytes) else str(blob).encode())}")
    except Exception as e:  # noqa: BLE001 — 읽기 실패·모양 틀림은 모름
        spells = None
        bad.append(f"지수 구성종목 목록(읽기 실패 {type(e).__name__})")
    try:
        man = store.get_json("manifest.json")
        if not isinstance(man, dict):
            man = None
            bad.append("미국 시세 받은 목록(없거나 모양 틀림)")
        else:
            dv.append(f"manifest:{_digest(man)}")
    except Exception as e:  # noqa: BLE001
        man = None
        bad.append(f"미국 시세 받은 목록(읽기 실패 {type(e).__name__})")
    if spells is None or man is None:
        return None, bad
    sample = M.sample(spells, sample_n)
    if len(sample) < sample_n:
        bad.append(f"지수 구성종목 표본 모자람({len(sample)}/{sample_n})")
    why, px, none = Counter(), {}, 0
    for t in sample:
        info = man.get(t)
        rows = info.get("rows") if isinstance(info, dict) else None
        if t not in man:
            why["받은 목록에 없음"] += 1
        elif isinstance(rows, bool) or not isinstance(rows, int) or rows < 0:
            why["줄 수 모름"] += 1
        elif rows == 0:
            none += 1                                              # 받았지만 시세가 없는 종목(건수만)
        else:
            try:
                f = store.get_frame(f"prices/{t}.parquet")
                if f is None:
                    why["파일 없음"] += 1
                elif not {"date", *PX_COLS} <= set(f.columns):
                    why["열 부족"] += 1
                elif not len(f):
                    why["빈 표"] += 1
                elif len(f) < rows:
                    why["줄 모자람"] += 1
                else:
                    x = _clean_rows(f)
                    if not len(x):
                        why["2022년까지 줄 없음"] += 1
                    elif not _usable(x):
                        why["쓸 수 있는 값 없음"] += 1
                    else:
                        px[t] = x
            except Exception as e:  # noqa: BLE001
                why[f"읽기 실패 {type(e).__name__}"] += 1
    bad += [f"미국 종목 시세 {n}건({k})" for k, n in sorted(why.items())]
    if bad:
        return None, bad
    return {"spells": [s for s in spells if s.ticker in set(sample)], "px": px, "counts": {"표본": len(sample), "시세 없음": none}, "dv": "|".join(dv)}, []


# ---------------------------------------------------------------- 묶음 만들기(순수)

def lag_div(s: pd.Series, months: int = DIV_LAG_MONTHS) -> pd.Series:
    """SPX 배당률을 months달 늦춘다(설계 #816 C5·V20): 그달에 쓰는 값 = months달 전 달의 월 값 ÷ 그달 거래일 수. 앞 달이 없는 첫 달들은 제 달 값을 그대로 둔다."""
    if not len(s):
        return s
    per = s.index.to_period("M")
    n = pd.Series(1.0, index=s.index).groupby(per).transform("sum")
    month = (s * n).groupby(per).first()
    month.index = month.index + int(months)
    got = pd.Series(month.reindex(per).to_numpy(dtype=float), index=s.index) / n
    return got.where(got.notna(), s)


def id_masked(cal, codes) -> np.ndarray:
    """회사 정체 제외 구간(코드 상수 ID_MASK)에 든 날 표(날짜 × 종목)."""
    out = np.zeros((len(cal), len(codes)), dtype=bool)
    for j, t in enumerate(codes):
        if t in ID_MASK:
            out[np.asarray(cal <= pd.Timestamp(ID_MASK[t])), j] = True
    return out


def _carry(c: np.ndarray) -> np.ndarray:
    return pd.DataFrame(np.where(np.isfinite(c) & (c > 0), c, np.nan)).ffill().to_numpy(dtype=float).reshape(c.shape)


def states(row: np.ndarray, traded: np.ndarray) -> dict:
    """그날까지의 줄 유무·거래만으로 정하는 상태 표(설계 C1·V16). 모두 시장 달력 × 종목.
    blank = 첫 줄 뒤 줄이 없는 날 · off = 쉰 날 수(마지막 거래일 뒤 이어진 거래 없는 날, 거래된 날 0) · gone = 줄 없는 날이 20일 이어진 다음 날(L+21)의 번호(없으면 T)
    · dead = gone 이후 영영(되돌리지 않음) · cut = 깎은 상태(빈 날이거나 쉰 날 21일 이상)."""
    T, N = row.shape
    started = np.cumsum(row, axis=0) > 0
    blank = started & ~row
    off, run = np.zeros((T, N), dtype=int), np.zeros((T, N), dtype=int)
    for i in range(T):
        po, pr = (off[i - 1], run[i - 1]) if i else (0, 0)
        off[i] = np.where(started[i] & ~traded[i], po + 1, 0)
        run[i] = np.where(blank[i], pr + 1, 0)
    hit = np.zeros((T, N), dtype=bool)
    if T > 1:
        hit[1:] = run[:-1] >= GONE_DAYS
    dead = np.maximum.accumulate(hit, axis=0) if T else hit
    gone = np.where(dead.any(axis=0), dead.argmax(axis=0), T) if T else np.zeros(N, dtype=int)
    return {"blank": blank, "off": off, "gone": gone.astype(int), "dead": dead, "cut": blank | (off > GONE_DAYS) | dead}


def _basis(close, ret, chg, row, cnt):
    """기준가 B = 종가 − 전일 대비. 비면 종가 ÷ (1 + 등락률). 둘 다 있는데 0.1% 넘게 어긋나면 큰 쪽. 둘 다 비면 NaN(부르는 쪽이 대체값)."""
    nan = np.full(close.shape, np.nan)
    with np.errstate(invalid="ignore", divide="ignore"):
        bc = close - chg if chg is not None else nan
        br = np.where(np.isfinite(ret) & (ret > -1.0), close / (1.0 + ret), np.nan) if ret is not None else nan
        ok_c, ok_r = np.isfinite(bc) & (bc > 0), np.isfinite(br) & (br > 0)
        mis = ok_c & ok_r & (np.abs(bc - br) > TOL_BASE * bc)
    cnt["기준가 어긋남"] += int((row & mis).sum())
    cnt["기준가를 등락률로 구함"] += int((row & ~ok_c & ok_r).sum())
    return np.where(ok_c, np.where(mis, np.maximum(bc, br), bc), np.where(ok_r, br, np.nan))


def kr_holder_index(close, ret, chg, open_, shares, mcap, row, traded, cut: float) -> dict:
    """한국 보유 지수 하나(설계 #816 C3). 모든 값은 그날 시가 전에 알 수 있는 것: 앞 날까지의 지수, 그날 기준가·상장주식수, 앞 줄들의 종가·주식수.
    지수(d) = 지수(d−1) × g × 종가 ÷ B, 배율(d) = 지수(d−1) × g ÷ B(그날 종가는 배율에 들어가지 않는다). 재개일(L0 뒤 정지·빈 날이 있었고 다시 거래)은 지수(L0)에서 이어 g를 정한다.
    cut = 깎기(0이면 깎기 없는 판: g = H). → {'idx','mult','base','counts'}. 건수는 이유별로만."""
    T, N = close.shape
    cnt: Counter = Counter()
    B = _basis(close, ret, chg, row, cnt)
    with np.errstate(invalid="ignore", divide="ignore"):
        n_t = shares.astype(float) if shares is not None else np.full((T, N), np.nan)
        if mcap is not None:
            n_t = np.where(np.isfinite(n_t) & (n_t > 0), n_t, mcap / close)
    n_t = np.where(np.isfinite(n_t) & (n_t > 0), n_t, np.nan)
    idx, mult, base = (np.full((T, N), np.nan) for _ in range(3))
    cur, i_l0, c_l0, n_l0 = (np.full(N, np.nan) for _ in range(4))
    H, started, gap = np.ones(N), np.zeros(N, dtype=bool), np.zeros(N, dtype=bool)
    resumed = []                                                                    # 재개일 (날, 종목) — 재개 뒤 주식수 변경 건수(진단일 뿐 지수에 쓰지 않음)
    for i in range(T):
        r, tr = row[i], traded[i]
        first = r & ~started
        cl = close[i]
        if first.any():
            cur[first], i_l0[first], c_l0[first], n_l0[first] = 1.0, 1.0, cl[first], n_t[i][first]
            H[first], gap[first] = 1.0, ~tr[first]
            idx[i][first], mult[i][first], base[i][first] = 1.0, 1.0 / cl[first], cl[first]
        started |= r
        blank = ~r & started
        idx[i][blank] = cur[blank]                                                  # 줄 없는 날: 앞 값 그대로
        gap |= blank
        with np.errstate(invalid="ignore", divide="ignore"):
            halt = r & ~first & ~tr
            if halt.any():                                                          # 정지 줄: 정지 중 평가 = 앞 값 × min(1, 종가 ÷ B)
                bx = np.where(np.isfinite(B[i]), B[i], c_l0)
                f = np.minimum(1.0, cl / bx)
                cur[halt] = (cur * f)[halt]
                H[halt] = (H * f)[halt]
                gap |= halt
                idx[i][halt], mult[i][halt], base[i][halt] = cur[halt], (cur / cl)[halt], bx[halt]
            day = r & ~first & tr
            if not day.any():
                continue
            usual, back = day & ~gap, day & gap
            nb = np.isfinite(B[i])
            cnt["평소 날 기준가 모름"] += int((usual & ~nb).sum())
            bu = np.where(nb, B[i], c_l0)
            cnt["평소 날 기준가 ≠ 앞 종가"] += int((usual & nb & (np.abs(bu - c_l0) > TOL_BASE * c_l0)).sum())
            bb = np.where(nb, B[i], open_[i] if open_ is not None else c_l0)
            bb = np.where(np.isfinite(bb) & (bb > 0), bb, c_l0)
            cnt["재개일 기준가 모름"] += int((back & ~nb).sum())
            bx = np.where(usual, bu, bb)
            p = bx / c_l0
            nn = n_t[i]
            known = np.isfinite(nn) & np.isfinite(n_l0)
            cnt["재개일 주식수 모름"] += int((back & ~known).sum())
            s = np.where(known, nn / n_l0, 1.0)
            k0 = p * s
            share_up = s > 1.0 + TOL_FIT
            fits = (k0 >= 1.0 - TOL_FIT) & (k0 <= 1.0 + TOL_FIT)
            other = share_up & ~fits
            k = np.where(other, p, k0)
            c1 = k < (1.0 - TOL_FIT) * H
            c2 = ~c1 & (k <= (1.0 + TOL_FIT) * H)
            c3 = ~c1 & ~c2 & (p > 1.0 + TOL_FIT)
            g = np.where(c1, k, np.where(c2, H, np.where(c3, np.minimum(H, 1.0 - cut), H)))
            if cut == 0:
                g = H.copy()
            for name, m in (("① 손실 인정", c1), ("② 같음", c2), ("③ 모르는 상승 깎음", c3), ("④ 사슬이 낮음", ~c1 & ~c2 & ~c3),
                            ("남의 몫 신주로 봄", other), ("분할로 봄", share_up & fits & c2)):
                cnt["재개 " + name] += int((back & m).sum())
            resumed += [(i, int(j)) for j in np.flatnonzero(back)]
            start = np.where(usual, cur, i_l0)
            gg = np.where(usual, 1.0, g)
            new = start * gg * cl / bx
            m_ = start * gg / bx
            idx[i][day], mult[i][day], base[i][day] = new[day], m_[day], bx[day]
            cur[day], i_l0[day], c_l0[day] = new[day], new[day], cl[day]
            n_l0[day] = np.where(np.isfinite(nn), nn, n_l0)[day]
            H[day], gap[day] = 1.0, False
    cnt["재개 뒤 20거래일 안 주식수 10% 넘게 바뀜"] += 0
    for i, j in resumed:
        n0, after = n_t[i, j], n_t[i + 1:i + 21, j]
        if np.isfinite(n0) and (np.isfinite(after) & (np.abs(after / n0 - 1.0) > 0.10)).any():
            cnt["재개 뒤 20거래일 안 주식수 10% 넘게 바뀜"] += 1
    return {"idx": idx, "mult": mult, "base": base, "counts": dict(cnt)}


def _freeze(val: np.ndarray, gone: np.ndarray) -> np.ndarray:
    """영영 사라진 종목은 그날부터 값이 그대로(수익 0)."""
    out = val.copy()
    for j, g in enumerate(gone):
        if 0 < g < len(val):
            out[g:, j] = val[g - 1, j]
    return out


def _finish(com, raw, cal, codes, prefix, kind, a, *, univ, st, open_ok, limit_open, cut, gate, stock_rets, stock_div, flags, counts, w_lists=None, limit_up_open=None) -> Pack:
    idx = com["spx"].index
    cols = [prefix + str(c) for c in codes]
    live = a["traded"] & BO.valid_bars(a["o"], a["h"], a["l"], a["c"])
    dead = st["dead"]
    cand = univ & a["traded"] & (np.cumsum(a["traded"], axis=0) >= BO.MIN_DAYS) & ~dead
    rets, div = (pd.concat([pd.DataFrame({SPX: com[k]}), pd.DataFrame(np.asarray(t), index=idx, columns=cols)], axis=1)
                 for k, t in (("spx", stock_rets), ("div", stock_div)))
    last = a["last"]
    val = _freeze(last * np.where(st["cut"], 1.0 - cut, 1.0), st["gone"])
    pause = pd.DataFrame(st["cut"], index=cal, columns=cols).reindex(idx.union(cal)).ffill().fillna(False).astype(bool).reindex(idx)   # 쉬는 날(한국 휴장일)에는 앞 한국 거래일의 깎은 상태를 잇는다(C1)
    n_gone = int((st["gone"] < len(cal)).sum())
    return Pack(market=raw["market"], cal=cal, codes=list(codes), cols=cols, o=a["o"], h=a["h"], l=a["l"], c=a["c"], last=last, turn=a["turn"],
                traded=a["traded"], live=live, cand=cand, gate=gate, rets=rets, div=div, fx=com["fx"], spx_open=com["spx_open"],
                tradable=flags(live, cols), kinds={SPX: "spx", **{c: kind for c in cols}}, counts={**raw.get("counts", {}), **counts, "종목": len(cols), "사라짐 처리 종목": n_gone},
                dv=f"{com['dv']}|{raw['dv']}", w_lists=w_lists, raw=raw, blank=st["blank"], off=st["off"], gone=st["gone"], dead=dead, open_ok=open_ok, limit_open=limit_open, limit_up_open=limit_up_open,
                val=val, cutstate=st["cut"], cut=float(cut), pause=pause)


def _common(raw) -> dict:
    """원자료의 공통 자료. SPX 배당률은 세 달 늦춰 쓴다(V20): 원자료는 그대로 두고 묶음 만들 때 늦춘다."""
    com = raw["common"]
    return {**com, "div": lag_div(com["div"])}


def build_us(raw: dict, cut: float | None = None) -> Pack:
    """미국 원자료 → 묶음. 후보 = 편입일부터 편출일 전날까지 지수 안에 있던 표본 종목(2022년 뒤 시작하는 구성 줄은 버림, 정체 제외 구간은 뺌)."""
    cut = CUT["us"] if cut is None else float(cut)
    com = _common(raw)
    cal = com["spx"].index[com["spx"].index <= US_LAST]
    codes = sorted(raw["px"])
    T, N = len(cal), len(codes)
    x = {c: np.full((T, N), np.nan) for c in PX_COLS}
    for j, t in enumerate(codes):
        f = raw["px"][t].reindex(cal)
        for c in PX_COLS:
            x[c][:, j] = f[c].to_numpy(dtype=float)
    row = np.isfinite(x["close"])
    with np.errstate(invalid="ignore", over="ignore"):
        fac = x["adj_factor"]                                                        # 유한한 양수가 아니면 그날 값이 깨진 것이 된다(valid_bars·_carry가 거름)
        a = {k: x[c] * fac for k, c in (("o", "open"), ("h", "high"), ("l", "low"), ("c", "close"))}
        a["turn"] = x["close"] * x["volume"]
        a["traded"] = row & (x["volume"] > 0)
        ok = np.isfinite(x["open"]) & (x["open"] > 0) & np.isfinite(a["o"]) & (a["o"] > 0)
    open_ok = row & a["traded"] & ok
    st = states(row, a["traded"])
    univ = np.zeros((T, N), dtype=bool)
    at = {t: j for j, t in enumerate(codes)}
    for s in raw["spells"]:
        if s.ticker in at and pd.Timestamp(s.start) <= US_LAST:
            univ[(cal >= pd.Timestamp(s.start)) & ((cal < pd.Timestamp(s.end)) if s.end is not None else True), at[s.ticker]] = True
    univ &= ~id_masked(cal, codes)
    last, carry = _carry(a["c"]), _carry(fac)
    a["last"] = last
    val = _freeze(last * np.where(st["cut"], 1.0 - cut, 1.0), st["gone"])
    rets, div = np.full((T, N), np.nan), np.zeros((T, N))
    if T:
        rets[1:] = val[1:] / val[:-1] - 1.0
        rets[np.isnan(rets) & np.isfinite(val)] = 0.0                               # 첫 줄이 있는 날
        y = np.zeros((T, N))
        y[1:] = np.nan_to_num(carry[1:] / carry[:-1] - 1.0)
        div = np.where((y > 0) & (y <= DIV_MAX + BO.EPS) & ~st["dead"], y, 0.0)

    def flags(live, cols):
        return {"buy": pd.DataFrame(live & ~st["dead"], index=cal, columns=cols), "sell": pd.DataFrame(live | st["dead"], index=cal, columns=cols)}   # 죽은 날부터는 팔 수 있다(칸이 묶이지 않게)
    level = (1.0 + com["spx"].fillna(0.0)).cumprod().where(com["spx"].notna())
    n_sp = {c: sum(1 for s in raw["spells"] if s.ticker == c) for c in codes}
    ends = {c: [s.end for s in raw["spells"] if s.ticker == c] for c in codes}
    after = sum(1 for c, e in ends.items() if e and None not in e and a["traded"][min(T, int(cal.searchsorted(pd.Timestamp(max(e)))) + GONE_DAYS):, at[c]].any())   # 편출 뒤 20거래일 넘게 시세가 이어지는 기호
    counts = {"지수 구간 둘 이상 기호": sum(1 for n in n_sp.values() if n > 1), "정체 제외 구간": sum(1 for c in codes if c in ID_MASK), "편출 뒤 시세 이어짐 기호": after}
    return _finish(com, raw, cal, codes, "US_", "us_stock", a, univ=univ, st=st, open_ok=open_ok, limit_open=np.zeros((T, N), dtype=bool), limit_up_open=np.zeros((T, N), dtype=bool), cut=cut,
                   gate=BO.index_gate(level).reindex(cal).to_numpy(bool), stock_rets=rets, stock_div=div, flags=flags, counts=counts)


def build_kr(raw: dict, top_n: int = TOP_N, cut: float | None = None) -> Pack:
    """한국 원자료 → 묶음. 후보 = 직전 달 마지막 한국 거래일의 시가총액 상위 top_n 보통주(FE.stock_candidates, 상장폐지 종목 포함).
    값은 보유 지수(kr_holder_index)로 이은 수정 가격이다."""
    from quant.lab.track import run as TR
    cut = CUT["kr"] if cut is None else float(cut)
    com, stock = _common(raw), raw["stock"]
    p, cal = stock["panel"], stock["panel"].dates
    idx = com["spx"].index
    memo: dict[int, list] = {}

    def top(i):
        if i not in memo:
            memo[i] = FE.stock_candidates(stock, cal[i], top_n) if i >= 0 else []
        return memo[i]
    month = np.asarray(cal.year * 12 + cal.month)
    starts = [i for i in range(1, len(cal)) if month[i] != month[i - 1]]             # 새 달의 첫 거래일
    spans = [(i, (starts[m + 1] if m + 1 < len(starts) else len(cal)), top(i - 1)) for m, i in enumerate(starts)]
    decide = sorted({int(cal.searchsorted(d, side="right") - 1) for d in MD.decision_days(idx)} - {-1})
    codes = sorted({c for _, _, cs in spans for c in cs} | {c for i in decide for c in top(i)})
    at = {c: j for j, c in enumerate(codes)}
    T, N = len(cal), len(codes)
    arr = lambda f: None if f is None else f[codes].to_numpy(dtype=float)  # noqa: E731
    close, listed = arr(p.close), p.listed[codes].to_numpy(bool)
    with np.errstate(invalid="ignore", divide="ignore", over="ignore"):
        row = listed & np.isfinite(close) & (close > 0)
    traded = p.traded[codes].to_numpy(bool) & row
    raw_open, vol = arr(p.open), arr(p.volume)
    holder = kr_holder_index(close, arr(p.ret), arr(stock.get("chg")), raw_open, arr(p.shares), arr(stock.get("mcap_raw")), row, traded, cut)
    fac = np.where(row, holder["mult"], np.nan)
    high, low = arr(p.high), arr(p.low)
    with np.errstate(invalid="ignore", divide="ignore", over="ignore"):
        a = {"o": raw_open * fac, "h": high * fac, "l": low * fac, "c": close * fac, "turn": arr(p.value), "traded": traded, "last": holder["idx"]}
        width = np.array([KR.limit_width(d) for d in cal]).reshape(-1, 1)
        ok = np.isfinite(raw_open) & (raw_open > 0) & np.isfinite(a["o"]) & (a["o"] > 0)
        limit_open = ok & np.isfinite(holder["base"]) & (raw_open / holder["base"] - 1.0 <= -width + 1e-12)       # 시가 하한가(그날 시가와 기준가만)
        limit_up_open = ok & np.isfinite(holder["base"]) & (raw_open / holder["base"] - 1.0 >= width - 1e-12)     # 시가 상한가
    open_ok = row & traded & ok & ((vol > 0) if vol is not None else True)
    st = states(row, traded)
    univ = np.zeros((T, N), dtype=bool)
    for i, j, cs in spans:
        univ[i:j, [at[c] for c in cs]] = True
    val = _freeze(holder["idx"] * np.where(st["cut"], 1.0 - cut, 1.0), st["gone"])
    kr_ret = np.full((T, N), np.nan)
    if T:
        with np.errstate(invalid="ignore", divide="ignore"):
            kr_ret[1:] = val[1:] / val[:-1] - 1.0
        kr_ret[np.isnan(kr_ret) & np.isfinite(val)] = 0.0
    al = TR.align_kr_returns(pd.DataFrame(kr_ret, index=cal, columns=codes), idx) if N else pd.DataFrame(index=idx)

    def flags(live, cols):
        out = []
        for k, t in enumerate(MD._stock_flags(p, codes)):
            m = t.to_numpy(bool) & live
            m = (m & ~st["dead"]) if k == 0 else (m | st["dead"])                    # 죽은 날부터는 팔 수 있다
            out.append(pd.DataFrame(m, index=cal, columns=cols).reindex(idx, fill_value=False))      # 한국 휴장일은 거래 불가
        return dict(zip(("buy", "sell"), out))
    w_lists = {i: [at[c] for c in top(i) if not st["dead"][i, at[c]]] for i in decide}
    return _finish(com, raw, cal, codes, "KS_", "kr_stock", a, univ=univ, st=st, open_ok=open_ok, limit_open=limit_open, limit_up_open=limit_up_open, cut=cut,
                   gate=BO.index_gate(raw["k"]).reindex(cal, fill_value=False).to_numpy(bool), stock_rets=al.to_numpy(dtype=float), stock_div=np.zeros((len(idx), N)),
                   flags=flags, counts=holder["counts"], w_lists=w_lists)


def build(raw: dict, cut: float | None = None) -> Pack:
    """원자료 → 묶음. cut = 깎기(없으면 시장별 대표 값, 0이면 깎기 없는 판)."""
    return build_us(raw, cut) if raw["market"] == "us" else build_kr(raw, cut=cut)


# ---------------------------------------------------------------- 읽기

def _load_kr(conn, store):
    bad = []
    stock, b = KR.kr_stock_load(conn, store)
    files = sum("parquet" in x for x in b)
    bad += ([f"한국 주식 시세 {files}건(달 파일 없음)"] if files else []) + [x for x in b if "parquet" not in x]
    if not b:
        p = stock["panel"]
        for name, t in (("시가", p.open), ("고가", p.high), ("저가", p.low)):
            if t is None:
                bad.append(f"한국 주식 {name}(없음)")
                continue
            days = int((p.traded.to_numpy(bool).any(axis=1) & ~(t.to_numpy(dtype=float) > 0).any(axis=1)).sum())
            if days:                                               # 거래가 있던 날인데 어느 종목에도 값이 없음
                bad.append(f"한국 주식 {name}(빈 날 {days}일)")
    k = None
    try:
        k, _, why = KR._k_levels(store)
        if why:
            bad.append(why)
    except Exception as e:  # noqa: BLE001
        bad.append(f"코스피200 읽기 실패({type(e).__name__})")
    man = None
    if not bad:
        try:                                                       # 자료 버전용으로 한 번 더 읽는다 — 이 읽기의 실패도 모름
            man = store.get_json("kr/px/manifest.json")
            if not isinstance(man, dict) or not man:
                bad.append("한국 주식 받은 목록(없거나 모양 틀림)")
        except Exception as e:  # noqa: BLE001
            bad.append(f"한국 주식 받은 목록(읽기 실패 {type(e).__name__})")
    if bad:
        return None, bad
    return {"stock": stock, "k": k, "counts": {}, "dv": f"krpx:{_digest(man)}"}, []


def load_raw(conn, store, market: str, *, sample_n: int = SAMPLE_N):
    """→ (원자료 | None, 못 읽은 것 목록). 목록이 하나라도 있으면 원자료는 None."""
    if market not in FIRST_YEAR:
        raise ValueError(f"market은 us·kr 중 하나: {market!r}")
    com, own, bad = None, None, []
    try:
        com, b = load_common(conn, store, market)
        bad += b
    except Exception as e:  # noqa: BLE001 — 예상 못 한 모양·예외도 모름(종류만 적음)
        bad.append(f"공통 자료 읽기 실패({type(e).__name__})")
    try:
        own, b = _load_us(store, sample_n) if market == "us" else _load_kr(conn, store)
        bad += b
    except Exception as e:  # noqa: BLE001
        bad.append(f"종목 자료 읽기 실패({type(e).__name__})")
    return (None, bad) if bad else ({"market": market, "common": com, **own}, [])


def load(conn, store, market: str, *, sample_n: int = SAMPLE_N):
    """→ (Pack | None, 못 읽은 것 목록). 부르는 쪽은 목록이 비어 있지 않으면 '자료 대기'로 처리한다(잠그지 않음)."""
    raw, bad = load_raw(conn, store, market, sample_n=sample_n)
    if bad:
        return None, bad
    try:
        pack = build(raw)
    except Exception as e:  # noqa: BLE001 — 만들지 못하면 모름
        return None, [f"묶음 만들기 실패({type(e).__name__})"]
    if not pack.cols:
        return None, ["후보 종목 없음"]
    return pack, []
