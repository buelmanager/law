"""거르기(backend/law/gate.py) 테스트. 실행: .venv/bin/pytest backend/tests/test_gate.py -q"""

import json
from pathlib import Path

import pytest

from backend.law.gate import precheck

REAL = json.loads((Path(__file__).parent / "fixtures" / "real_questions.json").read_text(encoding="utf-8"))
# 검토에서 막혔던 진짜 질문
ONCE_BLOCKED = """소비자원에 신고하려면 어떻게 해요
소비자 보호 받을 수 있나요
소비자상담센터가 뭘 해주나요
비자카드로 긁었는데 두 번 나갔어요
비자 때문에 밀린 돈도 못 받고 나왔어요
비자가 만료됐는데 못 받은 돈 받을 수 있나요
강아지 입양했는데 이틀 만에 죽었어요
고양이 분양받아 입양했는데 병이 있었어요
상속받은 건물에 사는 사람이 안 나가요
할아버지가 상속해 준 원룸 세 든 사람이 돈을 안 내요
병역 때문에 그만둔다니까 위약금 내래요
특허 받은 매트라고 속아서 300만원 냈어요
개명했는데 통장 이름이 달라 돈이 안 들어와요
종합소득세 떼고 준다는데 맞나요
상표 등록 안 된 짝퉁을 받았어요
예식장 파혼해서 위약금 물래요
파혼해서 웨딩홀 예약금 날렸어요
게임 추천 아이템 확률이 속임수였어요
인스타 맛집 추천 광고 보고 갔는데 속았어요
노래 추천 앱이 자동으로 돈을 빼 가요
돈을 못 받았는데 사장이 잠적했어요
돈 안 주는 사장님 신고 어디에 해요
돈을 못 받은 지 세 달 됐어요 알바비예요
돈을 안 줘요 석 달째 식당에서 일했어요
돈을 못 받았어요 보증금이요""".split("\n")


def test_there_are_twenty_real_questions():
    assert len(set(REAL)) == 20


@pytest.mark.parametrize("question", REAL + ONCE_BLOCKED)
def test_real_questions_are_never_blocked(question):
    assert precheck(question, []) is None


@pytest.mark.parametrize("question", ["오늘 저녁 뭐 먹지?", "점심 뭐 먹을까요", "내일 날씨 어때?", "로또 번호 알려줘"])
def test_off_topic(question):
    assert precheck(question, []) == "off_topic"


@pytest.mark.parametrize("question", ["이혼하면 재산은 어떻게 나눠요?", "이혼 소송 절차 알려줘", "상속 포기는 어떻게 하나요?"])
def test_out_of_area(question):
    assert precheck(question, []) == "out_of_area"


@pytest.mark.parametrize("question", ["돈을 못 받았어요", "돈을 안 줘요.", "아직 돈 못 받았는데요 ㅠㅠ", "돈을 못 받고 있어요!"])
def test_clarify(question):
    assert precheck(question, []) == "clarify"


@pytest.mark.parametrize(
    "question",
    ["이혼한 집주인이 보증금을 어떻게 해요", "이혼하면 전세 보증금은 어떻게 나눠요?", "점심 뭐 먹지 하다가 식당에서 다쳤어요", "특허 출원은 어떻게 해요?", "노래 추천 좀"],
)
def test_anything_more_goes_to_the_llm(question):
    assert precheck(question, []) is None
