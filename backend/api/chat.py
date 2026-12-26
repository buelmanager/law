"""옛 화면(web/)이 부르는 주소. 새 답을 글 하나로 이어 붙여 옛 모양으로 돌려준다. 옛 화면을 내리면 지운다."""

import re
import uuid

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from backend.api.ask import respond
from backend.law.answer import MAX_QUESTION, AskResult

router = APIRouter()

AREA_TAG = re.compile(r"^\s*\[[^\]]{1,20}관련 질문\]\s*")  # 옛 화면이 질문 앞에 붙인다
CUT = f"질문이 길어 앞 {MAX_QUESTION}자까지만 읽었습니다."
OFFICES = "직장 문제는 고용노동부 1350, 법률 문제는 대한법률구조공단 132, 소비자 문제는 소비자상담센터 1372에 물어볼 수 있습니다."
FAILED = {
    "clarify": "어떤 일인지 조금 더 자세히 적어 주세요.",
    "off_topic": "법률과 관계없는 질문으로 보입니다. 여기서는 직장, 임대차, 소비자, 교통사고에 관한 법률 정보를 알려 드립니다.",
    "out_of_area": "여기서 다루지 않는 분야로 보입니다. 여기서는 직장, 임대차, 소비자, 교통사고에 관한 법률 정보를 알려 드립니다.",
    "not_found": "질문에 맞는 답을 찾지 못했습니다.",
    "limited": "지금은 답을 만들 수 없습니다. 잠시 뒤에 다시 물어봐 주세요.",
}
SEE_ARTICLES = "아래 조문이 관련 있을 수 있습니다."

# 옛 화면의 LAW_URLS에 있는 이름. 이 이름이 들어 있으면 법제처 주소로 바뀐다.
LINKED = (
    "근로기준법",
    "근로자퇴직급여보장법",
    "남녀고용평등과 일·가정 양립 지원에 관한 법률",
    "최저임금법",
    "산업재해보상보험법",
    "주택임대차보호법",
    "상가건물임대차보호법",
    "소비자기본법",
    "전자상거래법",
    "자동차손해배상보장법",
    "도로교통법",
)
RENAMED = {
    "근로자퇴직급여 보장법": "근로자퇴직급여보장법",
    "일ㆍ가정": "일·가정",
    "상가건물 임대차보호법": "상가건물임대차보호법",
    "전자상거래 등에서의 소비자보호에 관한 법률": "전자상거래법",
    "자동차손해배상 보장법": "자동차손해배상보장법",
}


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = None


class ChatResponse(BaseModel):
    conversation_id: str
    answer: str
    sources: list[str]
    disclaimer: str


def old_name(id: str) -> str:
    """옛 화면이 법제처 주소로 바꿀 수 있는 이름. 모르는 법령은 이름 전체를 주소로 쓰므로 조문 번호를 뺀다."""
    if id.startswith("판례 "):
        return re.split(r"[·,]", id)[0]
    if id.startswith("해석례 "):
        return "법령" + id
    for name, old in RENAMED.items():
        id = id.replace(name, old)
    return id if any(law in id for law in LINKED) else re.sub(r" (?:제\d+조|별표 \d|부칙 제).*$", "", id)


def to_text(result: AskResult) -> str:
    """옛 화면은 이 글을 innerHTML로 넣는다."""
    if result.kind != "answer":
        parts = [FAILED[result.kind] + (f" 예: {', '.join(result.options)}" if result.options else "")]
        parts += [SEE_ARTICLES + "\n" + "\n".join(s.id for s in result.sources)] if result.sources else []
        parts.append(OFFICES)
    else:
        notes = [s.text for s in result.notes]
        for s in result.sources:
            if s.proviso:
                notes.append(f"{s.id}의 예외: {' '.join(s.proviso.split())}")
            if s.scope:
                notes.append(s.scope)
            if s.delegated:
                notes.append(f"{s.id}의 자세한 내용은 대통령령 같은 다른 규정에서 정합니다.")
        parts = [" ".join(s.text for s in result.conclusion)]
        if result.steps:
            parts.append("지금 할 일\n" + "\n".join(f"{n}. {s.text}" for n, s in enumerate(result.steps, 1)))
        if notes:
            parts.append("함께 알아 둘 점\n" + "\n".join(f"- {note}" for note in notes))
        parts.append("근거: " + ", ".join(s.id for s in result.sources))
    return re.sub("[<>]", "", "\n\n".join(parts))


@router.post("/chat")
async def chat(req: ChatRequest, request: Request) -> ChatResponse:
    question = AREA_TAG.sub("", req.message)
    result = await respond(request, question, [], False)
    text = to_text(result)
    return ChatResponse(
        conversation_id=req.conversation_id or str(uuid.uuid4()),
        answer=f"{CUT}\n\n{text}" if len(question) > MAX_QUESTION else text,
        sources=list(dict.fromkeys(old_name(s.id) for s in result.sources)),
        disclaimer=result.disclaimer,
    )
