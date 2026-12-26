"""AI에게 묻기 전에 확실한 것만 거르기.

진짜 질문을 막는 실수가 더 나쁘다. 질문 **전체**가 아래 꼴일 때만 거르고, 다른 말이 조금이라도 있으면 AI의 판정에 맡긴다.
"""

import re
from typing import Literal

from backend.law.search import Hit

Kind = Literal["answer", "clarify", "off_topic", "out_of_area", "not_found", "limited"]

_TELL = r"(?:좀)?알려(?:줘|줘요|주세요)"
_HOW = rf"[은는이가을를]?(?:어떻게[가-힣]{{1,4}}|{_TELL})"

# 공백과 문장부호를 뺀 질문 전체와 견준다
WHOLE_QUESTION: list[tuple[Kind, re.Pattern]] = [
    # 무슨 돈인지 말하지 않았다
    (
        "clarify",
        re.compile(
            r"(?:제가|저|아직도?|계속)*돈[을도이]?(?:아직도?|계속)*"
            r"(?:못받(?:았어요?|았습니다|았네요|았는데요|았음|아요|고있어요|고있습니다)|안(?:줘요?|줍니다|주네요|준대요|줬어요|들어와요|들어왔어요))"
        ),
    ),
    (
        "off_topic",
        re.compile(
            rf"(?:오늘|내일)?(?:아침|점심|저녁|야식)?(?:은|에|으로)?[뭐뭘]먹(?:지|지요|을까요?)"
            rf"|(?:오늘|내일)?날씨[가는]?(?:어때요?|{_TELL})|로또번호{_TELL}"
        ),
    ),
    (
        "out_of_area",
        re.compile(rf"이혼(?:하면|할때|소송|절차|재산|재산분할|양육권|양육비)*{_HOW}|상속(?:재산|포기|분할|순위|절차)+{_HOW}"),
    ),
]


def precheck(question: str, hits: list[Hit]) -> Kind | None:
    """막거나 되물을 종류. None이면 AI에게 묻는다. hits의 점수는 정답과 아닌 것이 겹쳐서 쓰지 않는다."""
    whole = re.sub(r"[^가-힣A-Za-z0-9]", "", question)
    return next((kind for kind, pattern in WHOLE_QUESTION if pattern.fullmatch(whole)), None)
