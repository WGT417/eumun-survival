/* 음운 서바이벌 — Firebase 연결 (game.js의 Store가 불러 씀)
 * 서버 구조 (실시간 데이터베이스)
 *   claims/{반-번호}/{로그인id} = 이름   ← 이 기기가 그 학생이라고 밝힘. 이미 다른 이름이 있으면 거절됨
 *   players/{반-번호}              ← 학생 기록 전체 (본인만 읽고 씀)
 *   board/{반-번호}                ← 순위표용 요약 (이름은 가림, 로그인한 사람 누구나 읽음)
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js';
import { getAuth, signInAnonymously, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js';
import { getDatabase, ref, get, set, update, connectDatabaseEmulator } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';

const withTimeout = (p, ms = 10000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
const denied = (e) => /permission/i.test(String((e && (e.code || e.message)) || ''));

function createBackend(cfg) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getDatabase(app);
  // 이 컴퓨터에서 시험할 때만: localhost 주소 + ?emu
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('emu')) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
  const claimed = {};   // 이번에 이미 밝힌 학생

  async function user() {
    await auth.authStateReady();
    if (auth.currentUser) return auth.currentUser;
    return (await signInAnonymously(auth)).user;
  }
  async function claim(key, name) {
    const u = await withTimeout(user());
    if (claimed[key] === u.uid + name) return;
    try {
      await withTimeout(set(ref(db, `claims/${key}/${u.uid}`), name));
    } catch (e) {
      if (denied(e)) { const err = new Error('name'); err.code = 'name'; throw err; }
      throw e;
    }
    claimed[key] = u.uid + name;
  }

  return {
    kind: 'firebase',
    claim,
    async load(key) {
      await withTimeout(user());
      const s = await withTimeout(get(ref(db, `players/${key}`)));
      return s.val();
    },
    async save(key, name, player, board) {
      await claim(key, name);
      await withTimeout(update(ref(db), { [`players/${key}`]: player, [`board/${key}`]: board }));
    },
    async board() {
      await withTimeout(user());
      const s = await withTimeout(get(ref(db, 'board')));
      return s.val() || {};
    },
  };
}

let be = null;
try {
  const cfg = window.EUMUN_CONFIG && window.EUMUN_CONFIG.FIREBASE;
  if (cfg && cfg.apiKey) be = createBackend(cfg);
} catch (e) { be = null; }
if (window.__eumunFBOk) window.__eumunFBOk(be);
