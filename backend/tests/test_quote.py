"""인용 대조(backend/law/quote.py) 테스트. 실행: .venv/bin/pytest backend/tests/test_quote.py -q"""

import unicodedata

import pytest

from backend.law.corpus import load_articles
from backend.law.quote import find_quote, paragraphs, provisos, quote_matches


@pytest.fixture(scope="module")
def law():
    texts = {a.id: a.text for a in load_articles()}
    return texts.__getitem__


@pytest.fixture(scope="module")
def art9(law):
    return law("근로자퇴직급여 보장법 제9조")


@pytest.mark.parametrize(
    "quote",
    [
        "지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다",
        "지급사유가 발생한 날부터 14일이내에 퇴직금을 지급하여야한다",
        unicodedata.normalize("NFD", "지급사유가 발생한 날부터 14일 이내에"),
    ],
)
def test_same_letters_match(art9, quote):
    assert quote_matches(quote, art9)


@pytest.mark.parametrize(
    "quote",
    [
        "지급사유가 발생한 날부터 30일 이내에 퇴직금을 지급하여야 한다",
        "퇴직금",
        "퇴 직 금 을 지 급 하",
        "4일 이내에 퇴직금을 지급하여야 한다",
        "",
    ],
)
def test_changed_short_or_cut_quotes_do_not_match(art9, quote):
    assert not quote_matches(quote, art9)


@pytest.mark.parametrize(
    "text, quote",
    [
        ("2천만원 이하의 벌금에 처한다", "천만원 이하의 벌금에 처한다"),
        ("3,000만원 이하의 벌금에 처한다", ",000만원 이하의 벌금에 처한다"),
        ("보증금이 1억 5천만원 이하인 경우", "5천만원 이하인 경우"),
        ("과태료의 금액은 최대 500만원", "과태료의 금액은 최대 50"),
    ],
)
def test_numbers_are_never_cut(text, quote):
    assert not quote_matches(quote, text)


def test_middle_dots_are_the_same_letter():
    assert quote_matches("모성보호·일가정 양립 지원", "모성보호ㆍ일가정 양립 지원")


def test_find_skips_the_cut_place():
    text = "110일 이내에 신청한 사람과 10일 이내에 신청한 사람"
    assert find_quote(text, "10일 이내에 신청한 사람") == (text.index(" 10일") + 1, len(text))


def test_paragraphs(art9, law):
    assert [p[:1] for p in paragraphs(art9)] == ["①", "②", "③"]
    annex = law("근로기준법 시행령 별표 1")
    assert paragraphs(annex) == [annex]


def test_provisos(art9):
    first, second, third = paragraphs(art9)
    assert provisos(first) == ["다만, 특별한 사정이 있는 경우에는 당사자 간의 합의에 따라 지급기일을 연장할 수 있다."]
    assert len(provisos(second)) == 1
    assert provisos(third) == []


def test_proviso_brings_the_items_it_points_to():
    text = "① 할 수 있다. 다만, 다음 각 호의 어느 하나에 해당하면 그러하지 아니하다.\n1. 가\n2. 나"
    assert provisos(text) == ["다만, 다음 각 호의 어느 하나에 해당하면 그러하지 아니하다.\n1. 가\n2. 나"]


def test_old_provisos_begin_with_but(law):
    assert provisos(paragraphs(law("민법 제536조"))[0])[0].startswith("그러나 상대방의 채무가")
