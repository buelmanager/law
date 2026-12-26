"""문장의 수를 조문의 수와 대조하기(backend/law/amounts.py) 테스트."""

import pytest

from backend.law.amounts import amounts, numbers_in, unreadable
from backend.law.corpus import load_articles

ART9 = "근로자퇴직급여 보장법 제9조"


@pytest.fixture(scope="module")
def art9():
    return next(a.text for a in load_articles() if a.id == ART9)


@pytest.mark.parametrize(
    "a, b",
    [
        ("250만 원", "2,500,000원"),
        ("1억 5천만원", "150,000,000원"),
        ("이천만원", "2천만원"),
        ("오만 원", "50,000원"),
        ("만 원", "10,000원"),
        ("석 달", "3개월"),
        ("6월내", "6개월"),
        ("열두 달", "12개월"),
        ("열흘", "10일"),
        ("스무 날", "20일"),
        ("삼십일 이내", "30일"),
        ("칠일 안에", "7일"),
        ("오 일 안에", "5일"),
        ("삼 주 안에", "3주"),
        ("일주일", "1주"),
        ("스물네 시간", "24시간"),
        ("아흔아홉 명", "99인"),
        ("두 번", "2회"),
        ("네 가지", "네 가지"),
        ("이 일 안에", "2일"),
        ("이십 퍼센트", "20%"),
    ],
)
def test_same_amounts(a, b):
    assert amounts(a) == amounts(b) != set()
    assert not unreadable(a)


@pytest.mark.parametrize("a, b", [("50%", "100분의 50"), ("1.5배", "100분의 50"), ("한 달", "30일"), ("2주", "14일"), ("1년", "12개월")])
def test_same_meaning_is_not_the_same_number(a, b):
    assert not amounts(a) & amounts(b)


@pytest.mark.parametrize(
    "text",
    ["서너 달 안에", "두세 달 안에", "한두 달 뒤에", "몇 달 안에", "이삼일 안에", "이튿날까지", "갑절을", "다섯 곱을", "절반을", "반년 안에",
     "thirty일 안에", "⑭일 안에", "三十日 안에", "Ⅲ년 안에", "영점오 배를", "일고여덟 명"],
)  # fmt: skip
def test_unreadable_numbers(text):
    assert unreadable(text)


@pytest.mark.parametrize("text", ["만일 다만 한참 걸리면", "만 나이", "세입자가 네이버에서", "한 사람이", "이 주택을", "세 들어 산다면", "이 회사가", "이 월급을", "이 조항은", "이 일을 알게 된", "사회 통념", "사원이"])
def test_not_numbers(text):
    assert amounts(text) == set() and not unreadable(text)


def test_numbers_in(art9):
    assert numbers_in("14일이 지났다면 근로자퇴직급여 보장법 제9조 제1항에 따라", ART9, art9)
    for wrong in ("30일 안에", "14년 안에", "한 달 안에", "20%를 더", "제10조", "14일 안에 3번", "서너 달 안에", "갑절을"):
        assert not numbers_in(wrong, ART9, art9), wrong
