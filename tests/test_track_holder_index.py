"""설계 #816 계산 예 1~12(한국 보유자 배율, 값표의 마지막 칸). 가짜 값만 쓴다(인터넷·DB 없음)."""
import numpy as np
import pytest

from quant.lab.track.bodata import kr_holder_index

nan = np.nan
EX = {}
def run_rows(rows, cut=0.5):
    # rows: list of dict(close, chg|None, ret|None, open, shares, vol(bool traded), row(bool))
    T=len(rows)
    g=lambda k,d=nan: np.array([[r.get(k,d)] for r in rows],dtype=float)
    close=g('close'); chg=g('chg'); ret=g('ret'); op=g('open'); sh=g('shares')
    row=np.array([[r.get('row',True)] for r in rows]); tr=np.array([[r.get('tr',True)] for r in rows])&row
    return kr_holder_index(close,ret,chg,op,sh,None,row,tr,cut)
def last_idx(r): return float(r['idx'][-1,0])
EX[1]=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=72,chg=12,ret=.2,shares=1)]
EX[2]=[dict(close=1000,ret=0,shares=1),dict(close=1000,tr=False,ret=0,shares=1),dict(close=8000,chg=0,shares=.1,ret=0)]
EX[3]=[dict(close=1000,ret=0,shares=1),dict(close=1000,tr=False,ret=0,shares=1),dict(close=5000,chg=0,shares=1,ret=0)]
EX[4]=[dict(close=1000,ret=0,shares=1),dict(close=1000,tr=False,ret=0,shares=1),dict(close=200,chg=0,shares=5,ret=0)]
EX[5]=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=20,chg=0,shares=10,ret=0)]
EX[6]=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=70,chg=0,shares=1.2,ret=0)]
EX[7]=[dict(close=10000,ret=0,shares=1),dict(close=9000+180,chg=180,ret=.02,shares=1)]
EX[8]=[dict(close=100,ret=0,shares=1),dict(close=70,tr=False,chg=-30,shares=1),dict(close=77,tr=False,chg=7,shares=1),dict(close=80,chg=3,shares=1)]
EX[9]=[dict(close=100,ret=0,shares=1),dict(row=False),dict(row=False),dict(row=False),dict(close=72,chg=12,ret=.2,shares=1)]
EX['10a']=[dict(close=10000,ret=0,shares=1),dict(close=9800,open=9500,shares=1)]
EX['10b']=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=72,open=60,shares=1)]
EX[11]=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=125,chg=25,ret=.25,shares=1)]
EX[12]=[dict(close=100,ret=0,shares=1),dict(close=100,tr=False,ret=0,shares=1),dict(close=150,chg=0,shares=1,ret=0)]


WANT = {1: 0.72, 2: 0.80, 3: 0.50, 4: 1.00, 5: 0.20, 6: 0.70, 7: 1.02, 8: 0.7273, 9: 0.72, "10a": 0.98, "10b": 0.72, 11: 1.25, 12: 0.50}


@pytest.mark.parametrize("name", list(WANT), ids=[f"예{k}" for k in WANT])
def test_holder_index_matches_design_table(name):
    assert last_idx(run_rows(EX[name])) == pytest.approx(WANT[name], abs=1e-4)
