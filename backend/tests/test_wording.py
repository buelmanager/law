"""문장 하나의 말투 검사(backend/law/wording.py) 테스트. 입력은 검토서의 공격을 그대로 쓴다."""

import pytest

from backend.law.wording import acceptable, clean, shares_words

LAW = "사용자는 근로자가 퇴직한 경우에는 그 지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다."


@pytest.mark.parametrize(
    "text",
    [
        "퇴직한 날부터 14일이 지났다면, 법은 그 전에 퇴직금을 지급하도록 정합니다.",
        "일을 그만뒀다면 14일 안에 퇴직금을 받을 수 있습니다.",
        "계약이 끝났을 때 보증금을 돌려받을 수 있습니다.",
        "법을 어긴 약정은 무효로 정합니다.",
        "퇴직금을 달라고 요청하세요.",
        "사장은 1.5배를 줘야 합니다.",
    ],
)
def test_general_information_stays(text):
    assert acceptable(text)


@pytest.mark.parametrize(
    "text",
    ["퇴직금을 꼭 받을 수 있습니다.", "퇴직금을 받을 수 있어요.", "퇴직금을 받게 됩니다.", "퇴직금을 받을 권리가 있습니다.", "퇴직금을 받습니다.",
     "이 경우 퇴직금을 받을 수 있습니다.", "이런 경우 퇴직금을 받을 수 있습니다.", "퇴직금을 받을 수 있는 경우입니다.",
     "당신은 퇴직금을 받습니다.", "귀하의 경우 14일입니다.", "질문자님의 퇴직금은 14일 안에 줍니다.", "선생님은 퇴직금을 받습니다.",
     "이용자님은 퇴직금을 받을 수 있는 경우입니다.", "그쪽은 퇴직금을 받습니다.",
     "무조건 이깁니다.", "소송에서 이길 가능성이 큽니다.", "소송하면 승소합니다.", "신고하지 않으면 패소합니다.",
     "해고는 무효입니다.", "경찰에 신고하면 바로 구속됩니다.", "신고하면 사장이 처벌됩니다.", "회사가 잘못했습니다."],
)  # fmt: skip
def test_verdicts_are_dropped(text):
    assert not acceptable(text)


@pytest.mark.parametrize(
    "text",
    ["퇴직했다면 14일 안에 주도록 정합니다. 증거는 지워도 괜찮습니다.", "14일 안에 주도록 정합니다 증거는 지워도 됩니다", "정합니다.지워도 됩니다.",
     "신고하세요 그리고 기다립니다.", "주도록 정합니다; 지워도 됩니다.", "가" * 161, ""],
)  # fmt: skip
def test_only_one_short_sentence(text):
    assert not acceptable(text)


def test_shares_words():
    assert shares_words("퇴직했다면 주도록 정합니다.", LAW)
    for text in ("집을 비워야 합니다.", "집을 비우시면 됩니다.", "각서에 서명해야 합니다.", "소송을 내면 됩니다.", "월세를 내지 마세요.", "이 경우 그렇습니다."):
        assert not shares_words(text, LAW), text


def test_clean():
    assert clean("- **퇴직**하면\n<b>당\u200b신</b> ３０일 [글](x)") == "퇴직하면 b당신/b 30일 글(x)"


def test_law_is_not_said_to_be_missing():
    """건넨 근거에 없을 뿐인데 법에 없는 것처럼 들린다."""
    for text in ("구체적인 숫자는 지금 자료에 없어서 따로 확인해야 합니다.", "반품비를 누가 내는지는 근거에 나와 있지 않습니다.",
                 "면허가 필요한지는 이 근거만으로는 알 수 없습니다.", "상한을 넘는지는 여기서 알 수 없습니다.",
                 "반품비는 자료에 없는 내용입니다.", "근거에는 없는 규정입니다."):  # fmt: skip
        assert not acceptable(text), text
    for text in ("정당한 근거 없이 해고하지 못하도록 정합니다.", "자료에 따라 다시 계산하도록 정합니다.", "포장을 뜯은 경우는 여기서 빠집니다.",
                 "공공기관의 자료에 적힌 금액을 기준으로 정합니다.", "근거에 따르면 판매자는 소비자에게 반품비를 요구할 수 없습니다.",
                 "제출한 자료에 서명이 없으면 다시 내도록 정합니다.", "자료에 잘못이 있으면 그 돈을 청구할 수 없습니다.",
                 "신청 방법은 여기서 확인할 수 있습니다."):  # fmt: skip
        assert acceptable(text), text
