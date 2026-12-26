"""퍼센트 글 바꾸기. 비율은 모두 지어낸 값이다."""
from quant.percent_text import percent_text, percent_value


def test_positive():
    assert percent_text(0.123) == "12.3%"


def test_negative():
    assert percent_text(-0.05) == "-5.0%"


def test_read_back():
    assert percent_value("12.3%") == 0.123


def test_missing():
    assert percent_text(None) == "-"
    assert percent_text("") == "-"
    assert percent_value(None) is None
    assert percent_value("") is None
