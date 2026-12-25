"""
LLM 추론 모듈 (Multi-Provider 지원)
Groq를 먼저 쓰고, 실패하면 다음 모델과 Mistral로 차례로 전환
"""

import os
import logging
import time
import requests

logger = logging.getLogger(__name__)

# API 설정
MISTRAL_API_URL = "https://api.mistral.ai/v1/chat/completions"
GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"

# 기본 모델 설정
DEFAULT_MISTRAL_MODEL = "open-mixtral-8x7b"
# 무료 한도가 모델별로 따로 있어 두 번째 모델을 예비로 둔다
GROQ_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
# gpt-oss는 추론 토큰도 출력 한도에 포함되므로 여유분을 더한다
GROQ_REASONING_TOKENS = 512


class LLMManager:
    def __init__(
        self,
        mistral_api_key: str = None,
        groq_api_key: str = None,
    ):
        """
        LLM 초기화 (Groq 우선, Mistral 폴백)
        """
        mistral_api_key = mistral_api_key or os.getenv("MISTRAL_API_KEY")
        groq_api_key = groq_api_key or os.getenv("GROQ_API_KEY")

        # 시도 순서: (provider, api_url, api_key, model)
        self.candidates = []
        if groq_api_key:
            for model in GROQ_MODELS:
                self.candidates.append(("groq", GROQ_API_URL, groq_api_key, model))
        if mistral_api_key:
            self.candidates.append(
                ("mistral", MISTRAL_API_URL, mistral_api_key, DEFAULT_MISTRAL_MODEL)
            )
        if not self.candidates:
            logger.error("No API key found (MISTRAL_API_KEY or GROQ_API_KEY)")
            raise ValueError("MISTRAL_API_KEY or GROQ_API_KEY is required")

        self.provider = self.candidates[0][0]
        logger.info(f"LLM initialized: {[(c[0], c[3]) for c in self.candidates]}")

    def generate(
        self,
        prompt: str,
        system_prompt: str = None,
        max_tokens: int = 1024,
        temperature: float = 0.7,
        top_p: float = 0.95,
    ) -> str:
        """
        텍스트 생성. 앞 모델이 실패하면 다음 모델로 전환
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        last_error = None
        for candidate in self.candidates:
            try:
                return self._call(candidate, messages, max_tokens, temperature, top_p)
            except (requests.exceptions.RequestException, ValueError, KeyError, IndexError) as e:
                last_error = e
                logger.warning(f"{candidate[0]}/{candidate[3]} failed, trying next: {e}")

        logger.error(f"All LLM candidates failed: {last_error}")
        raise last_error

    def _call(self, candidate, messages, max_tokens, temperature, top_p) -> str:
        provider, api_url, api_key, model = candidate
        payload = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "top_p": top_p,
        }
        if provider == "groq":
            payload["max_completion_tokens"] = max_tokens + GROQ_REASONING_TOKENS
            payload["reasoning_effort"] = "low"
            payload["include_reasoning"] = False
        else:
            payload["max_tokens"] = max_tokens

        for attempt in range(2):
            response = requests.post(
                api_url,
                headers={"Authorization": f"Bearer {api_key}"},
                json=payload,
                timeout=30,
            )
            # 서버 오류만 한 번 재시도. 한도 초과(429)나 결제(402)는 기다려도 소용없다
            if response.status_code >= 500 and attempt == 0:
                time.sleep(1)
                continue
            break

        response.raise_for_status()
        text = (response.json()["choices"][0]["message"]["content"] or "").strip()
        if not text:
            raise ValueError("Empty response")
        return text
