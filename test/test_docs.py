# 퀀트 tests/test_checks.py 흉내: 문서 글자만 확인하는 파이썬 테스트(무거운 패키지 안 씀). 2026-12-18 시험장 측정용.
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_ui_notes_has_banner_line():
    text = (ROOT / "docs/ui-notes.md").read_text(encoding="utf-8")
    assert "배너 문구" in text


def test_ui_notes_no_glued_list_line():
    for line in (ROOT / "docs/ui-notes.md").read_text(encoding="utf-8").splitlines():
        assert line.count("- ") <= 1, line
