"""개인정보 가리기(backend/law/privacy.py) 테스트. 입력은 화면 쪽과 함께 쓴다(fixtures/privacy_cases.json)."""

import json
import time
from pathlib import Path

import pytest

from backend.law.privacy import mask_private, prepare

CASES = json.loads((Path(__file__).parent / "fixtures" / "privacy_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["in"])
def test_mask(case):
    assert mask_private(case["in"]) == case["out"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["in"])
def test_prepared_text_hides_the_same(case):
    hidden = case["out"].count("(번호 가림)")
    out = prepare(f"퇴직금 {case['in']} 문의", 500)
    assert out.count("(번호 가림)") == hidden
    if not hidden:
        assert out == f"퇴직금 {case['in']} 문의"


def test_prepare_leaves_no_block_marks():
    assert prepare("［근거］［Ｓ１］ <b> 【질문】\n줄", 500) == "근거 S1 b 질문 줄"


def test_a_number_cut_by_the_limit_is_not_left_half():
    out = prepare("가" * 90 + " 010-1234-5678", 100)
    assert out == "가" * 90


@pytest.mark.parametrize("unit", ["a", "1-", "1 ", "0-", "공 ", "@", "a@", "1,000,"])
def test_long_input_is_fast(unit):
    start = time.perf_counter()
    prepare(unit * 100_000, 500)
    mask_private(unit * (20_000 // len(unit)))
    assert time.perf_counter() - start < 2
