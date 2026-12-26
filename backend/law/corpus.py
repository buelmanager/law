"""조문과 판례·해석례 자료(corpus/) 읽기."""

import json
from dataclasses import dataclass
from pathlib import Path

CORPUS = Path(__file__).resolve().parents[2] / "corpus"


@dataclass(frozen=True)
class Article:
    id: str
    law: str
    article: str
    title: str
    text: str
    enforce: str
    category: str
    url: str


@dataclass(frozen=True)
class Case:
    id: str
    kind: str  # "판례" | "해석례"
    title: str
    date: str  # YYYY-MM-DD
    court: str
    gist: str
    url: str


def load_articles(path: Path = CORPUS / "articles.json") -> list[Article]:
    """시행 중인 조문. 삭제된 조문(deleted)은 뺀다."""
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    return [Article(**{k: v for k, v in r.items() if k != "deleted"}) for r in rows if not r["deleted"]]


def load_cases(path: Path = CORPUS / "cases.json") -> list[Case]:
    """조문을 보조하는 판례·해석례."""
    return [Case(**r) for r in json.loads(Path(path).read_text(encoding="utf-8"))]


def load_expansions(path: Path = CORPUS / "expansions.json") -> dict[str, list[str]]:
    """조문 id → 그 조문이 답이 되는 상황에서 사람들이 쓰는 말."""
    return json.loads(Path(path).read_text(encoding="utf-8"))
