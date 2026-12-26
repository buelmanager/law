"""조문에 붙는 적용 범위의 말(backend/law/scope.py) 테스트."""

import re

import pytest

from backend.law.answer import body
from backend.law.corpus import load_articles
from backend.law.quote import paragraphs
from backend.law.scope import APPLIED, scope_note

ARTICLES = {a.id: a for a in load_articles()}
ANNEX = ARTICLES["근로기준법 시행령 별표 1"].text


def scope(number, *marks):
    """그 조의 항들(없으면 모든 항)을 인용했을 때."""
    parts = paragraphs(body(ARTICLES[f"근로기준법 {number}"].text))
    return scope_note(f"근로기준법 {number}", [p for p in parts if not marks or p.strip()[0] in marks])


def test_wording():
    assert scope("제46조", "①") == "상시 근로자 4명 이하인 사업장에는 이 규정(근로기준법 제46조)이 적용되지 않습니다."
    assert scope("제55조", "①", "②") == "상시 근로자 4명 이하인 사업장에는 이 규정(근로기준법 제55조제2항)이 적용되지 않습니다."


NOT_APPLIED = "적용되지 않습니다"


def test_every_article_against_the_annex():
    """별표 1을 사람이 읽어 옮긴 것. 별표가 바뀌면 여기서 드러난다."""
    whole = [*range(1, 14), 15, 17, 18, 20, 21, 22, 26, *range(35, 46), 47, 48, 49, 54, 63, 64, 66, 67, 68, 69, 71, 72, 74, 76]
    whole += [*range(78, 93), 101, 104, 106]
    applied = {f"제{n}조" for n in whole} | {f"제43조의{n}" for n in range(2, 9)} | {"제44조의2", "제44조의3"}
    partly = {"제19조": "①", "제23조": "②", "제55조": "①", "제65조": "①③", "제70조": "②③"}
    penalties = {f"제{n}조" for n in range(107, 117)}
    for a in ARTICLES.values():
        if a.law != "근로기준법" or not a.article.startswith("제"):
            continue
        for p in paragraphs(body(a.text)):
            said = scope_note(a.id, [p])
            if a.article in penalties:
                continue  # 아래에서 따로 본다
            elif a.article in applied or a.article == "제34조" or p.strip()[0] in partly.get(a.article, ""):
                assert said == "", (a.id, p[:20])
            else:
                assert NOT_APPLIED in said, (a.id, p[:20])


def test_an_article_that_hands_over_to_another_law():
    """퇴직급여는 모든 사업장에 적용된다(근로자퇴직급여 보장법 제3조). 여기에 "적용되지 않습니다"가 붙으면 퇴직금이 없다고 읽힌다."""
    assert "모든 사업" in ARTICLES["근로자퇴직급여 보장법 제3조"].text
    assert scope("제34조") == ""


def lost(number, *marks):
    """벌칙 가운데 4명 이하 사업장에서 빠지는 조항."""
    said = scope(number, *marks)
    assert said.startswith(f"상시 근로자 4명 이하인 사업장에는 이 벌칙(근로기준법 {number}) 가운데 ") and said.endswith("를 어긴 부분이 적용되지 않습니다.")
    return re.findall(r"(제\d+조(?:의\d+)?(?:(?:·?제\d+항)+)?)\(", said)


def test_penalties_name_the_rules_that_do_not_apply():
    """벌칙 글의 조항을 별표 1과 견주어 사람이 가른 것."""
    assert scope("제107조", "①") == (
        "상시 근로자 4명 이하인 사업장에는 이 벌칙(근로기준법 제107조) 가운데 제46조(휴업수당), "
        "제51조의3(근로한 기간이 단위기간보다 짧은 경우의 임금 정산), 제52조(선택적 근로시간제), "
        "제56조(연장ㆍ야간 및 휴일 근로)를 어긴 부분이 적용되지 않습니다."
    )
    assert lost("제109조", "①") == ["제65조제2항", "제76조의3"]
    assert lost("제110조") == ["제50조", "제51조의2", "제52조", "제53조", "제55조제2항", "제59조", "제60조", "제70조제1항", "제75조"]
    assert lost("제114조") == ["제16조", "제53조", "제73조", "제77조", "제94조", "제95조", "제96조", "제100조"]
    assert lost("제116조", "①") == ["제76조의2"]  # 「민법」 제767조는 이 법이 아니고, 제44조의4는 적용된다
    assert lost("제116조", "②") == ["제14조", "제51조의2", "제76조의3", "제93조", "제98조", "제99조"]


def test_a_penalty_that_applies_wholly_or_not_at_all():
    assert scope("제113조") == ""  # 제45조(비상시 지급)를 어긴 때뿐이다
    assert scope("제111조") == "상시 근로자 4명 이하인 사업장에는 이 규정(근로기준법 제111조)이 적용되지 않습니다."  # 구제명령


def test_penalties_that_cannot_be_split_by_their_words():
    for number, mark in (("제108조", ""), ("제112조", "①"), ("제115조", ""), ("제116조", "③")):
        assert scope(number, *mark) == (
            f"상시 근로자 4명 이하인 사업장에서는 그 사업장에 적용되는 규정을 어긴 때에만 이 벌칙(근로기준법 {number})이 적용됩니다."
        )


FIXED_TERM = "기간제 및 단시간근로자 보호 등에 관한 법률"
SHOP = "상가건물 임대차보호법"
SHOPS = {"제5조", "제6조", "제9조", "제11조", "제12조", "제14조", "시행령 제4조", "시행령 제5조", "시행령 제7조"}


def test_the_fixed_term_act_counts_workers_too():
    own = body(ARTICLES[f"{FIXED_TERM} 제3조"].text)
    assert "상시 5인 이상의 근로자를 사용하는 모든 사업" in own and "일부 규정을 적용할 수 있다" in own
    said = f"{FIXED_TERM}은 상시 근로자 5명 이상인 사업장에 적용되고, 4명 이하인 사업장에는 일부 규정만 적용됩니다."
    for a in ARTICLES.values():
        if a.law == FIXED_TERM and a.article.startswith("제"):
            assert scope_note(a.id, paragraphs(body(a.text))) == ("" if a.article == "제3조" else said)


def test_shop_leases_above_the_deposit_limit():
    """제2조제3항이 보증금이 큰 상가에도 적용한다고 적은 조항에는 붙지 않는다."""
    limit = ARTICLES[f"{SHOP} 시행령 제2조"].text
    assert "보증금액" in limit and "1분의 100" in limit
    said = {}
    for a in ARTICLES.values():
        if a.law in (SHOP, f"{SHOP} 시행령"):
            for p in paragraphs(body(a.text)):
                if text := scope_note(a.id, [p]):
                    said.setdefault(a.id.removeprefix(SHOP + " "), []).append(text)
    assert set(said) == SHOPS
    assert said["제11조"][0] == (
        "보증금(월세가 있으면 월세의 100배를 더한 금액)이 시행령 제2조에서 정한 금액을 넘는 상가에는 "
        f"이 규정({SHOP} 제11조)이 적용되지 않습니다."
    )
    for article in ("제3조", "제10조", "제10조의2", "제10조의4", "제10조의8"):  # 대항력, 갱신 요구, 권리금, 3기 연체
        assert article not in said


def test_the_decree_follows_its_act():
    """항이 가리키는 본법이 모두 적용되지 않을 때만. 원문을 읽고 고른 목록이다."""
    said = {}
    for a in ARTICLES.values():
        if a.law in ("근로기준법 시행령", "근로기준법 시행규칙"):
            for p in paragraphs(body(a.text)):
                if text := scope_note(a.id, [p]):
                    assert NOT_APPLIED in text
                    said.setdefault(a.id.removeprefix("근로기준법 시행령 "), []).append(p.strip()[0] if p.strip()[0] in "①②③④" else "")
    assert said == {
        "제10조": ["①"], "제11조": [""], "제12조": ["①", "③"], "제13조": [""], "제26조": [""], "제28조": ["①", "②"], "제28조의2": ["①", "②"],
        "제29조": ["①", "②"], "제30조": ["②"], "제31조": [""], "제33조": [""], "제54조": [""], "제55조": [""], "제57조": [""],
    }  # fmt: skip
    # 제7조의2는 사람 수를 세는 규정, 제40조는 일부 항만 적용되는 제65조를 통째로 가리킨다
    holiday = paragraphs(body(ARTICLES["근로기준법 시행령 제30조"].text))
    assert scope_note("근로기준법 시행령 제30조", holiday) == (
        "상시 근로자 4명 이하인 사업장에는 이 규정(근로기준법 시행령 제30조제2항)이 적용되지 않습니다."
    )


def test_nothing_in_the_annex_is_left_unread():
    assert not re.search(r"제\d+[조항]", APPLIED.sub("", ANNEX))
    for words in ("제1조부터 제13조까지", "제23조제2항", "제55조제1항", "제65조제1항·제3항", "제70조제2항·제3항"):
        assert words in [m[0] for m in APPLIED.finditer(ANNEX)]


@pytest.mark.parametrize("id", ["근로자퇴직급여 보장법 제9조", "근로기준법 시행령 별표 1", "근로기준법 부칙 제20520호", "민법 제46조", "판례 2017다226629"])
def test_other_laws_are_left_alone(id):
    assert scope_note(id, ["① 가"]) == ""
