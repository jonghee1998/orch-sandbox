"""원화 금액 글 바꾸기. 금액은 모두 지어낸 값이다."""
from quant.won_text import won_text, won_value


def test_man_only():
    assert won_text(1_250_000) == "125만 원"


def test_eok_man_won():
    assert won_text(312_345_678) == "3억 1,234만 5,678원"


def test_read_back():
    assert won_value("3억 1,234만 5,678원") == 312_345_678


def test_missing():
    assert won_text(None) == "-"
    assert won_value(None) is None
    assert won_value("") is None
