"""조문 자료(corpus/articles.json) 테스트. 실행: .venv/bin/pytest backend/tests/test_corpus.py -q"""

import json
import re

import pytest

from backend.law.corpus import CORPUS, load_articles
from tools.corpus import fetch_laws
from tools.corpus.fetch_laws import annex_text, body, norm


def by_id():
    return {x.id: x for x in load_articles()}


def test_not_truncated():
    a = by_id()
    assert a["근로기준법 제26조"].text.startswith("사용자는 근로자를 해고(경영상 이유에 의한 해고를 포함한다)하려면")
    assert "직장 내 괴롭힘" in a["근로기준법 제76조의2"].text and a["근로기준법 제76조의2"].text.startswith("사용자 또는 근로자는")


def test_added_laws():
    ids = by_id()
    for i in [
        "민법 제660조",
        "특정범죄 가중처벌 등에 관한 법률 제5조의13",
        "특정범죄 가중처벌 등에 관한 법률 제5조의3",
        "자동차관리법 제58조",
        "근로자퇴직급여 보장법 제9조",
    ]:
        assert i in ids


def test_articles_applied_by_reference():
    # 이미 있는 조문이 "준용한다"로 넘긴 조문 (민법 제654조, 제643조, 제549조·제583조)
    a = by_id()
    for i, title, category, words in [
        ("민법 제610조", "차주의 사용, 수익권", "임대차", "그 목적물의 성질에 의하여 정하여진 용법으로"),
        ("민법 제615조", "차주의 원상회복의무와 철거권", "임대차", "이를 원상에 회복하여야 한다"),
        ("민법 제616조", "공동차주의 연대의무", "임대차", "연대하여 그 의무를 부담한다"),
        ("민법 제617조", "손해배상, 비용상환청구의 기간", "임대차", "물건의 반환을 받은 날로부터 6월내에"),
        ("민법 제283조", "지상권자의 갱신청구권, 매수청구권", "임대차", "상당한 가액으로"),
        ("민법 제536조", "동시이행의 항변권", "공통", "자기의 채무이행을 거절할 수 있다"),
    ]:
        assert (a[i].title, a[i].category) == (title, category)
        assert words in a[i].text


def test_contract_for_work():
    # 도급 제664~674조: 인테리어·수리·공사 하자
    a = by_id()
    assert {a[f"민법 제{n}조"].category for n in range(664, 675)} == {"소비자"}
    assert "그 하자의 보수를 청구할 수 있다" in a["민법 제667조"].text
    assert "인도를 받은 날로부터 1년내에" in a["민법 제670조"].text
    assert "인도후 5년간" in a["민법 제671조"].text and "그 기간을 10년으로 한다" in a["민법 제671조"].text


def test_travel_contract():
    # 여행계약 제674조의2~의9: 출발 전 해제, 여행 하자
    a = by_id()
    assert {a[f"민법 제674조의{n}"].category for n in range(2, 10)} == {"소비자"}
    assert "여행을 시작하기 전에는 언제든지 계약을 해제할 수 있다" in a["민법 제674조의3"].text
    assert "여행 종료일부터 6개월 내에" in a["민법 제674조의8"].text
    assert "여행자에게 불리한 것은 효력이 없다" in a["민법 제674조의9"].text


def test_articles_for_guides():
    # 상황별 안내의 숫자와 기한을 받치는 조문
    a = by_id()
    for i, category, words in [
        ("민사집행법 제84조", "임대차", "배당요구를 할 수 있는 종기(終期)를 첫 매각기일 이전으로 정한다"),
        ("민사집행법 제88조", "임대차", "배당요구의 종기가 지난 뒤에 이를 철회하지 못한다"),
        ("민사집행법 제148조", "임대차", "배당요구의 종기까지 배당요구를 한 채권자"),
        ("민간임대주택에 관한 특별법 제44조", "임대차", "임대료의 5퍼센트의 범위에서"),
        ("민사집행법 제154조", "임대차", "배당기일부터 1주 이내에 집행법원에 대하여"),
        ("민간임대주택에 관한 특별법 제44조의2", "임대차", "초과 지급한 임대료 상당금액의 반환을 청구할 수 있다"),
        ("민간임대주택에 관한 특별법 제45조", "임대차", "재계약을 거절할 수 없다"),
        ("민간임대주택에 관한 특별법 시행령 제35조", "임대차", "월 임대료를 3개월 이상 연속하여 연체한 경우"),
        ("임금채권보장법 시행령 제7조", "노동", "퇴직한 날의 다음 날부터 1년 이내에 임금등의 체불을 이유로"),
        ("임금채권보장법 시행령 제9조", "노동", "최초로 발급된 날부터 6개월 이내"),
        ("체육시설의 설치ㆍ이용에 관한 법률 제22조", "소비자", "이용료 반환사유 및 반환금액에 관하여 일반이용자와 약정하지 아니한 때"),
        ("체육시설의 설치ㆍ이용에 관한 법률 시행령 제21조의3", "소비자", "3영업일 이내에 이용료를 반환해야 한다"),
        ("할부거래에 관한 법률 시행령 제6조", "소비자", "할부가격이 20만원 미만인 할부계약"),
        ("방문판매 등에 관한 법률 시행령 제13조", "소비자", "연 100분의 15를 말한다"),
        ("자동차손해배상 보장법 시행규칙 제6조", "교통", "지급청구를 받은 날부터 10일까지의 기간"),
    ]:
        assert a[i].category == category, i
        assert words in a[i].text, i
    # 등록 임대사업자가 재계약을 거절할 수 있는 사유에 집주인의 실거주는 없다
    assert "거주하려는" not in a["민간임대주택에 관한 특별법 시행령 제35조"].text


def test_addenda():
    a = by_id()
    car = a["자동차손해배상 보장법 시행령 부칙 제36572호"]
    assert (car.article, car.category) == ("부칙 제36572호", "교통")
    assert car.title == "부칙 <대통령령 제36572호, 2026. 8. 11.>"
    assert car.text.startswith("제1조(시행일) 이 영은 2026년 9월 10일부터 시행한다. 다만, ")
    assert "\n제2조(" in car.text and "제11조의 개정규정은 이 영 시행 이후 발생한 교통사고부터 적용한다." in car.text
    assert "\n제3조(" in car.text
    wage = a["근로기준법 부칙 제20520호"].text
    assert wage.startswith("제1조(시행일) 이 법은 공포 후 1년이 경과한 날부터 시행한다.")
    assert "\n  1. 제60조제6항의 개정규정: 공포한 날\n" in wage
    assert "제37조의 개정규정은 이 법 시행 이후" in wage and "제43조의8의 개정규정은 이 법 시행 이후" in wage
    assert "제3조(" not in wage  # 필요한 조만
    law = "전세사기피해자 지원 및 주거안정에 관한 특별법 부칙 "
    assert "이 법은 시행 후 4년이 경과하는 날까지 효력을 가진다." in a[law + "제19425호"].text
    assert "전세사기피해자등 신청을 한 사람에 대해서는" in a[law + "제19425호"].text
    assert "2025년 5월 31일 이전에 임대차계약을 최초로 체결한 임차인" in a[law + "제20956호"].text
    assert "최초로 경매개시결정이 있거나 공매공고를 하는 경우부터" in a[law + "제21634호"].text


def test_annexes_for_guides():
    a = by_id()
    gym = a["체육시설의 설치ㆍ이용에 관한 법률 시행령 별표 3의2"].text
    assert "\n1. 법 제22조제1항제4호 가목에 해당하는 경우\n가. 이용개시일 전\n반환금액 = 이용료 - 위약금(이용료의 1/10에 해당하는 금액을 말한다. 이하 이 표에서 같다)\n나. 이용개시일 이후\n" in gym
    assert "\n비고\n1. \"이용개시일\"이란" in gym
    drunk = a["도로교통법 시행규칙 별표 28"]
    assert drunk.title.endswith("(취소처분 개별기준 1~3의2번만)")
    assert "\n○혈중알코올농도 0.08퍼센트 이상의 상태에서 운전한 때\n" in drunk.text
    assert "운전면허증을 부정하게" not in drunk.text  # 4번부터는 없다


def test_annexes():
    a = by_id()
    small = a["근로기준법 시행령 별표 1"]
    assert (small.article, small.category) == ("별표 1", "노동")
    assert small.title == "상시 4명 이하의 근로자를 사용하는 사업 또는 사업장에 적용하는 법 규정(제7조 관련)"
    # 제26조(해고의 예고)는 적용되고, 제23조는 제2항만 적용된다. 원문에는 조문 번호만 있다.
    assert (
        "제2장 근로계약\n제15조, 제17조, 제18조, 제19조제1항, 제20조부터 제22조까지의 규정, 제23조제2항, 제26조, "
        "제35조부터 제42조까지의 규정\n제3장 임금\n" in small.text
    )
    notice = a["근로기준법 시행규칙 별표 1"].text
    assert notice.startswith("1. 납품업체로부터 금품이나 향응을 제공받고 불량품을 납품받아 생산에 차질을 가져온 경우\n2. ")
    assert notice.endswith("9. 그 밖에 사회통념상 고의로 사업에 막대한 지장을 가져오거나 재산상 손해를 끼쳤다고 인정되는 경우")
    quit_ = a["고용보험법 시행규칙 별표 2"].text
    assert quit_.startswith("1. 다음 각 목의 어느 하나에 해당하는 사유가 이직일 전 1년 이내에 2개월 이상 발생한 경우\n  가. ")
    assert "\n  나. 임금체불이 있는 경우\n" in quit_
    assert "\n3의2. 「근로기준법」 제76조의2에 따른 직장 내 괴롭힘을 당한 경우\n" in quit_


def test_annex_text_reads_a_table_cell_by_cell():
    raw = {"별표": "별표 1", "제목": "적용 규정", "전체줄수": 8, "실린줄수": 8, "본문": "\n".join([
        "■ 가법 [별표 1] <개정 2026. 12. 7.>", "", "  적용 규정", "",
        "┏━━┯━━━┓", "┃제2장 │제20조부 ┃", "┃      │터 제22조  ┃", "┗━━┷━━━┛"])}
    assert annex_text(raw) == "제2장\n제20조부터 제22조"
    with pytest.raises(ValueError):
        annex_text({**raw, "실린줄수": 7})


def test_annex_text_reads_merged_cells_and_notes():
    raw = {"별표": "별표 2", "제목": "반환 기준", "전체줄수": 1, "실린줄수": 1, "본문": "\n".join([
        "■ 가법 [별표 2]", "  반환 기준",
        "┌───┬──┬────┐", "│가목에 해당│전  │전부    │", "│하는 경우  ├──┼────┤", "│           │이후│1) 기간 │",
        "│           │    │2) 횟수 │", "└───┴──┴────┘", "  비고", "  1. 이용료란"])}
    assert annex_text(raw) == "가목에 해당하는 경우\n전\n전부\n이후\n1) 기간\n2) 횟수\n비고\n1. 이용료란"


def test_all_in_force():
    law_date = json.loads((CORPUS / "meta.json").read_text(encoding="utf-8"))["law_date"]
    assert all(x.enforce <= law_date for x in load_articles())


def test_no_text_waiting_for_a_later_date():
    # 법의 시행일은 지났어도 조문별로 2027~2028년에 시행되는 개정이 있다. 시제품 자료에 섞여 있던 것들.
    a = by_id()
    assert "전자상거래 등에서의 소비자보호에 관한 법률 제20조의5" not in a
    assert "전자상거래 등에서의 소비자보호에 관한 법률 시행령 제25조의4" not in a
    assert a["고용보험법 제45조"].title == "급여의 기초가 되는 임금일액"


def test_unique_and_nonempty():
    ids = [x.id for x in load_articles()]
    assert len(ids) == len(set(ids))
    assert all(len(x.text) >= 10 for x in load_articles())


def test_no_dangling_start():
    # 조사로 시작하는 본문 = 잘림. "이 법은", "이 영에서"처럼 관형사 "이"로 시작하는 온전한 본문은 뺀다.
    dangling = r"^(을|를|이(?!\s(법|영|규칙|편|장|절))|가|은|는|에|의|로|하려면|하여)\s"
    assert not [x.id for x in load_articles() if re.match(dangling, x.text)]


def test_categories():
    assert {x.category for x in load_articles()} == {"노동", "임대차", "소비자", "교통", "공통"}


def test_load_skips_deleted(tmp_path):
    row = dict(id="민법 제1조", law="민법", article="제1조", title="법원", text="민사에 관하여", enforce="2026-03-17", category="공통", url="")
    p = tmp_path / "a.json"
    p.write_text(json.dumps([{**row, "deleted": False}, {**row, "id": "민법 제2조", "deleted": True}]), encoding="utf-8")
    assert [x.id for x in load_articles(p)] == ["민법 제1조"]


def test_body_removes_only_the_title():
    raw = {"조문": "제26조", "제목": "해고의 예고", "본문": "제26조(해고의 예고) 사용자는 해고(경영상 해고를 포함한다)하려면", "항": []}
    assert body(raw) == "사용자는 해고(경영상 해고를 포함한다)하려면"
    nested = {"조문": "제3조", "제목": "대항력(對抗力) 등", "본문": "제3조(대항력(對抗力) 등)", "항": [
        {"내용": "① 임대차는", "호": [{"내용": "1. 가", "목": [{"내용": "가. 나"}]}]}]}
    assert body(nested) == "① 임대차는\n  1. 가\n    가. 나"
    with pytest.raises(ValueError):
        body({**raw, "제목": "다른 제목"})


def test_norm_drops_only_whitespace_and_amendment_marks():
    assert norm("① 가 나 <개정 2010.6.4, 2019.1.15>\n  1. 삭제 <2015.1.6> [본조신설 2019.1.15]") == "①가나1.삭제"
    assert norm("벌점[별표 1]은 [법인인 경우] <표>") == "벌점[별표1]은[법인인경우]<표>"


def test_verify_fixes_and_drops(monkeypatch):
    def row(n, text):
        return dict(id=f"가법 제{n}조", law="가법", article=f"제{n}조", title="나", text=text, enforce="2026-01-01", deleted=False)

    def call(tool, want, no, **_):
        if no == "3":
            return {"결과": "없음"}
        if no in "45":
            raw = {"조문": f"제{no}조", "제목": "", "본문": f"제{no}조 삭제 <2013.6.4>", "항": [], "시행일자": "20260101", "삭제": True}
            return {"법령명": "가법", "조문_원문": raw}
        raw = {"조문": f"제{no}조", "제목": "나", "본문": f"제{no}조(나) 오늘의 문구", "항": [], "시행일자": "20260101"}
        return {"법령명": "가법", "조문_원문": raw}

    monkeypatch.setattr(fetch_laws, "call", call)
    rows = [row(1, "오늘의  문구 <개정 2020.1.1>"), row(2, "내일의 문구"), row(3, "아직 시행 전"), row(4, "없어진 문구")]
    rows.append({**row(5, "삭제 <2013.6.4>"), "title": ""})  # 글자는 같고 삭제 표시만 빠진 것
    assert fetch_laws.verify(rows, None, [], fix=True) == 4
    assert [(r["text"], r["deleted"]) for r in rows] == [
        ("오늘의  문구 <개정 2020.1.1>", False),
        ("오늘의 문구", False),
        ("삭제 <2013.6.4>", True),
        ("삭제 <2013.6.4>", True),
    ]
    assert fetch_laws.verify(rows, None, [], fix=False) == 0
