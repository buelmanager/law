import { ASK_ON } from './menu.ts';

/** 카카오 AdFit 광고. 끄려면 PUBLIC_ADS=off로 빌드한다. 빠뜨리면 켜진다. */
export const ADS_ON = import.meta.env.PUBLIC_ADS !== 'off';

interface AdUnit {
  /** 화면에 그대로 나가는 공개 값이다. 옛 사이트가 쓰던 것을 이어 쓴다. */
  unit: string;
  width: number;
  height: number;
  /** 이 크기가 넘치지 않고 들어가는 화면 */
  media: string;
}
const UNITS = {
  home: [
    { unit: 'DAN-i04GrqMLeQJPPR0E', width: 320, height: 50, media: '(min-width: 320px) and (max-width: 799.98px)' },
    { unit: 'DAN-M3ggCdAeCcSQ7ktD', width: 728, height: 90, media: '(min-width: 800px)' },
  ],
  reading: [{ unit: 'DAN-lJv0UFXMhOFUlRhD', width: 300, height: 250, media: '(min-width: 300px)' }],
} satisfies Record<string, AdUnit[]>;

/** 광고 스크립트는 같은 화면의 글을 읽을 수 있다. 직접 질문을 켜면 첫 화면에 글 쓰는 칸이 생기므로 첫 화면의 광고는 없어진다. */
export const adsFor = (place: keyof typeof UNITS): AdUnit[] => (ADS_ON && !(place === 'home' && ASK_ON) ? UNITS[place] : []);
