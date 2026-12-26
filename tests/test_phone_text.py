"""전화번호 글 맞추기. 번호는 모두 지어낸 값이다."""
from quant.phone_text import phone_kind, phone_text


def test_mobile():
    assert phone_text("01000000000") == "010-0000-0000"  # pii-allow 지어낸 번호
    assert phone_kind("01000000000") == "휴대전화"  # pii-allow 지어낸 번호


def test_seoul():
    assert phone_text("0200000000") == "02-0000-0000"
    assert phone_kind("0200000000") == "서울"


def test_representative():
    assert phone_text("15880000") == "1588-0000"
    assert phone_kind("15880000") == "대표번호"


def test_region():
    assert phone_text("0310000000") == "031-000-0000"
    assert phone_kind("0310000000") == "지역"


def test_missing():
    for s in (None, "", "0100000000", "010000000000", "1588000"):  # pii-allow 지어낸 번호
        assert phone_text(s) is None
        assert phone_kind(s) is None
