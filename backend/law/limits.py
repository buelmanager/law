"""한 사람과 서버 전체의 호출 수 세기. 메모리에만 두고, 주소는 켤 때마다 바뀌는 소금을 친 해시로만 남긴다."""

import hashlib
import ipaddress
import math
import re
import secrets
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

MINUTE, DAY = 60, 86400
PER_MINUTE, PER_DAY, FORCE_PER_DAY = 5, 20, 3
AI_PER_MINUTE = 20  # 서버 전체. 주소를 바꿔 가며 보내 하루 한도를 단숨에 쓰지 못하게 한다


class TooMany(Exception):
    def __init__(self, retry_after: int):
        super().__init__(retry_after)
        self.retry_after = retry_after


def _public(value: str) -> str | None:
    """공인 주소면 한 사람으로 볼 이름. 포트는 떼고, 한 집이 통째로 받는 IPv6는 /64로 묶는다."""
    value = value.strip()
    if m := re.fullmatch(r"\[(.+)\](?::\d+)?|([\d.]+):\d+", value):
        value = m[1] or m[2]
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return None
    address = getattr(address, "ipv4_mapped", None) or address
    if not address.is_global:
        return None
    return str(address) if address.version == 4 else str(ipaddress.ip_network((address, 64), strict=False))


def person(forwarded: str, peer: str) -> str | None:
    """X-Forwarded-For의 오른쪽부터 첫 공인 주소. 프록시는 오른쪽에 덧붙이므로 왼쪽은 보내는 사람이 지어낼 수 있다.

    머리말이 없을 때만 연결 주소를 본다. 공인 주소가 없으면 None: 모두를 한 사람으로 세지 않으려는 것이다.
    """
    return next((p for value in reversed((forwarded or peer).split(",")) if (p := _public(value))), None)


@dataclass(eq=False)
class Asked:
    at: float
    force: bool
    refunded: bool = False


def _wait(asked: list[Asked], limit: int, window: int, now: float) -> float:
    """window초에 limit번까지일 때, 다음 번까지 기다릴 시간. 지금 되면 0."""
    recent = [a.at for a in asked if now - a.at < window]
    return 0 if len(recent) < limit else recent[-limit] + window - now


class Limits:
    def __init__(self, daily_cap: int, clock: Callable[[], float] = time.monotonic):
        self._cap, self._clock = daily_cap, clock
        self._salt = secrets.token_bytes(32)
        self._lock = threading.Lock()
        self._asked: dict[bytes, list[Asked]] = {}  # 최근에 물은 사람이 뒤에 온다
        self._answers: list[float] = []

    def count(self, who: str | None, force: bool) -> Asked:
        """한 번 센다. 이 사람의 한도를 넘으면 세지 않고 TooMany. 누구인지 모르면 세지 않는다."""
        now = self._clock()
        this = Asked(now, force)
        if who is None:
            return this
        key = hashlib.blake2b(who.encode(), key=self._salt, digest_size=16).digest()
        with self._lock:
            while self._asked and now - next(iter(self._asked.values()))[-1].at >= DAY:
                del self._asked[next(iter(self._asked))]
            asked = [a for a in self._asked.get(key, []) if now - a.at < DAY]
            day = [a for a in asked if not a.refunded]
            wait = max(_wait(asked, PER_MINUTE, MINUTE, now), _wait(day, PER_DAY, DAY, now))
            if force:
                wait = max(wait, _wait([a for a in day if a.force], FORCE_PER_DAY, DAY, now))
            if wait > 0:
                raise TooMany(math.ceil(wait))
            self._asked.pop(key, None)
            self._asked[key] = [*asked, this]
        return this

    def refund(self, asked: Asked) -> None:
        """하루와 force 횟수에서 뺀다. 분당 횟수에는 남는다."""
        asked.refunded = True

    def use_ai(self) -> bool:
        """AI로 답하는 질문 하나를 서버 전체 한도에 센다. 하루나 분당 한도가 찼으면 False."""
        now = self._clock()
        with self._lock:
            self._answers = [t for t in self._answers if now - t < DAY]
            if len(self._answers) >= self._cap or sum(now - t < MINUTE for t in self._answers) >= AI_PER_MINUTE:
                return False
            self._answers.append(now)
            return True

    def return_ai(self) -> None:
        """use_ai로 센 것을 되돌린다. AI를 부르지 못했을 때 쓴다."""
        with self._lock:
            self._answers.pop()
