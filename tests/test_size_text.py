"""바이트 수 글 바꾸기. 크기는 모두 지어낸 값이다."""
from quant.size_text import size_text, size_value


def test_mb():
    assert size_text(1_500_000) == "1.5 MB"


def test_small():
    assert size_text(999) == "999 B"


def test_read_back():
    assert size_value("1.5 MB") == 1_500_000


def test_missing():
    assert size_text(None) == "-"
    assert size_value(None) is None
    assert size_value("") is None


def test_edge_and_garbage():
    assert size_text(1_000_000) == "1 MB"
    assert size_text(999_999) == "1 MB"
    assert size_value("abc") is None
