"""경과 시간 글 바꾸기. 시간은 모두 지어낸 값이다."""
from quant.span_text import span_text, span_value


def test_hour_minute():
    assert span_text(3900) == "1시간 5분"


def test_day_hour_minute_second():
    assert span_text(90061) == "1일 1시간 1분 1초"


def test_read_back():
    assert span_value("1시간 5분") == 3900


def test_missing():
    assert span_text(None) == "-"
    assert span_text("") == "-"
    assert span_value(None) is None
    assert span_value("") is None
