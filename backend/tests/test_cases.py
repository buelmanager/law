"""판례·해석례 자료(corpus/cases.json) 테스트. 실행: .venv/bin/pytest backend/tests/test_cases.py -q"""

import json
import re
from pathlib import Path

import pytest

from backend.law.corpus import load_cases
from tools.corpus.clean_cases import ADDITIONS, EXCLUSIONS, LIMIT, cut, keep_added


def by_id():
    return {c.id: c for c in load_cases()}


def test_unrelated_cases_removed():
    cases = by_id()
    assert not [c.id for c in cases.values() if "전세버스" in c.title]
    assert "해석례 21-0803" not in cases  # 다단계 후원수당


def test_known_case_present():
    assert "기간말일의 종료로 만료합니다" in by_id()["해석례 24-0211"].gist


def test_cases_for_guides():
    cases = by_id()
    for i, words in [
        ("판례 93다30532", "당사자의 합의로 차임 등이 증액된 경우에는 적용되지 않는다"),
        ("판례 2021다266631", "임대인의 지위를 승계한 임차주택의 양수인도"),
        ("판례 2022다279795", "증명책임은 임대인에게 있다"),
        ("판례 2016다244224·244231", "목적물을 적법하게 점유하는 기간으로 한정되고"),
        ("판례 2016다244224·244231", "보증금반환채권에 대한 소멸시효는 진행하지 않는다고 보아야 한다"),
        ("판례 2017다226629", "준하는 효력이 있다고 볼 수 없다"),
        ("판례 2020다253515", "공공건설임대주택의 임대보증금과 임대료의 상한을 정한 규정은"),
        ("판례 2020다253515", "그 한도액을 초과하는 부분은 무효이다"),
        ("판례 99두8657", "사용자의 동의 없이는"),
        ("해석례 15-0344", "야간근로수당을 지급해야 합니다"),
    ]:
        assert words in cases[i].gist, i


def test_added_cases_survive_cleaning():
    old = [{"id": "판례 2"}, {"id": "판례 9"}]
    assert keep_added([{"id": "판례 1"}, {"id": "판례 3"}], old, {"판례 2"}) == [{"id": "판례 1"}, {"id": "판례 2"}, {"id": "판례 3"}]
    with pytest.raises(ValueError):
        keep_added([], old, {"판례 7"})
    assert {f"{x['id']}" for x in json.loads(ADDITIONS.read_text(encoding="utf-8"))} <= set(by_id())


def test_outdated_answers_removed():
    cases = by_id()
    assert "해석례 07-0039" not in cases  # 육아휴직 기간은 이제 출근한 것으로 본다(근로기준법 제60조 제6항 제3호)
    assert "해석례 18-0245" not in cases  # 1년 미만 연차는 이제 최초 1년이 끝나면 소멸한다(같은 조 제7항)
    assert "해석례 16-0261" not in cases  # 폐차 인수 증명으로 이제 의무보험을 해지할 수 있다(자동차손해배상 보장법 제25조 제2호)
    assert "판례 2025다214123" not in cases  # 구법의 지연이자 설명이 재직 중 임금에도 이자를 붙이는 현행 제37조 제1항 제2호와 반대로 읽힌다
    assert "판례 2024도11906" not in cases  # 사고 뒤 더 마시는 행위를 이제 금지하고 처벌한다(도로교통법 제44조 제5항, 제148조의2 제2항)


def test_misleading_cases_removed():
    cases = by_id()
    assert "판례 2025다202901" not in cases and "판례 2024다238217" not in cases  # 길이 제한에 결론이 잘렸다
    assert "해석례 17-0191" not in cases  # 개인회생도 중간정산이 안 된다고 거꾸로 읽힐 수 있다


def test_fields():
    cases = load_cases()
    assert len({c.id for c in cases}) == len(cases)
    for c in cases:
        assert c.kind in ("판례", "해석례") and c.id.startswith(c.kind + " ")
        assert re.fullmatch(r"(19|20)\d\d-\d\d-\d\d", c.date), c.id
        assert c.title and c.court
        assert re.fullmatch(r"https://www\.law\.go\.kr/(prec|expc)InfoP\.do\?(prec|expc)Seq=\d+", c.url), c.id


def test_gist():
    for c in load_cases():
        first, *rest = c.gist.split("\n")
        labels = ("[판시사항] ", "[판결요지] ") if c.kind == "판례" else ("[질의요지] ", "[회답] ")
        assert first.startswith(labels) and all(x.startswith(labels[1]) for x in rest), c.id
        assert "<br" not in c.gist and len(c.gist) <= LIMIT, c.id
        if c.kind == "해석례":
            assert "\n[회답] " in c.gist, c.id


def test_gist_brackets_are_closed():
    for c in load_cases():
        depth = 0
        for i, ch in enumerate(c.gist):
            depth += (ch == "(") - (ch == ")")
            if depth < 0:  # 여는 괄호가 없는 것은 해석례의 각주 번호("1)")뿐이다
                assert c.kind == "해석례" and c.gist[i - 1].isdigit(), c.id
                depth = 0
        assert depth == 0, c.id


def test_footnote_number_printed_once():
    assert not [c.id for c in load_cases() if re.search(r"(\d+\))\1", c.gist)]


def test_every_exclusion_has_a_reason():
    excluded = json.loads(Path(EXCLUSIONS).read_text(encoding="utf-8"))
    assert all(reason.strip() for reason in excluded.values())
    assert not set(excluded) & set(by_id())
    added = json.loads(ADDITIONS.read_text(encoding="utf-8"))
    assert len(excluded) + len(by_id()) - len(added) == 354  # 원본 문서 수


def test_cut_only_at_sentence_end():
    assert cut("짧은 글이다.", 100) == "짧은 글이다."
    text = "법률은 2008. 3. 21. 개정되었다. 그는 ‘책임을 진다.’라고 정한다. 다음 문장은 길어서 들어가지 않는다."
    assert cut(text, 45) == "법률은 2008. 3. 21. 개정되었다. 그는 ‘책임을 진다.’라고 정한다."
    assert cut(text, 30) == "법률은 2008. 3. 21. 개정되었다."
    assert cut("[1] 합의의 효력(무효) [2] 판단하는 기준과 그 밖의 사항", 25) == "[1] 합의의 효력(무효)"
    assert cut("그 이익(세후 이익을 말한다. 이하 같다)을 나눈다. 다음 문장이다.", 32) == "그 이익(세후 이익을 말한다. 이하 같다)을 나눈다."
    assert cut("첫 문장이다. 그 이익(세후 이익을 말한다. 이하 같다)을 나눈다.", 28) == "첫 문장이다."
