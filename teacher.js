/* 음운 서바이벌 — 선생님 화면
 * 로그인: 정해진 교사 계정(이메일+비밀번호). 처음 들어갈 때 비밀번호를 정하면 그 계정이 교사로 등록됨(그 뒤로는 아무도 등록 못 함).
 * 읽는 것: players(학생 기록 전체). 고치는 것: 한 번호의 기록 지우기(players·board·claims)뿐.
 * 학생이 보낸 값은 믿지 않는다: 숫자는 Number로, 글자는 esc로, 문제 id는 문제은행에 있는 것만.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js';
import { initializeAuth, browserSessionPersistence, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, connectAuthEmulator }
  from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js';
import { getDatabase, ref, get, update, onValue, connectDatabaseEmulator }
  from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';

const QB = window.QBANK;
const CLASS_COUNT = 10;
const EMAIL = 'eumun-teacher@example.com';   // 교사 계정(실제 메일 주소가 아니라 로그인용 이름)
const MIN_PW = 6;
const RULE_MIN_CLASS = 10, RULE_MIN_ONE = 5;  // 이보다 적게 푼 규칙은 '자료 적음'
const DAY = 86400000;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
const fmt = (n) => num(n).toLocaleString('ko-KR');
const pct = (a, b) => (b ? Math.round(a / b * 100) : null);
const withTimeout = (p, ms = 12000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
const denied = (e) => /permission/i.test(String((e && (e.code || e.message)) || ''));

/* ───────── Firebase ───────── */
const cfg = window.EUMUN_CONFIG && window.EUMUN_CONFIG.FIREBASE;
let auth = null, db = null;
if (cfg && cfg.apiKey) {
  const app = initializeApp(cfg, 'teacher');
  // 창을 닫으면 로그아웃되도록(학교 공용 컴퓨터 대비)
  auth = initializeAuth(app, { persistence: browserSessionPersistence });
  db = getDatabase(app);
  // 이 컴퓨터에서 시험할 때만: localhost 주소 + ?emu
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('emu')) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
}

/* ───────── 로그인 ───────── */
let mode = 'login';
function setMode(m) {
  mode = m;
  const setup = m === 'setup';
  $('lg-title').textContent = setup ? '선생님 비밀번호 정하기' : '선생님 로그인';
  $('lg-desc').innerHTML = setup
    ? '처음 쓰시는군요. 앞으로 쓸 비밀번호를 정해 주세요(6자 이상).<br>처음 정한 사람만 이 화면을 쓸 수 있으니, <b>학생들에게 알리기 전에</b> 정해 두세요.'
    : '학생 기록을 보려면 비밀번호를 넣어 주세요.';
  $('lg-pw').autocomplete = setup ? 'new-password' : 'current-password';
  $('lg-pw2').hidden = !setup;
  $('lg-go').textContent = setup ? '비밀번호 정하고 들어가기' : '들어가기';
}
function loginErr(t) { $('lg-err').textContent = t; }
function busy(on) { $('lg-go').disabled = on; if (on) $('lg-go').textContent = '확인하는 중…'; else setMode(mode); }

async function isTeacher(uid) {
  try { return (await withTimeout(get(ref(db, `teachers/${uid}`)))).val() === true; } catch (e) { return false; }
}

async function boot() {
  if (!auth) { $('lg-desc').textContent = ''; loginErr('서버 설정(config.js)을 찾지 못했어요.'); $('lg-go').disabled = true; return; }
  await auth.authStateReady();
  const u = auth.currentUser;
  if (u && u.email === EMAIL && await isTeacher(u.uid)) { enter(); return; }
  if (u) await signOut(auth);
  let ready = null;
  try { ready = (await withTimeout(get(ref(db, 'public/teacherReady')), 10000)).val() === true; } catch (e) { ready = null; }
  setMode(ready === false ? 'setup' : 'login');
  if (ready === null) loginErr('서버에 연결하지 못했어요. 인터넷을 확인하고 새로 고쳐 주세요.');
  $('lg-pw').focus();
}

async function submit() {
  const pw = $('lg-pw').value, pw2 = $('lg-pw2').value;
  if (pw.length < MIN_PW) { loginErr('비밀번호는 6자 이상이에요.'); return; }
  if (mode === 'setup' && pw !== pw2) { loginErr('두 칸의 비밀번호가 달라요.'); return; }
  loginErr(''); busy(true);
  try {
    if (mode === 'setup') await withTimeout(createUserWithEmailAndPassword(auth, EMAIL, pw));
    else await withTimeout(signInWithEmailAndPassword(auth, EMAIL, pw));
  } catch (e) {
    const c = (e && e.code) || '';
    busy(false);
    if (c === 'auth/email-already-in-use') { setMode('login'); $('lg-pw2').value = ''; loginErr('비밀번호가 이미 정해져 있어요. 정해 둔 비밀번호로 들어와 주세요.'); return; }
    if (c === 'auth/too-many-requests') { loginErr('여러 번 틀려서 잠시 막혔어요. 몇 분 뒤에 다시 해 주세요.'); return; }
    if (c === 'auth/weak-password') { loginErr('비밀번호가 너무 쉬워요. 6자 이상으로 정해 주세요.'); return; }
    if (/invalid-credential|wrong-password|user-not-found|invalid-login|invalid-password/.test(c)) { loginErr('비밀번호가 맞지 않아요.'); return; }
    if (c === 'auth/network-request-failed' || (e && e.message === 'timeout')) { loginErr('서버에 연결하지 못했어요. 인터넷을 확인해 주세요.'); return; }
    loginErr('들어가지 못했어요. (' + esc(c || (e && e.message)) + ')');
    return;
  }
  const uid = auth.currentUser.uid;
  let ok = await isTeacher(uid);
  if (!ok) {
    // 처음 정한 경우: 이 계정을 교사로 등록(이미 교사가 있으면 서버가 거절)
    try { await withTimeout(update(ref(db), { [`teachers/${uid}`]: true, 'public/teacherReady': true })); ok = true; }
    catch (e) { ok = false; }
  }
  if (!ok) { await signOut(auth); busy(false); loginErr('선생님 계정으로 확인되지 않았어요.'); return; }
  $('lg-pw').value = ''; $('lg-pw2').value = '';
  enter();
}

/* ───────── 기록 정리 ───────── */
// 서버 기록 하나를 화면용으로 정리. 모양이 이상한 값은 버린다.
function normalize(key, p) {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(key);
  if (!m || !p || typeof p !== 'object') return null;
  const obj = (v) => (v && typeof v === 'object' ? v : {});
  const rules = {};
  for (const [r, v] of Object.entries(obj(p.rules))) {
    if (!QB.RULES[r] || !v || typeof v !== 'object') continue;
    const tot = num(v[1]), ok = Math.min(num(v[0]), tot);
    if (tot > 0 && ok >= 0) rules[r] = [ok, tot];
  }
  const wrong = {};
  for (const [q, v] of Object.entries(obj(p.wrong))) if (QB.exists(q)) wrong[q] = Math.max(1, num(v));
  const stageBest = {}, clearedN = {}, cleared = [];
  for (let s = 1; s <= 5; s++) {
    stageBest[s] = num(obj(p.stageBest)[s]);
    clearedN[s] = num(obj(p.cleared)[s]);
    if (clearedN[s] > 0) cleared.push(s);
  }
  const runsRaw = Array.isArray(p.runs) ? p.runs : Object.values(obj(p.runs));
  const runs = runsRaw.filter((r) => r && typeof r === 'object').map((r) => ({
    at: num(r.at), stage: num(r.stage), score: num(r.score), time: num(r.time), cleared: r.cleared === true,
    correct: num(r.correct), answered: num(r.answered) })).sort((a, b) => b.at - a.at);
  const tc = num(p.totalCorrect), ta = Math.max(num(p.totalAnswered), tc);
  const s = { key, cls: +m[1], num: +m[2], name: String(p.name || '').slice(0, 10), plays: num(p.plays), best: num(p.best),
    bestStage: num(p.bestStage), tc, ta, acc: ta ? tc / ta : null, conquered: num(p.conquered), wrong,
    wrongCount: Object.keys(wrong).length, rules, stageBest, clearedN, cleared, runs,
    last: num(p.lastPlay) || (runs[0] && runs[0].at) || 0 };
  s.weak = weakest(s.rules);
  return s;
}
function weakest(rules) {
  let w = null;
  QB.MAIN_RULES.forEach((k) => {
    const m = rules[k];
    if (!m || m[1] < RULE_MIN_ONE) return;
    const acc = m[0] / m[1];
    if (!w || acc < w.acc) w = { k, acc, tot: m[1] };
  });
  return w;
}
function level(ok, tot, min) {
  if (!tot || tot < min) return { c: 'none', t: '자료 적음', col: 'var(--none)' };
  const a = ok / tot;
  if (a >= 0.8) return { c: 'good', t: '잘함', col: 'var(--good)' };
  if (a >= 0.6) return { c: 'warn', t: '보통', col: 'var(--warn)' };
  return { c: 'bad', t: '약함', col: 'var(--bad)' };
}

/* ───────── 화면 상태 ───────── */
let players = {};
let cls = 0;                       // 0 = 3학년 전체
let sortKey = 'num', sortDir = 1;
let query = '';
let openKey = null;
let offs = [];

function selection() {
  return Object.values(players).filter((s) => (!cls || s.cls === cls) && (!query || s.name.indexOf(query) >= 0));
}
function sortVal(s, k) {
  switch (k) {
    case 'num': return s.cls * 100 + s.num;
    case 'name': return s.name;
    case 'cleared': return s.cleared.length * 10 + (s.cleared.length ? Math.max(...s.cleared) : 0);
    case 'acc': return s.acc == null ? -1 : s.acc;
    case 'weak': return s.weak ? s.weak.acc : 2;
    default: return num(s[k]);
  }
}
function sorted(list) {
  return list.slice().sort((a, b) => {
    const x = sortVal(a, sortKey), y = sortVal(b, sortKey);
    const d = typeof x === 'string' ? x.localeCompare(y, 'ko') : x - y;
    return d * sortDir || (a.cls * 100 + a.num) - (b.cls * 100 + b.num);
  });
}

function fmtWhen(ts) {
  if (!ts) return '-';
  const d = new Date(ts), now = new Date();
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= day0) return '오늘 ' + hm;
  if (ts >= day0 - DAY) return '어제 ' + hm;
  if (ts >= day0 - 6 * DAY) return Math.ceil((day0 - ts) / DAY) + '일 전';
  return (d.getMonth() + 1) + '/' + d.getDate();
}
function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function fmtSec(t) { t = Math.round(num(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
function toast(t) {
  const el = $('toast'); el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2200);
}

/* ───────── 그리기 ───────── */
function render() {
  renderTabs();
  const list = selection();
  renderTiles(list);
  renderRules($('rules'), sumRules(list), RULE_MIN_CLASS);
  $('rules-scope').textContent = (cls ? cls + '반' : '3학년 전체') + ' · ' + list.length + '명';
  renderHard(list);
  renderTable(list);
  if (openKey) { if (players[openKey]) renderDetail(players[openKey]); else closeDetail(); }
}

function renderTabs() {
  const count = {};
  let max = CLASS_COUNT;
  Object.values(players).forEach((s) => { count[s.cls] = (count[s.cls] || 0) + 1; max = Math.max(max, s.cls); });
  let h = `<button class="tab${cls === 0 ? ' on' : ''}" data-c="0">3학년 전체<span>${Object.keys(players).length}</span></button>`;
  for (let c = 1; c <= max; c++) {
    h += `<button class="tab${cls === c ? ' on' : ''}${count[c] ? '' : ' zero'}" data-c="${c}">${c}반<span>${count[c] || 0}</span></button>`;
  }
  $('cls-tabs').innerHTML = h;
}

function renderTiles(list) {
  const sum = (k) => list.reduce((a, s) => a + num(s[k]), 0);
  const plays = sum('plays'), tc = sum('tc'), ta = sum('ta');
  const week = list.filter((s) => s.last && Date.now() - s.last < 7 * DAY).length;
  const acc = pct(tc, ta);
  const tiles = [
    ['참여 학생', list.length + '명', '최근 7일 ' + week + '명'],
    ['판 수 합계', fmt(plays), list.length ? '1인 평균 ' + (plays / list.length).toFixed(1) + '판' : ''],
    ['푼 문제', fmt(ta), '맞힌 문제 ' + fmt(tc)],
    ['평균 정답률', acc == null ? '-' : acc + '%', '푼 문제 전체 기준'],
    ['오답 정복', fmt(sum('conquered')), '남은 오답 ' + fmt(sum('wrongCount'))],
  ];
  $('tiles').innerHTML = tiles.map((t) => `<div class="tile"><div class="k">${t[0]}</div><div class="v">${t[1]}</div><div class="s">${t[2]}</div></div>`).join('');
}

function sumRules(list) {
  const out = {};
  list.forEach((s) => Object.entries(s.rules).forEach(([k, m]) => {
    const o = out[k] || (out[k] = [0, 0]); o[0] += m[0]; o[1] += m[1];
  }));
  return out;
}
function renderRules(el, rules, min) {
  el.innerHTML = QB.MAIN_RULES.map((k) => {
    const R = QB.RULES[k], m = rules[k] || [0, 0], lv = level(m[0], m[1], min), p = pct(m[0], m[1]);
    const tip = `${R.name}\n맞힌 ${fmt(m[0])} / 푼 ${fmt(m[1])}${p == null ? '' : ' (' + p + '%)'}\n학습지 ${R.page}쪽`;
    return `<div class="rrow" data-tip="${esc(tip)}">
      <div class="nm">${esc(R.short)}</div>
      <div class="track">${m[1] ? `<div class="fill" style="width:${p}%;background:${lv.col}"></div>` : ''}</div>
      <div class="val">${m[1] ? `<b>${p}%</b> · ${fmt(m[1])}문` : '아직 없음'}<span class="lvl ${lv.c}">${lv.t}</span></div>
    </div>`;
  }).join('');
}

function plain(html) { const d = document.createElement('div'); d.innerHTML = html; return d.textContent; }
function questionView(qid) {
  const q = QB.get(qid);
  if (!q) return null;
  // 문제 글은 문제은행에서 만든 것(단어는 이미 esc 처리됨)
  return { prompt: q.prompt, answer: esc(plain(q.exp.answer)), rules: QB.rulesOf(qid).map((r) => QB.RULES[r].short).join(' + ') };
}
function renderHard(list) {
  const agg = {};
  list.forEach((s) => Object.entries(s.wrong).forEach(([q, n]) => {
    const o = agg[q] || (agg[q] = { n: 0, t: 0 }); o.n++; o.t += n;
  }));
  const top = Object.keys(agg).sort((a, b) => agg[b].n - agg[a].n || agg[b].t - agg[a].t).slice(0, 10);
  if (!top.length) { $('hard').innerHTML = '<li class="empty" style="display:block">아직 남은 오답이 없어요.</li>'; return; }
  $('hard').innerHTML = top.map((q, i) => {
    const v = questionView(q);
    if (!v) return '';
    return `<li><div class="pos">${i + 1}</div>
      <div><div class="q">${v.prompt}</div><div class="a">정답: ${v.answer}</div><div class="r">${esc(v.rules)}</div></div>
      <div class="cnt"><b>${agg[q].n}명</b>${agg[q].t}번 틀림</div></li>`;
  }).join('');
}

function stagesCell(s) {
  return '<span class="stg">' + [1, 2, 3, 4, 5].map((k) => `<i class="${s.clearedN[k] ? 'c' : ''}">${s.clearedN[k] ? '✓' : k}</i>`).join('') + '</span>';
}
function renderTable(list) {
  const rows = sorted(list);
  $('cnt').textContent = rows.length + '명' + (query ? ` ('${query}' 찾음)` : '');
  document.querySelectorAll('#tbl th').forEach((th) => {
    const on = th.dataset.k === sortKey;
    th.classList.toggle('on', on);
    if (on) th.dataset.dir = sortDir > 0 ? '▲' : '▼'; else delete th.dataset.dir;
  });
  if (!rows.length) {
    $('tbody').innerHTML = `<tr><td colspan="11" class="empty">${Object.keys(players).length ? '조건에 맞는 학생이 없어요.' : '아직 기록이 없어요. 학생이 한 판을 마치면 여기에 나타나요.'}</td></tr>`;
    return;
  }
  $('tbody').innerHTML = rows.map((s) => {
    const accP = s.acc == null ? '-' : Math.round(s.acc * 100) + '%';
    const old = s.last && Date.now() - s.last > 7 * DAY;
    const weak = s.weak ? `${esc(QB.RULES[s.weak.k].short)} <span class="sub">${Math.round(s.weak.acc * 100)}%</span>` : '<span class="sub">-</span>';
    return `<tr data-key="${esc(s.key)}">
      <td class="l">${s.cls}반 ${s.num}번</td>
      <td class="l"><b>${esc(s.name)}</b></td>
      <td>${fmt(s.plays)}</td>
      <td>${fmt(s.best)}${s.bestStage ? `<span class="sub">${s.bestStage}단계</span>` : ''}</td>
      <td class="l">${stagesCell(s)}</td>
      <td>${accP}</td>
      <td>${fmt(s.ta)}</td>
      <td>${fmt(s.conquered)}</td>
      <td>${fmt(s.wrongCount)}</td>
      <td class="l">${weak}</td>
      <td class="${old ? 'old' : ''}">${fmtWhen(s.last)}</td>
    </tr>`;
  }).join('');
}

/* ───────── 학생 자세히 ───────── */
function openDetail(key) {
  if (!players[key]) return;
  openKey = key;
  renderDetail(players[key]);
  $('modal').hidden = false;
  $('modal').scrollTop = 0;
}
function closeDetail() { openKey = null; $('modal').hidden = true; }
function renderDetail(s) {
  $('d-title').textContent = `${s.cls}반 ${s.num}번 ${s.name}`;
  const acc = s.acc == null ? '-' : Math.round(s.acc * 100) + '%';
  let h = `<div class="tiles">
    <div class="tile"><div class="k">판 수</div><div class="v">${fmt(s.plays)}</div><div class="s">마지막 ${fmtWhen(s.last)}</div></div>
    <div class="tile"><div class="k">최고 점수</div><div class="v">${fmt(s.best)}</div><div class="s">${s.bestStage ? s.bestStage + '단계' : ''}</div></div>
    <div class="tile"><div class="k">정답률</div><div class="v">${acc}</div><div class="s">맞힌 ${fmt(s.tc)} / 푼 ${fmt(s.ta)}</div></div>
    <div class="tile"><div class="k">오답 정복</div><div class="v">${fmt(s.conquered)}</div><div class="s">남은 오답 ${fmt(s.wrongCount)}</div></div>
  </div>`;
  h += '<div class="card" style="margin-bottom:14px"><h3>단계별 최고 점수</h3><div class="stages">' + [1, 2, 3, 4, 5].map((k) => {
    const st = QB.STAGES[k];
    return `<div class="${s.clearedN[k] ? 'c' : ''}">${k}단계 · ${esc(st.name)}<b>${fmt(s.stageBest[k])}</b>${s.clearedN[k] ? '클리어 ' + s.clearedN[k] + '번' : '아직 못 깸'}</div>`;
  }).join('') + '</div></div>';
  h += '<div class="grid2"><div class="card"><h3>규칙별 정답률</h3><div id="d-rules"></div>' +
    '<p class="note" style="margin:10px 0 0">5문제보다 적게 푼 규칙은 \'자료 적음\'으로 보여요.</p></div>';
  const wl = Object.keys(s.wrong).sort((a, b) => s.wrong[b] - s.wrong[a]);
  h += `<div class="card"><h3>남은 오답 <small>${wl.length}개</small></h3>`;
  h += wl.length ? '<ul class="wl">' + wl.map((q) => {
    const v = questionView(q);
    return v ? `<li>${v.prompt}${s.wrong[q] > 1 ? `<span class="badge">${s.wrong[q]}번 틀림</span>` : ''}<div class="a">정답: ${v.answer}</div></li>` : '';
  }).join('') + '</ul>' : '<div class="empty">남은 오답이 없어요.</div>';
  h += '</div></div>';
  h += '<div class="card" style="margin-top:14px"><h3>최근 판 <small>최대 20판</small></h3>';
  h += s.runs.length ? `<div class="tbl-wrap"><table class="runs"><thead><tr><th class="l">언제</th><th>단계</th><th>점수</th><th>버틴 시간</th><th>맞힘 / 문제</th><th class="l">결과</th></tr></thead><tbody>` +
    s.runs.map((r) => `<tr><td class="l">${fmtDate(r.at)}</td><td>${r.stage}단계</td><td>${fmt(r.score)}</td><td>${fmtSec(r.time)}</td><td>${r.correct} / ${r.answered}</td><td class="l">${r.cleared ? '✓ 클리어' : '–'}</td></tr>`).join('') +
    '</tbody></table></div>' : '<div class="empty">아직 기록된 판이 없어요.</div>';
  h += '</div>';
  h += `<div class="card danger-zone"><h3>이 번호 기록 지우기</h3>
    <p class="note" style="margin:0">다른 학생이 이 번호로 잘못 들어왔을 때 씁니다. 지우면 번호가 비어서 원래 학생이 새로 들어올 수 있어요.
    잘못 들어온 학생의 기기에서는 다음 판이 끝날 때 로그아웃되고 "자기 번호로 다시 들어와 달라"는 안내가 나와요.</p>
    <div class="row" id="del-row"><button class="btn danger small" id="del-1">기록 지우기…</button></div></div>`;
  $('d-body').innerHTML = h;
  renderRules($('d-rules'), s.rules, RULE_MIN_ONE);
  $('del-1').onclick = () => askDelete(s);
}
function askDelete(s) {
  $('del-row').innerHTML = `<span style="font-size:14px"><b>${s.cls}반 ${s.num}번 ${esc(s.name)}</b>의 기록이 모두 사라지고 되돌릴 수 없어요. 지울까요?</span>
    <button class="btn danger small" id="del-2">지우기</button><button class="btn small" id="del-no">그만두기</button>`;
  $('del-no').onclick = () => renderDetail(s);
  $('del-2').onclick = async () => {
    $('del-2').disabled = true; $('del-2').textContent = '지우는 중…';
    try {
      await withTimeout(update(ref(db), { [`players/${s.key}`]: null, [`board/${s.key}`]: null, [`claims/${s.key}`]: null }));
      closeDetail();
      toast(`${s.cls}반 ${s.num}번 기록을 지웠어요.`);
    } catch (e) {
      $('del-2').disabled = false; $('del-2').textContent = '지우기';
      toast(denied(e) ? '지울 권한이 없어요. 다시 로그인해 주세요.' : '지우지 못했어요. 인터넷을 확인해 주세요.');
    }
  };
}

/* ───────── CSV ───────── */
function downloadCsv() {
  const list = selection().sort((a, b) => (a.cls * 100 + a.num) - (b.cls * 100 + b.num));
  const head = ['반', '번호', '이름', '판 수', '최고 점수', '최고 점수 단계', '깬 단계', '맞힌 문제', '푼 문제', '정답률(%)', '오답 정복', '남은 오답',
    '가장 약한 규칙', '마지막 판'].concat(QB.MAIN_RULES.map((k) => QB.RULES[k].short + ' 정답률(%)'), QB.MAIN_RULES.map((k) => QB.RULES[k].short + ' 푼 문제'));
  const rows = list.map((s) => [s.cls, s.num, s.name, s.plays, s.best, s.bestStage || '', s.cleared.join(' '), s.tc, s.ta,
    s.acc == null ? '' : Math.round(s.acc * 100), s.conquered, s.wrongCount, s.weak ? QB.RULES[s.weak.k].short : '', fmtDate(s.last)]
    .concat(QB.MAIN_RULES.map((k) => (s.rules[k] ? Math.round(s.rules[k][0] / s.rules[k][1] * 100) : '')),
            QB.MAIN_RULES.map((k) => (s.rules[k] ? s.rules[k][1] : 0))));
  // 엑셀이 수식으로 읽지 않도록 =,+,-,@로 시작하는 글자는 앞에 '를 붙임
  const cell = (v) => { let t = String(v); if (/^[=+\-@]/.test(t) && typeof v === 'string') t = "'" + t; return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const csv = '﻿' + [head].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n');
  const d = new Date(), stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `음운서바이벌_기록_${cls ? cls + '반' : '3학년전체'}_${stamp}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ───────── 들어가기 / 나가기 ───────── */
function setLive(on) {
  $('live').className = 'live' + (on ? ' on' : '');
  $('live').innerHTML = '<i></i>' + (on ? '실시간 연결됨' : '연결 끊김 — 다시 연결되면 저절로 바뀌어요');
}
function enter() {
  $('v-login').hidden = true; $('v-dash').hidden = false; $('top-r').hidden = false;
  render();
  offs.push(onValue(ref(db, 'players'), (snap) => {
    const v = snap.val() || {};
    players = {};
    Object.entries(v).forEach(([k, p]) => { const s = normalize(k, p); if (s) players[k] = s; });
    render();
  }, (e) => {
    toast(denied(e) ? '기록을 읽을 권한이 없어요. 다시 로그인해 주세요.' : '기록을 읽지 못했어요.');
  }));
  offs.push(onValue(ref(db, '.info/connected'), (s) => setLive(s.val() === true)));
}
async function logout() {
  offs.forEach((f) => f()); offs = [];
  await signOut(auth);
  location.reload();
}

/* ───────── 이벤트 ───────── */
$('lg-go').onclick = submit;
['lg-pw', 'lg-pw2'].forEach((id) => $(id).addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (id === 'lg-pw' && mode === 'setup') $('lg-pw2').focus(); else submit();
}));
$('t-out').onclick = logout;
$('cls-tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (!b) return; cls = +b.dataset.c; render(); };
$('q').oninput = () => { query = $('q').value.trim(); render(); };
$('csv').onclick = downloadCsv;
document.querySelector('#tbl thead').onclick = (e) => {
  const th = e.target.closest('th'); if (!th) return;
  const k = th.dataset.k;
  if (sortKey === k) sortDir = -sortDir;
  else { sortKey = k; sortDir = (k === 'num' || k === 'name' || k === 'weak') ? 1 : -1; }
  renderTable(selection());
};
$('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-key]'); if (tr) openDetail(tr.dataset.key); };
$('d-close').onclick = closeDetail;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeDetail(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal').hidden) closeDetail(); });

// 막대에 마우스를 올리면 자세한 숫자
const tip = $('tip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest && e.target.closest('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = esc(t.dataset.tip).replace(/\n/g, '<br>');
  tip.hidden = false;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  const y = Math.min(e.clientY + 14, window.innerHeight - tip.offsetHeight - 8);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
});

boot();
