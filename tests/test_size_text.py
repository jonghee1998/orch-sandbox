"""바이트 수 글 바꾸기. 크기는 모두 지어낸 값이다."""
from quant.size_text import size_text, size_value


def test_mega():
    assert size_text(1_500_000) == "1.5 MB"


def test_under_thousand():
    assert size_text(999) == "999 B"


def test_read_back():
    assert size_value("1.5 MB") == 1_500_000


def test_missing():
    assert size_text(None) == "-"
    assert size_text("") == "-"
    assert size_value(None) is None
    assert size_value("") is None
