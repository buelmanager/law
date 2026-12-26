"""조문 본문과 일상어 표현의 벡터(corpus/vectors*.npz)를 만든다. 자료가 바뀐 파일만 다시 만든다.

  HF_HOME=<모델 폴더> HF_HUB_OFFLINE=1 .venv/bin/python -m tools.corpus.build_vectors

글을 나누는 규칙을 바꾸면 backend/law/search.py 의 RULES_VERSION 을 하나 올리고 돌린다.
"""

import os
import re
import time
from collections.abc import Callable
from pathlib import Path

import numpy as np

from backend.law.corpus import CORPUS, Article, load_articles, load_expansions
from backend.law.search import (
    AMENDMENT,
    BODY,
    EXPANSIONS,
    MAX_TOKENS,
    corpus_hash,
    load_model,
    stale_vectors,
)

PARAGRAPH = re.compile(r"(?m)^(?=[①-⑳㉑-㉟])")


def units(a: Article, fits: Callable[[str], bool]) -> list[str]:
    """조문 하나를 벡터로 만들 글. 넘치면 항으로, 항도 넘치면 줄을 채워 나눈다. 조각마다 법령명·조·제목이 붙는다."""
    head = f"{a.law} {a.article} {a.title}\n"
    text = AMENDMENT.sub("", a.text)
    if fits(head + text):
        return [head + text]
    out = []
    for paragraph in filter(str.strip, PARAGRAPH.split(text)):
        paragraph = paragraph.rstrip()
        if fits(head + paragraph):
            out.append(paragraph)
            continue
        piece = ""
        for line in paragraph.splitlines():
            if piece and not fits(f"{head}{piece}\n{line}"):
                out.append(piece)
                piece = line
            else:
                piece = f"{piece}\n{line}" if piece else line
        out.append(piece)
    return [head + p for p in out]


def save(path: Path, **arrays) -> None:
    """다 쓴 뒤에 바꿔치기한다. 중간에 멈춰도 쓰던 파일은 그대로다."""
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "wb") as f:
        np.savez_compressed(f, **arrays)
    os.replace(tmp, path)


def main() -> None:
    now, stale = corpus_hash(), stale_vectors()
    if not stale:
        print("벡터가 지금 자료와 맞습니다.")
        return
    model = load_model()

    def fits(text: str) -> bool:
        return len(model.tokenizer("passage: " + text, verbose=False)["input_ids"]) <= MAX_TOKENS

    articles, expansions = load_articles(), load_expansions()
    texts = {
        BODY: lambda: [(a.id, u) for a in articles for u in units(a, fits)],
        EXPANSIONS: lambda: [(a.id, e) for a in articles for e in expansions.get(a.id, [])],
    }
    for name in stale:
        start = time.time()
        rows = texts[name]()
        cut = [i for i, t in rows if not fits(t)]  # 한 줄이 512토큰을 넘으면 모델이 뒤를 자른다
        vectors = model.encode(
            ["passage: " + t for _, t in rows], batch_size=16, normalize_embeddings=True, show_progress_bar=False
        )
        save(
            CORPUS / name,
            vectors=vectors.astype("float16"),
            owners=np.array([i for i, _ in rows]),
            corpus_hash=now[name],
        )
        size = (CORPUS / name).stat().st_size
        print(f"{name}: 벡터 {len(rows)}개, {size:,}바이트, {time.time() - start:.0f}초, 뒤가 잘린 조각 {len(cut)}개 {cut}")


if __name__ == "__main__":
    main()
