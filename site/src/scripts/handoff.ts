// 쓴 글을 다른 화면으로 넘기고, 지울 때는 브라우저가 보관한 앞뒤 화면까지 비운다. 모든 화면이 부른다(Base.astro).
//
// 방문 기록의 상태(history.state)와 저장소에 둔 글은 브라우저를 닫아도 프로필 파일에 남는다. 탭의 이름(window.name)은 파일에
// 남지 않지만, 받는 화면이 열리지 못하면 같은 탭에서 다음에 연 다른 사이트가 읽는다. 그래서 암호문만 이름에, 한 번 쓰는 열쇠만
// sessionStorage에 두고 받는 화면이 둘 다 지운다. 화면을 정말로 옮겨 가므로 보던 화면은 보관되어(bfcache) 뒤로 오면 그대로 있다.
const KEY = 'handoff';
const FORGOTTEN = 'forgotten';
const CIPHER = 'AES-GCM';
const openedAt = Date.now();

const passed = take();
let sealing = false;
/** 이 화면을 떠난 횟수 */
let left = 0;

/** path 화면을 연다. 그 화면은 received()로 state를 받는다. 암호로 바꿀 수 없는 브라우저면 글 없이 옮겨 간다. */
export async function openWith(path: string, state: object): Promise<void> {
  if (sealing) return;
  sealing = true;
  const before = left;
  const sealed = await seal(JSON.stringify({ path, state })).catch(() => undefined);
  sealing = false;
  if (left !== before) return; // 그사이 다른 화면에 갔다 왔다
  clear();
  if (sealed) {
    try {
      sessionStorage.setItem(KEY, sealed.key);
      window.name = sealed.text;
    } catch {
      // 저장소를 막은 브라우저
    }
  }
  location.assign(path);
}

/** 앞 화면이 이 화면에 넘긴 것. 없거나 풀리지 않으면 빈 객체다. */
export async function received(): Promise<Record<string, any>> {
  try {
    const { path, state } = JSON.parse(await unseal(passed));
    if (path === location.pathname && state) return state;
  } catch {
    // 넘긴 것이 없거나, 밖에서 심은 이름이거나, 깨졌다
  }
  return {};
}

function take() {
  const text = window.name;
  let key = '';
  try {
    key = sessionStorage.getItem(KEY) ?? '';
  } catch {
    // 저장소를 막은 브라우저
  }
  clear();
  return { text, key };
}

function clear(): void {
  window.name = '';
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // 저장소를 막은 브라우저
  }
}

async function seal(content: string) {
  const key = await crypto.subtle.generateKey({ name: CIPHER, length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const text = await crypto.subtle.encrypt({ name: CIPHER, iv }, key, new TextEncoder().encode(content));
  const raw = await crypto.subtle.exportKey('raw', key);
  return { key: toBase64(raw), text: `${toBase64(iv.buffer)}.${toBase64(text)}` };
}

async function unseal({ text, key }: typeof passed): Promise<string> {
  const [iv, sealed] = text.split('.').map(fromBase64);
  const secret = await crypto.subtle.importKey('raw', fromBase64(key), CIPHER, false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: CIPHER, iv: iv! }, secret, sealed!));
}

const toBase64 = (bytes: ArrayBuffer) => btoa(Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join(''));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** 이 화면을 새로 열고, 보관된 앞뒤 화면도 다시 보일 때 새로 열게 한다. 저장소에는 지운 시각만 적는다. */
export function forget(): void {
  try {
    sessionStorage.setItem(FORGOTTEN, String(Date.now()));
  } catch {
    // 저장소를 막은 브라우저
  }
  location.reload();
}

addEventListener('pagehide', () => (left += 1));
addEventListener('pageshow', ({ persisted }) => {
  if (!persisted) return;
  clear(); // 넘기지 못하고 돌아왔다
  try {
    if (Number(sessionStorage.getItem(FORGOTTEN)) < openedAt) return;
  } catch {
    return;
  }
  document.documentElement.style.visibility = 'hidden';
  location.reload();
});
