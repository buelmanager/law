import meta from '../../../corpus/meta.json' with { type: 'json' };

interface Site {
  name: 'LawBot';
  /** 공개 주소. 환경 변수로 바꾸지 않는다: 빠뜨리거나 잘못 적은 주소로 공개될 길을 없앤다. */
  url: string;
  lawDate: string;
  /** 질문을 받는 AI 회사. 직접 질문을 켠 빌드에만 나온다. 답변 서버의 실제 설정(LLM_ORDER)과 같아야 하고, 여기만 바꾸면 화면의 이름이 모두 바뀐다. */
  aiProviders: string;
  /** 텔레그램 방에 온 문의를 늦어도 지우는 기한. 예: "6개월". 정하기 전에는 null이고, 화면에도 정하지 않았다고 나온다. null이면 공개하지 못한다(scripts/check.ts --release). */
  contactRetention: string | null;
  /** 개인정보 책임자의 이름(또는 상호)과 공개해도 되는 메일. 개인정보 안내에만 나온다. null이면 그 문단이 없고 공개하지 못한다. */
  privacyOfficer: { name: string; email: string } | null;
  /** 개인정보 안내를 고친 날 */
  privacyDate: string;
}

export const SITE: Site = {
  name: 'LawBot',
  url: 'https://lawbot-public.vercel.app',
  lawDate: meta.law_date,
  aiProviders: 'Anthropic Claude',
  contactRetention: '6개월',
  privacyOfficer: { name: '원철희', email: 'buelmanager@gmail.com' },
  privacyDate: '2026-12-26',
};

/** 검색 도구 주인 확인용 메타 태그 값. 화면에 그대로 나가는 공개 값이다. */
export const VERIFICATION = {
  naver: '8c65073e2f0a2e58ba7c97101559115fb9f1dcc7',
  google: 'XJ0cdM2QSgYIzkU2DKrP2gQYW4aT77RKsQPZ1GZMpG0',
};
