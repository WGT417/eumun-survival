/* 음운 서바이벌 — 게임 엔진 */
(function () {
  'use strict';
  var QB = window.QBANK;

  var CONFIG = { school: '천안동중학교', grade: 3, classCount: 10, maxNumber: 40, stageSeconds: 300, bossAt: 240,
                 nameDisplay: 'mask', maxWeapons: 6 };

  var params = new URLSearchParams(location.search);
  var SIM = params.has('sim');
  var ALL = params.has('all');

  /* ───────── 난수 ───────── */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var R = SIM ? mulberry32((+params.get('seed')) || 12345) : Math.random;
  function rand(a, b) { return a + (b - a) * R(); }
  function ri(n) { return Math.floor(R() * n); }
  function pickOne(a) { return a[ri(a.length)]; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  var esc = QB.esc;

  /* ───────── 저장소: 이 기기(localStorage)에 먼저 저장하고, 서버(Firebase)에 올린다 ─────────
   * 인터넷이 안 되면 이 기기에만 저장해 두었다가(dirty), 다음 로그인·다음 판에 올린다. */
  var Store = (function () {
    var KEY = 'eumun-survival-v1', mem = null;
    var FBP = (!SIM && window.EumunFBReady) ? window.EumunFBReady : Promise.resolve(null);
    var online = false;
    function keyOf(c, n) { return c + '-' + n; }
    function fresh(c, n, name) {
      return { cls: c, num: n, name: name, plays: 0, totalCorrect: 0, totalAnswered: 0, conquered: 0,
               best: 0, bestStage: 0, stageBest: {}, cleared: {}, wrong: {}, rules: {}, seen: {}, runs: [], created: Date.now() };
    }
    // 서버에서 받은 기록 정리: 빈 칸 채우고, 숫자 키 객체가 배열로 바뀐 것을 되돌림
    function norm(u) {
      ['stageBest', 'cleared', 'wrong', 'rules', 'seen'].forEach(function (k) {
        var v = u[k];
        if (!v) { u[k] = {}; return; }
        if (Array.isArray(v)) { var o = {}; v.forEach(function (x, i) { if (x != null) o[i] = x; }); u[k] = o; }
      });
      if (!Array.isArray(u.runs)) u.runs = u.runs ? Object.keys(u.runs).sort(function (a, b) { return a - b; }).map(function (k) { return u.runs[k]; }) : [];
      u.runs = u.runs.filter(Boolean);
      ['plays', 'totalCorrect', 'totalAnswered', 'conquered', 'best', 'bestStage'].forEach(function (k) { u[k] = u[k] || 0; });
      return u;
    }
    function hide(n) { return n.length <= 2 ? n[0] + '*' : n[0] + '*'.repeat(n.length - 2) + n[n.length - 1]; }
    function boardOf(u) {
      return { n: hide(u.name), c: u.cls, num: u.num, best: u.best, bs: u.bestStage || 0,
               tc: u.totalCorrect, cq: u.conquered, at: u.lastPlay || Date.now() };
    }
    // 서버에 올리기. 실패하면 dirty로 표시해 두고 다음에 다시 올린다.
    // 다른 기기에서 더 많이 한 기록이 서버에 있으면 덮어쓰지 않고 서버 기록을 받아 온다.
    // up: 서버에 올라간 적 있음. 올라갔던 기록이 서버에서 사라졌으면 선생님이 지운 것이므로 다시 올리지 않는다(removed).
    function push(u) {
      var key = keyOf(u.cls, u.num);
      if (u.removed) return Promise.resolve(false);
      return FBP.then(function (fb) {
        if (!fb) throw new Error('offline');
        return fb.claim(key, u.name).then(function () { return fb.load(key); }).then(function (remote) {
          if (remote && (remote.plays || 0) > u.plays) { var r = load().users[key] = norm(remote); r.up = true; return; }
          if (!remote && u.up) { u.removed = true; return; }
          if (remote && (remote.plays || 0) === u.plays && !u.dirty) return;   // 이미 같은 기록이 올라가 있음
          var data = JSON.parse(JSON.stringify(u)); delete data.dirty; delete data.up; delete data.removed;
          return fb.save(key, u.name, data, boardOf(u)).then(function () { u.up = true; });
        });
      }).then(function () { u.dirty = false; online = true; save(); return true; },
              function () { u.dirty = true; online = false; save(); return false; });
    }
    function load() {
      if (mem) return mem;
      if (!SIM) { try { mem = JSON.parse(localStorage.getItem(KEY)); } catch (e) { mem = null; } }
      if (!mem || !mem.users) mem = { users: {}, cur: null, opts: {} };
      if (!mem.opts) mem.opts = {};
      return mem;
    }
    function save() { if (SIM) return; try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* 저장 불가: 메모리로만 */ } }
    function cur() { var d = load(); return d.cur && d.users[d.cur] || null; }
    return {
      login: function (c, n, name) {
        var d = load(), key = keyOf(c, n), u = d.users[key];
        var taken = new Error(c + '반 ' + n + '번은 이미 다른 이름으로 등록되어 있어요. 선생님께 말씀하세요.');
        if (u && u.removed) { delete d.users[key]; u = null; }
        // 이 기기에 같은 번호가 다른 이름으로 남아 있음: 서버가 새 이름을 받아 주면(선생님이 번호를 비운 경우 등) 남은 것은 버린다
        var mismatch = !!(u && u.name !== name);
        var hasFb = false;
        return FBP.then(function (fb) {
          if (!fb) return null;
          hasFb = true;
          return fb.claim(key, name).then(function () { return fb.load(key); });
        }).then(function (remote) {
          online = hasFb;
          if (mismatch) {
            if (!hasFb) throw taken;
            delete d.users[key]; u = null;
          }
          if (remote) {
            remote = norm(remote);
            // 서버 기록이 더 많이 했거나 같으면 서버 것을 쓴다
            if (!u || remote.plays >= (u.plays || 0)) { u = d.users[key] = remote; u.dirty = false; }
            u.up = true;
          } else if (hasFb && u && u.up) {
            // 서버에 올렸던 기록이 없어짐 = 선생님이 지움. 처음부터 새로 시작한다
            delete d.users[key]; u = null;
          }
          if (!u) u = d.users[key] = fresh(c, n, name);
          d.cur = key; save();
          if (hasFb && (u.dirty || (u.plays > 0 && (!remote || u.plays > remote.plays)))) push(u);
          return u;
        }, function (e) {
          if (e && e.code === 'name') throw taken;
          // 인터넷 문제: 이 기기에만 저장하고 계속한다
          online = false;
          if (mismatch) throw taken;
          if (!u) u = d.users[key] = fresh(c, n, name);
          d.cur = key; save();
          return u;
        });
      },
      has: function (c, n) { return !!load().users[keyOf(c, n)]; },
      // 선생님이 지운 기록이면 이 기기에서도 지우고 true
      dropIfRemoved: function () {
        var d = load(), u = cur();
        if (!u || !u.removed) return false;
        delete d.users[d.cur]; d.cur = null; delete d.opts.lastLogin; save();
        return true;
      },
      current: cur,
      isOnline: function () { return online; },
      // 새로고침으로 바로 메뉴에 들어온 경우: 못 올린 기록이 있으면 올리고, 서버 기록이 지워졌는지도 확인한다
      sync: function () { var u = cur(); return u && (u.dirty || u.up) ? push(u) : Promise.resolve(true); },
      logout: function () { var d = load(); d.cur = null; save(); return Promise.resolve(); },
      saveRun: function (run) {
        var u = cur();
        if (!u) return Promise.resolve({});
        u.plays++;
        var correct = 0, conqueredNow = 0;
        u.rules = u.rules || {};
        // 최근에 본 단어 기억(다음 판에서 덜 나오게). 4판보다 오래된 것은 지운다.
        var seen = u.seen = u.seen || {};
        run.answers.forEach(function (a) { seen[QB.keyOf(a.id)] = u.plays; });
        Object.keys(seen).forEach(function (k) { if (u.plays - seen[k] >= 4) delete seen[k]; });
        run.answers.forEach(function (a) {
          QB.rulesOf(a.id).forEach(function (r) { var m = u.rules[r] || [0, 0]; if (a.ok) m[0]++; m[1]++; u.rules[r] = m; });
          if (a.ok) {
            correct++;
            if (u.wrong[a.id]) { delete u.wrong[a.id]; u.conquered++; conqueredNow++; }
          } else {
            u.wrong[a.id] = (u.wrong[a.id] || 0) + 1;
          }
        });
        u.totalCorrect += correct; u.totalAnswered += run.answers.length;
        var newBest = run.score > u.best;
        if (newBest) { u.best = run.score; u.bestStage = run.stage; }
        var sb = u.stageBest[run.stage] || 0, stageBest = run.score > sb;
        if (stageBest) u.stageBest[run.stage] = run.score;
        if (run.cleared) u.cleared[run.stage] = (u.cleared[run.stage] || 0) + 1;
        u.runs.unshift({ at: Date.now(), stage: run.stage, score: run.score, time: run.time, cleared: run.cleared,
                         correct: correct, answered: run.answers.length, kills: run.kills, maxCombo: run.maxCombo });
        if (u.runs.length > 20) u.runs.length = 20;
        u.lastPlay = Date.now();
        save();
        push(u);   // 결과 화면을 기다리게 하지 않도록 서버 저장은 뒤에서
        return Promise.resolve({ conqueredNow: conqueredNow, newBest: newBest, stageBest: stageBest });
      },
      // 순위: 서버 순위표(board)를 쓰고, 안 되면 이 기기 기록으로. cls를 주면 그 반만.
      leaderboard: function (kind, cls) {
        function val(best, tc, cq) { return kind === 'best' ? best : kind === 'correct' ? tc : cq; }
        function finish(arr) {
          arr = arr.filter(function (x) { return x.value > 0 && (!cls || x.cls === cls); });
          arr.sort(function (a, b) { return b.value - a.value; });
          return arr.slice(0, 50);
        }
        function local() {
          var d = load();
          return Object.keys(d.users).map(function (k) {
            var u = d.users[k];
            return { key: k, cls: u.cls, num: u.num, name: u.name, stage: u.bestStage, value: val(u.best, u.totalCorrect, u.conquered) };
          });
        }
        return FBP.then(function (fb) {
          if (!fb) throw new Error('offline');
          return fb.board();
        }).then(function (b) {
          online = true;
          return finish(Object.keys(b).map(function (k) {
            var x = b[k];
            return { key: k, cls: x.c, num: x.num, name: x.n, stage: x.bs, value: val(x.best, x.tc || 0, x.cq || 0) };
          }));
        }, function () { online = false; return finish(local()); });
      },
      curKey: function () { return load().cur; },
      opt: function (k, v) { var d = load(); if (v === undefined) return d.opts[k]; d.opts[k] = v; save(); }
    };
  })();

  function maskName(n) {
    if (CONFIG.nameDisplay !== 'mask' || n.length < 2) return n;
    if (n.length === 2) return n[0] + '*';
    return n[0] + '*'.repeat(n.length - 2) + n[n.length - 1];
  }

  /* ───────── 소리 ───────── */
  var Snd = {
    on: true, ctx: null, lastGem: 0,
    tone: function (f, d, type, vol, when) {
      var c = this.ctx, t = c.currentTime + (when || 0);
      var o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(vol || 0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + 0.02);
    },
    play: function (k) {
      if (!this.on || SIM) return;
      try {
        if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (this.ctx.state === 'suspended') this.ctx.resume();
        if (k === 'gem') { var n = performance.now(); if (n - this.lastGem < 70) return; this.lastGem = n; this.tone(1300, 0.05, 'sine', 0.025); }
        else if (k === 'ok') { this.tone(660, 0.12, 'triangle', 0.1); this.tone(990, 0.22, 'triangle', 0.1, 0.1); }
        else if (k === 'no') { this.tone(200, 0.28, 'sawtooth', 0.05); }
        else if (k === 'lv') { this.tone(520, 0.1, 'square', 0.04); this.tone(780, 0.14, 'square', 0.04, 0.08); }
        else if (k === 'hurt') { this.tone(140, 0.12, 'square', 0.05); }
        else if (k === 'boss') { this.tone(110, 0.5, 'sawtooth', 0.07); this.tone(82, 0.6, 'sawtooth', 0.06, 0.25); }
        else if (k === 'up') { this.tone(880, 0.08, 'triangle', 0.07); this.tone(1320, 0.14, 'triangle', 0.07, 0.07); }
        else if (k === 'clear') { [523, 659, 784, 1047].forEach(function (f, i) { Snd.tone(f, 0.25, 'triangle', 0.09, i * 0.12); }); }
      } catch (e) { /* 소리 없이 진행 */ }
    }
  };

  /* ───────── 무기·패시브 정의 ───────── */
  var WEAPONS = {
    hammer: { name: '끝소리 망치', color: '#f4a261', icon: 'ㄷ', rule: 'end', fact: '받침 소리는 ㄱㄴㄷㄹㅁㅂㅇ 7개뿐!',
              desc: ['바라보는 쪽을 크게 내려친다', '공격력·범위 증가', '뒤쪽도 함께 내려친다', '범위 크게 증가', '공격 속도 증가'] },
    aura:   { name: '비음화 오라', color: '#2ec4b6', icon: 'ㅇ', rule: 'nasal', fact: 'ㄱㄷㅂ + ㄴㅁ → [ㅇㄴㅁ]',
              desc: ['주변 적에게 계속 피해 + 느리게', '범위·피해 증가', '범위·피해 증가', '범위·피해 증가', '범위·피해 크게 증가'] },
    chain:  { name: '유음화 사슬', color: '#ffd166', icon: 'ㄹ', rule: 'liquid', fact: 'ㄴ + ㄹ → [ㄹㄹ] 번져 나간다',
              desc: ['가까운 적부터 번개처럼 옮겨 친다', '한 번 더 옮겨 간다', '한 번 더 옮겨 간다', '한 번 더 옮겨 간다', '한 번 더 + 피해 증가'] },
    beam:   { name: '구개음화 광선', color: '#ff6b6b', icon: 'ㅈ', rule: 'palatal', fact: 'ㄷ·ㅌ + ㅣ → [ㅈ·ㅊ]',
              desc: ['가장 가까운 적 쪽으로 관통 광선', '굵기·피해 증가', '굵기·피해 증가', '반대쪽으로도 발사', '굵기·피해 크게 증가'] },
    bullet: { name: '된소리 탄환', color: '#a78bfa', icon: 'ㄲ', rule: 'tense', fact: 'ㄱㄷㅂㅅㅈ → [ㄲㄸㅃㅆㅉ]',
              desc: ['가까운 적에게 된소리 탄환 발사', '한 발 더', '피해·속도 증가', '한 발 더', '관통 +1'] },
    blast:  { name: '거센소리 폭발', color: '#ff4d8d', icon: 'ㅋ', rule: 'aspir', fact: 'ㄱㄷㅂㅈ + ㅎ → [ㅋㅌㅍㅊ]',
              desc: ['화면 속 적 위치에 폭발', '범위·피해 증가', '폭발 1개 추가', '범위·피해 증가', '폭발 1개 추가'] },
    blade:  { name: '탈락 칼날', color: '#4cc9f0', icon: '✂', rule: 'cluster', fact: '겹받침은 하나만! 값[갑]',
              desc: ['몸 주위를 도는 칼날', '칼날 +1', '칼날 +1', '칼날 +1', '칼날 +1'] },
    drone:  { name: '첨가 분신', color: '#06d6a0', icon: 'ㄴ', rule: 'nadd', fact: '솜+이불 → [솜니불] ㄴ이 생긴다',
              desc: ['따라다니며 ‘ㄴ’을 쏘는 분신', '발사 빨라짐·피해 증가', '분신 +1', '발사 빨라짐·피해 증가', '분신 +1'] }
  };
  var PASSIVES = {
    armor:    { name: '받침 갑옷', color: '#e9c46a', icon: '甲', desc: '최대 체력 +20, 그만큼 회복' },
    boots:    { name: '연음 신발', color: '#90e0ef', icon: '→', desc: '이동 속도 +8%' },
    magnet:   { name: '자석 ㅇ', color: '#bdb2ff', icon: 'ㅇ', desc: '보석 줍는 범위 +30%' },
    rulebook: { name: '표준 발음법', color: '#ffadad', icon: '法', desc: '모든 무기 대기 시간 -7%' },
    dict:     { name: '사전 찾기 습관', color: '#caffbf', icon: '典', desc: '경험치 +10%' }
  };

  /* ───────── 화면 크기 ───────── */
  var cv = document.getElementById('cv'), ctx = cv.getContext('2d');
  var VW = 1280, VH = 720, DPR = 1, Z = 1;
  function resize() {
    if (SIM) { VW = 1280; VH = 720; Z = 1; return; }
    VW = window.innerWidth; VH = window.innerHeight;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    Z = clamp(Math.min(VW, VH) / 700, 0.55, 1.3);
    cv.width = Math.round(VW * DPR); cv.height = Math.round(VH * DPR);
  }

  /* ───────── 게임 상태 ───────── */
  var G = null;
  var hooks = {};   // 화면(UI) 또는 시뮬레이터가 채워 넣는 콜백

  function stageMul(s) { return 0.85 + 0.05 * (s - 1); }
  function need(L) { return 8 + 10 * (L - 1); }

  function newRun(stage, user) {
    var g = {
      stage: stage, t: 0, mode: 'play', over: false,
      p: { x: 0, y: 0, r: 15, hp: 100, maxhp: 100, speed: 150, inv: 0, fx: 1, fy: 0, hurtT: 0 },
      enemies: [], projs: [], gems: [], fx: [], texts: [], blasts: [], heals: [],
      w: { hammer: { lv: 1, cd: 0.5 } }, pas: {},
      xp: 0, lv: 1, pending: 0,
      score: 0, combo: 0, mult: 1, maxCombo: 0, kills: 0,
      answers: [], used: {}, wrongBook: (user && user.wrong) ? Object.assign({}, user.wrong) : {},
      mastery: (user && user.rules) ? user.rules : null, seen: (user && user.seen) || null, plays: (user && user.plays) || 0, tier: 0, chests: [], chestQ: 0, chestLeft: 0, chestGot: [],
      st: { dmg: [0, 0, 0, 0, 0], hpSp: [0, 0, 0, 0, 0], pow: [], ttk: [] },
      spawnAcc: 0, nextElite: 25, rings: [60, 150, 210], boss: null, bossSpawned: false, bossDown: false, bossQ: false,
      q: null, upOpts: null, cleared: false, auraT: 0, bladeA: 0, droneA: 0, drones: [],
      maxEnemies: 0, shake: 0, flash: 0, xpTotal: 0
    };
    return g;
  }

  function lvOf(k) { return G.w[k] ? G.w[k].lv : 0; }
  function pas(k) { return G.pas[k] || 0; }
  function cdMul() { return Math.max(0.5, 1 - 0.07 * pas('rulebook')); }
  function pickupR() { return 100 * (1 + 0.3 * pas('magnet')); }

  /* ───────── 공간 해시 ───────── */
  var CELL = 64, hash = new Map();
  function hk(cx, cy) { return (cx + 32768) * 65536 + (cy + 32768); }
  function buildHash() {
    hash.clear();
    var es = G.enemies;
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      if (e.dead) continue;
      var k = hk(Math.floor(e.x / CELL), Math.floor(e.y / CELL));
      var a = hash.get(k);
      if (!a) { a = []; hash.set(k, a); }
      a.push(e);
    }
  }
  function query(x, y, r, cb) {
    var x0 = Math.floor((x - r - 44) / CELL), x1 = Math.floor((x + r + 44) / CELL);
    var y0 = Math.floor((y - r - 44) / CELL), y1 = Math.floor((y + r + 44) / CELL);
    for (var cx = x0; cx <= x1; cx++) for (var cy = y0; cy <= y1; cy++) {
      var a = hash.get(hk(cx, cy));
      if (!a) continue;
      for (var i = 0; i < a.length; i++) if (!a[i].dead) cb(a[i]);
    }
  }
  function nearest(x, y, maxR, exclude) {
    var best = null, bd = maxR * maxR;
    query(x, y, maxR, function (e) {
      if (exclude && exclude.has(e)) return;
      var dx = e.x - x, dy = e.y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = e; }
    });
    return best;
  }

  /* ───────── 적 ───────── */
  // 시간이 지나면 자음이 예사소리 → 거센소리 → 된소리 → 겹받침으로 강해진다.
  // 단계가 바뀔 때마다 체력이 크게 뛰므로, 무기를 강화하지 않으면 잡을 수 없다.
  var TIERS = [
    { t: 0,   name: '예사소리', jamo: 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅎ', hp: 12,  col: ['#3d4a75', '#8fa3d9'] },
    { t: 75,  name: '거센소리', jamo: 'ㅋㅌㅍㅊ',             hp: 40,  col: ['#6b3410', '#f4a261'] },
    { t: 150, name: '된소리',   jamo: 'ㄲㄸㅃㅆㅉ',           hp: 85,  col: ['#3f2a6b', '#b197fc'] },
    { t: 225, name: '겹받침',   jamo: 'ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ', hp: 160, col: ['#5c1a1a', '#ff6b6b'] }
  ];
  var TIER_GROW = 0.006;
  var TIER_SPD = [60, 75, 90, 104];   // 플레이어 기본 속도 150: 빠른 자음(×1.4)은 3단계부터 플레이어보다 빠르다   // 단계 안에서 1초마다 +0.6%
  function tierAt(t) { for (var i = TIERS.length - 1; i >= 0; i--) if (t >= TIERS[i].t) return i; return 0; }
  function normalHp(t, stage) {
    var k = tierAt(t), T = TIERS[k];
    return T.hp * (1 + TIER_GROW * (t - T.t)) * stageMul(stage);
  }
  function spawnDist() { return Math.hypot(VW, VH) / 2 / Z + 40; }
  function makeEnemy(type, x, y) {
    var t = G.t, sm = stageMul(G.stage);
    var tier = tierAt(t), T = TIERS[tier];
    var e = { x: x, y: y, type: type, dead: false, hitT: 0, slowT: 0, kx: 0, ky: 0, weak: null, tier: tier, born: t,
              label: T.jamo[ri(T.jamo.length)], bladeHit: 0 };
    var baseHp = normalHp(t, G.stage), baseSp = Math.min(120, TIER_SPD[tier] + 0.03 * (t - T.t) + 1.5 * (G.stage - 1));
    var dm = 1 + 0.25 * tier;
    if (type === 'n') { e.hp = baseHp; e.spd = baseSp; e.r = 12; e.dmg = Math.round(7 * dm); }
    else if (type === 'f') { e.hp = baseHp * 0.6; e.spd = Math.min(165, baseSp * (tier >= 2 ? 1.6 : 1.4)); e.r = 10; e.dmg = Math.round(6 * dm); }
    else if (type === 't') { e.hp = baseHp * 3.2; e.spd = baseSp * 0.75; e.r = 17; e.dmg = Math.round(12 * dm); }
    e.maxhp = e.hp;
    if (G.st) G.st.hpSp[Math.min(4, Math.floor(t / 60))] += e.hp;
    return e;
  }
  function spawnEnemy() {
    var a = R() * Math.PI * 2, d = spawnDist();
    // 도망치기만 하지 못하게: 움직이는 쪽 앞에서 더 많이 나타난다
    if (G.p.moving && R() < 0.5) a = Math.atan2(G.p.fy, G.p.fx) + rand(-1.1, 1.1);
    var type = 'n', x = R();
    if (G.t > 130 && x < 0.15) type = 't';
    else if (G.t > 70 && x < (G.t > 150 ? 0.50 : 0.40)) type = 'f';
    G.enemies.push(makeEnemy(type, G.p.x + Math.cos(a) * d, G.p.y + Math.sin(a) * d));
  }
  // 적이 꽉 찼을 때: 뒤에서 따라오는 가장 먼 적을 새 단계 자음으로 바꿔 앞쪽에 다시 놓는다
  function recycleEnemy() {
    var far = null, fd = 0, P = G.p;
    for (var i = 0; i < G.enemies.length; i++) {
      var e = G.enemies[i];
      if (e.dead || e.type === 'e' || e.type === 'b') continue;
      var d = (e.x - P.x) * (e.x - P.x) + (e.y - P.y) * (e.y - P.y);
      if (d > fd) { fd = d; far = e; }
    }
    if (!far || fd < 250 * 250) return;
    far.dead = true;
    spawnEnemy();
  }
  function spawnRing() {
    var n = 22 + 4 * G.stage, rr = Math.min(spawnDist() - 30, 430), gap = ri(n);
    for (var i = 0; i < n; i++) {
      if ((i - gap + n) % n < 4) continue;   // 빠져나갈 틈 4칸
      var a = i / n * Math.PI * 2, e = makeEnemy('n', G.p.x + Math.cos(a) * rr, G.p.y + Math.sin(a) * rr);
      e.hp *= 0.5; e.maxhp = e.hp;
      G.enemies.push(e);
    }
    banner('포위 공격! 빈틈으로 빠져나가세요', 'info');
  }
  function spawnElite() {
    var pool = QB.elitePool(G.stage), it = pickOne(pool);
    var a = R() * Math.PI * 2, d = spawnDist();
    var sm = stageMul(G.stage);
    var e = { x: G.p.x + Math.cos(a) * d, y: G.p.y + Math.sin(a) * d, type: 'e', dead: false, hitT: 0, slowT: 0, kx: 0, ky: 0,
              r: 22, hp: normalHp(G.t, G.stage) * 12 + 120 * sm, spd: 62, dmg: Math.round(14 * (1 + 0.3 * tierAt(G.t))), weak: [it.weapon], word: it.word, pron: it.pron, rule: it.rule,
              label: it.word, bladeHit: 0 };
    e.maxhp = e.hp;
    G.enemies.push(e);
    banner('강적 ‘' + it.word + '’ 등장! 약점: ' + WEAPONS[it.weapon].name, '');
  }
  function spawnBoss() {
    var b = QB.boss(G.stage), a = R() * Math.PI * 2, d = spawnDist();
    var e = { x: G.p.x + Math.cos(a) * d, y: G.p.y + Math.sin(a) * d, type: 'b', dead: false, hitT: 0, slowT: 0, kx: 0, ky: 0,
              r: 40, hp: normalHp(G.t, G.stage) * 32, spd: 50, dmg: 30, weak: b.weak, word: b.word, pron: b.pron, qid: b.qid,
              label: b.word, bladeHit: 0 };
    e.maxhp = e.hp;
    G.enemies.push(e); G.boss = e; G.bossSpawned = true;
    banner('보스 ‘' + b.word + '’ 등장! 약점: ' + b.weak.map(function (w) { return WEAPONS[w].name; }).join(', '), '');
    Snd.play('boss');
  }

  /* ───────── 피해·처치 ───────── */
  var PTS = { n: 10, f: 12, t: 30, e: 150, b: 1500 };
  var GEMV = { n: 1, f: 1, t: 3, e: 12, b: 30 };
  function addText(x, y, s, color, size, life) {
    if (SIM) return;
    if (G.texts.length > 70) G.texts.shift();
    G.texts.push({ x: x, y: y, s: s, c: color || '#fff', z: size || 14, t: 0, life: life || 0.6 });
  }
  function hit(e, dmg, wk, kb) {
    if (e.dead) return;
    var d = dmg;
    if (e.weak) {
      if (e.weak.indexOf(wk) >= 0) {
        d *= 2.5;
        if (!e.weakT || G.t - e.weakT > 0.6) { e.weakT = G.t; addText(e.x, e.y - e.r - 14, '약점!', '#ffd166', 16, 0.7); }
      } else d *= (e.type === 'b' ? 0.5 : 0.6);
    }
    if (G.st) G.st.dmg[Math.min(4, Math.floor(G.t / 60))] += Math.min(d, Math.max(0, e.hp));
    e.hp -= d; e.hitT = 0.08;
    if (kb && e.type !== 'b') {
      var dx = e.x - G.p.x, dy = e.y - G.p.y, l = Math.hypot(dx, dy) || 1;
      var k = e.type === 'e' ? kb * 0.3 : kb;
      e.kx += dx / l * k; e.ky += dy / l * k;
    }
    if (e.type === 'e' || e.type === 'b' || R() < 0.35) addText(e.x + rand(-6, 6), e.y - e.r, String(Math.round(d)), '#fff', e.type === 'b' ? 16 : 13, 0.5);
    if (e.hp <= 0) kill(e);
  }
  function kill(e) {
    e.dead = true; G.kills++;
    G.score += Math.round(PTS[e.type] * G.mult);
    dropGem(e.x, e.y, GEMV[e.type]);
    G.xp += GEMV[e.type] * 0.5 * (1 + 0.1 * pas('dict'));   // 처치만 해도 경험치 절반은 바로 들어옴
    if ((e.type === 't' && R() < 0.04) || R() < 0.002) G.heals.push({ x: e.x, y: e.y });
    if (e.type === 'e') {
      if (R() < 0.35) G.heals.push({ x: e.x + 10, y: e.y });
      addText(e.x, e.y - 30, e.word + ' → [' + e.pron + ']', '#ffd166', 18, 1.6);
      G.chests.push({ x: e.x, y: e.y, mag: false });   // 강적은 받침 상자를 떨어뜨린다
      G.gems.forEach(function (g) { g.mag = true; });   // 강적 처치 보상: 보석 모두 끌어오기
    }
    if (e.type === 'b') {
      G.bossDown = true; G.bossQ = true; G.boss = null;
      addText(e.x, e.y - 50, '보스 격파! +' + Math.round(1500 * G.mult), '#ffd166', 24, 2);
      for (var i = 0; i < 6; i++) dropGem(e.x + rand(-40, 40), e.y + rand(-40, 40), 8);
    }
  }
  function dropGem(x, y, v) {
    if (G.gems.length > 320) {
      var g = G.gems[ri(G.gems.length)];
      g.v += v; return;
    }
    G.gems.push({ x: x, y: y, v: v, mag: false });
  }

  /* ───────── 무기 ───────── */
  function facing() { return Math.atan2(G.p.fy, G.p.fx); }
  function angDiff(a, b) { var d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); }
  function segDist(px, py, x0, y0, dx, dy, L) {
    var t = ((px - x0) * dx + (py - y0) * dy);
    t = clamp(t, 0, L);
    var cx = x0 + dx * t, cy = y0 + dy * t;
    return Math.hypot(px - cx, py - cy);
  }
  function inView(e) {
    var hw = VW / 2 / Z, hh = VH / 2 / Z;
    return Math.abs(e.x - G.p.x) < hw - 10 && Math.abs(e.y - G.p.y) < hh - 10;
  }

  var FIRE = {
    hammer: function (lv) {
      var P = G.p, range = 78 + 9 * lv + (lv >= 4 ? 14 : 0), dmg = 14 + 5 * lv;
      var tg = nearest(P.x, P.y, range + 40);   // 가까운 적이 있으면 그쪽을 자동 조준
      var dirs = [tg ? Math.atan2(tg.y - P.y, tg.x - P.x) : facing()];
      if (lv >= 3) dirs.push(dirs[0] + Math.PI);
      dirs.forEach(function (a) {
        G.fx.push({ k: 'arc', a: a, r: range, t: 0, dur: 0.2, c: WEAPONS.hammer.color });
        query(P.x, P.y, range, function (e) {
          var dx = e.x - P.x, dy = e.y - P.y, d = Math.hypot(dx, dy);
          if (d > range + e.r) return;
          if (d > e.r + P.r && angDiff(Math.atan2(dy, dx), a) > 1.15) return;
          hit(e, dmg, 'hammer', 10);
        });
      });
      return (1.25 - (lv >= 5 ? 0.25 : 0));
    },
    chain: function (lv) {
      var P = G.p, dmg = 16 + 6 * lv + (lv >= 5 ? 6 : 0), jumps = 1 + lv;
      var e = nearest(P.x, P.y, 320);
      if (!e) return 0.3;
      var hitSet = new Set(), pts = [[P.x, P.y]], cur = e;
      for (var i = 0; i <= jumps && cur; i++) {
        hitSet.add(cur); pts.push([cur.x, cur.y]);
        var cx = cur.x, cy = cur.y;
        hit(cur, dmg, 'chain', 4);
        cur = nearest(cx, cy, 150, hitSet);
      }
      G.fx.push({ k: 'bolt', pts: pts, t: 0, dur: 0.18, c: WEAPONS.chain.color });
      return 1.7 - 0.1 * lv;
    },
    beam: function (lv) {
      var P = G.p, dmg = 24 + 9 * lv, w = 14 + 4 * lv + (lv >= 5 ? 8 : 0), L = 470;
      var e = nearest(P.x, P.y, 500), a = e ? Math.atan2(e.y - P.y, e.x - P.x) : facing();
      var dirs = [a];
      if (lv >= 4) dirs.push(a + Math.PI);
      dirs.forEach(function (ang) {
        var dx = Math.cos(ang), dy = Math.sin(ang);
        G.fx.push({ k: 'beam', x: P.x, y: P.y, a: ang, L: L, w: w, t: 0, dur: 0.25, c: WEAPONS.beam.color });
        query(P.x + dx * L / 2, P.y + dy * L / 2, L / 2 + w, function (en) {
          if (segDist(en.x, en.y, P.x, P.y, dx, dy, L) < w / 2 + en.r) hit(en, dmg, 'beam', 6);
        });
      });
      return 2.3 - 0.15 * lv;
    },
    bullet: function (lv) {
      var P = G.p, n = 1 + (lv >= 2 ? 1 : 0) + (lv >= 4 ? 1 : 0), dmg = 11 + 4 * lv, spd = 440 + (lv >= 3 ? 60 : 0);
      var e = nearest(P.x, P.y, 420), a = e ? Math.atan2(e.y - P.y, e.x - P.x) : facing();
      for (var i = 0; i < n; i++) {
        var aa = a + (i - (n - 1) / 2) * 0.16;
        G.projs.push({ x: P.x, y: P.y, vx: Math.cos(aa) * spd, vy: Math.sin(aa) * spd, dmg: dmg, wk: 'bullet', hits: 2 + (lv >= 5 ? 1 : 0),
                       life: 1.1, r: 7, label: 'ㄲㄸㅃㅆㅉ'[ri(5)], c: WEAPONS.bullet.color, hit: null });
      }
      return 0.85 - 0.06 * lv;
    },
    blast: function (lv) {
      var n = 1 + (lv >= 3 ? 1 : 0) + (lv >= 5 ? 1 : 0), R0 = 55 + 10 * lv, dmg = 28 + 10 * lv;
      var cands = G.enemies.filter(function (e) { return !e.dead && inView(e); });
      if (!cands.length) return 0.4;
      for (var i = 0; i < n; i++) {
        var e = pickOne(cands);
        G.blasts.push({ x: e.x, y: e.y, r: R0, dmg: dmg, t: 0, delay: 0.35, label: 'ㅋㅌㅍㅊ'[ri(4)] });
      }
      return 2.6 - 0.15 * lv;
    },
    drone: function () { return 999; }
  };

  function updateWeapons(dt) {
    var P = G.p, cm = cdMul();
    Object.keys(G.w).forEach(function (k) {
      var w = G.w[k];
      if (FIRE[k] && k !== 'drone') {
        w.cd -= dt;
        if (w.cd <= 0) w.cd = FIRE[k](w.lv) * cm;
      }
    });
    // 비음화 오라
    var al = lvOf('aura');
    if (al) {
      var AR = 55 + 12 * al + (al >= 5 ? 10 : 0);
      G.auraT -= dt;
      var tick = G.auraT <= 0;
      if (tick) G.auraT = 0.3;
      query(P.x, P.y, AR, function (e) {
        var d = Math.hypot(e.x - P.x, e.y - P.y);
        if (d < AR + e.r) { e.slowT = 0.35; if (tick) hit(e, 4 + 2.2 * al, 'aura', 0); }
      });
    }
    // 탈락 칼날
    var bl = lvOf('blade');
    if (bl) {
      var n = 1 + bl, BR = 70 + 4 * bl, bd = 10 + 3 * bl;
      G.bladeA += dt * 3.0;
      for (var i = 0; i < n; i++) {
        var a = G.bladeA + i / n * Math.PI * 2, bx = P.x + Math.cos(a) * BR, by = P.y + Math.sin(a) * BR;
        query(bx, by, 16, function (e) {
          if (G.t < e.bladeHit) return;
          if (Math.hypot(e.x - bx, e.y - by) < 16 + e.r) { e.bladeHit = G.t + 0.4; hit(e, bd, 'blade', 8); }
        });
      }
    }
    // 첨가 분신
    var dl = lvOf('drone');
    if (dl) {
      var cnt = 1 + (dl >= 3 ? 1 : 0) + (dl >= 5 ? 1 : 0), per = (1.15 - 0.08 * dl) * cm;
      while (G.drones.length < cnt) G.drones.push({ cd: 0.3 * G.drones.length });
      G.droneA += dt * 1.5;
      G.drones.forEach(function (d, j) {
        var a = G.droneA + j / cnt * Math.PI * 2;
        d.x = P.x + Math.cos(a) * 46; d.y = P.y + Math.sin(a) * 46;
        d.cd -= dt;
        if (d.cd <= 0) {
          var e = nearest(d.x, d.y, 330);
          if (e) {
            var an = Math.atan2(e.y - d.y, e.x - d.x);
            G.projs.push({ x: d.x, y: d.y, vx: Math.cos(an) * 380, vy: Math.sin(an) * 380, dmg: 10 + 3 * dl, wk: 'drone', hits: 1,
                           life: 1.0, r: 7, label: 'ㄴ', c: WEAPONS.drone.color, hit: null });
            d.cd = per;
          } else d.cd = 0.2;
        }
      });
    }
  }

  /* ───────── 한 프레임 진행 ───────── */
  var input = { x: 0, y: 0 };
  function step(dt) {
    var P = G.p;
    G.t += dt;

    // 이동
    var mx = input.x, my = input.y;
    if (SIM) { var bd = botDir(); mx = bd[0]; my = bd[1]; }
    var ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; ml = 1; }
    var sp = P.speed * (1 + 0.08 * pas('boots'));
    P.x += mx * sp * dt; P.y += my * sp * dt;
    P.moving = ml > 0.15;
    if (P.moving) { P.fx = mx / ml; P.fy = my / ml; }
    P.inv = Math.max(0, P.inv - dt); P.hurtT = Math.max(0, P.hurtT - dt);

    // 소환
    var rate = (1.3 + G.t / 40) * (1 + 0.04 * (G.stage - 1));
    G.spawnAcc += rate * dt;
    while (G.spawnAcc >= 1) { G.spawnAcc -= 1; if (G.enemies.length < 300) spawnEnemy(); else recycleEnemy(); }
    if (G.rings.length && G.t >= G.rings[0]) { G.rings.shift(); spawnRing(); }
    if (G.t >= G.nextElite && G.t < CONFIG.bossAt) { G.nextElite += 27; spawnElite(); }
    var tk = tierAt(G.t);
    if (tk !== G.tier) { G.tier = tk; banner('자음이 ' + TIERS[tk].name + '로 강해졌다! 무기를 강화해야 쓰러뜨릴 수 있어요', ''); }
    if (!G.bossSpawned && G.t >= CONFIG.bossAt) spawnBoss();

    buildHash();

    // 적 이동·밀어내기
    var es = G.enemies, far = spawnDist() * 1.5;
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      if (e.dead) continue;
      var dx = P.x - e.x, dy = P.y - e.y, d = Math.hypot(dx, dy) || 1;
      if (d > far && e.type !== 'b' && e.type !== 'e') {
        var a = Math.atan2(dy, dx) + rand(-0.6, 0.6);
        e.x = P.x + Math.cos(a) * spawnDist(); e.y = P.y + Math.sin(a) * spawnDist();
        continue;
      }
      // 오래 살아남은 자음은 점점 빨라진다(15초 뒤부터, 최대 +50%): 끌고 도망만 다니면 따라잡힌다
      var age = e.born !== undefined ? G.t - e.born - 15 : 0;
      var s = Math.min(165, e.spd * (age > 0 ? 1 + Math.min(0.5, age / 40) : 1)) * (e.slowT > 0 ? 0.6 : 1);
      e.slowT -= dt; e.hitT -= dt;
      var vx = dx / d * s, vy = dy / d * s;
      // 겹침 방지
      if (e.type !== 'b') {
        var cxk = Math.floor(e.x / CELL), cyk = Math.floor(e.y / CELL), arr = hash.get(hk(cxk, cyk));
        if (arr) for (var j = 0; j < arr.length && j < 12; j++) {
          var o = arr[j];
          if (o === e || o.dead) continue;
          var ox = e.x - o.x, oy = e.y - o.y, od = ox * ox + oy * oy, rr = e.r + o.r;
          if (od < rr * rr && od > 0.01) { var odd = Math.sqrt(od); vx += ox / odd * 60; vy += oy / odd * 60; }
        }
      }
      e.x += (vx + e.kx * 10) * dt; e.y += (vy + e.ky * 10) * dt;
      e.kx *= Math.pow(0.0005, dt); e.ky *= Math.pow(0.0005, dt);
      // 접촉 피해
      if (d < e.r + P.r && P.inv <= 0) {
        P.hp -= e.dmg; P.inv = 0.5; P.hurtT = 0.25; G.shake = 0.2;
        addText(P.x, P.y - 26, '-' + e.dmg, '#ff6b6b', 16, 0.6);
        Snd.play('hurt');
      }
    }
    G.maxEnemies = Math.max(G.maxEnemies, es.length);

    updateWeapons(dt);

    // 투사체
    for (i = 0; i < G.projs.length; i++) {
      var pr = G.projs[i];
      pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.life -= dt;
      if (pr.life <= 0 || pr.hits <= 0) continue;
      query(pr.x, pr.y, pr.r, function (en) {
        if (pr.hits <= 0 || (pr.hit && pr.hit.has(en))) return;
        if (Math.hypot(en.x - pr.x, en.y - pr.y) < en.r + pr.r) {
          hit(en, pr.dmg, pr.wk, 6); pr.hits--;
          (pr.hit = pr.hit || new Set()).add(en);
        }
      });
    }
    G.projs = G.projs.filter(function (p) { return p.life > 0 && p.hits > 0; });

    // 거센소리 폭발
    for (i = 0; i < G.blasts.length; i++) {
      var b = G.blasts[i];
      b.t += dt;
      if (!b.done && b.t >= b.delay) {
        b.done = true;
        query(b.x, b.y, b.r, function (en) { if (Math.hypot(en.x - b.x, en.y - b.y) < b.r + en.r) hit(en, b.dmg, 'blast', 12); });
      }
    }
    G.blasts = G.blasts.filter(function (b) { return b.t < b.delay + 0.3; });

    // 보석
    var pr2 = pickupR(), xpMul = 1 + 0.1 * pas('dict');
    for (i = 0; i < G.gems.length; i++) {
      var gm = G.gems[i];
      var gx = P.x - gm.x, gy = P.y - gm.y, gd = Math.hypot(gx, gy);
      if (gd < pr2) gm.mag = true;
      if (gm.mag) {
        var v = Math.max(300, 900 - gd * 2);
        gm.x += gx / (gd || 1) * v * dt; gm.y += gy / (gd || 1) * v * dt;
        if (gd < P.r + 8) { gm.got = true; G.xp += gm.v * xpMul; G.xpTotal += gm.v; Snd.play('gem'); }
      }
    }
    G.gems = G.gems.filter(function (g) { return !g.got; });
    for (i = 0; i < G.heals.length; i++) {
      var hl = G.heals[i];
      if (Math.hypot(P.x - hl.x, P.y - hl.y) < P.r + 14) {
        hl.got = true; P.hp = Math.min(P.maxhp, P.hp + 25); addText(P.x, P.y - 30, '+25', '#4ade80', 18, 0.8);
      }
    }
    G.heals = G.heals.filter(function (h) { return !h.got; });
    for (i = 0; i < G.chests.length; i++) {
      var ch = G.chests[i], cdx = P.x - ch.x, cdy = P.y - ch.y, cd = Math.hypot(cdx, cdy);
      if (cd < pr2) ch.mag = true;
      if (ch.mag) { ch.x += cdx / (cd || 1) * 420 * dt; ch.y += cdy / (cd || 1) * 420 * dt; }
      if (cd < P.r + 16) { ch.got = true; G.chestQ++; }
    }
    G.chests = G.chests.filter(function (c) { return !c.got; });
    while (G.xp >= need(G.lv)) { G.xp -= need(G.lv); G.lv++; G.pending++; }

    // 효과
    for (i = 0; i < G.fx.length; i++) G.fx[i].t += dt;
    G.fx = G.fx.filter(function (f) { return f.t < f.dur; });
    for (i = 0; i < G.texts.length; i++) { G.texts[i].t += dt; G.texts[i].y -= 30 * dt; }
    G.texts = G.texts.filter(function (t) { return t.t < t.life; });
    G.shake = Math.max(0, G.shake - dt);

    G.enemies = G.enemies.filter(function (e) { return !e.dead; });

    // 종료 / 문제
    if (P.hp <= 0) { P.hp = 0; finish(false); return; }
    if (G.t >= CONFIG.stageSeconds) { finish(true); return; }
    if (G.bossQ) { G.bossQ = false; askQuestion('boss'); return; }
    if (G.chestQ > 0) { G.chestQ--; G.chestLeft = 2; G.chestGot = []; askQuestion('chest'); return; }
    if (G.pending > 0) askQuestion('level');
  }

  /* ───────── 문제 흐름 ───────── */
  function askQuestion(kind, prevId) {
    var qid;
    if (kind === 'boss') qid = QB.boss(G.stage).qid;
    else if (kind === 'retry') qid = QB.similar(prevId, G.stage, G.used, R, G.seen, G.plays);
    else qid = QB.pick(G.stage, G.used, G.wrongBook, R, G.mastery, G.seen, G.plays);
    var q = QB.get(qid, R);
    if (!q) { q = QB.get(QB.pool(G.stage)[0], R); }
    G.used[q.id] = true;
    G.q = { kind: kind, q: q, review: !!G.wrongBook[q.id], answered: false };
    G.mode = 'question';
    if (kind === 'level' || kind === 'chest') Snd.play('lv');
    hooks.onQuestion && hooks.onQuestion(G.q);
  }
  function answer(i) {
    var Q = G.q;
    if (!Q || Q.answered) return;
    Q.answered = true; Q.choice = i;
    var ok = Q.ok = (i === Q.q.ans);
    G.answers.push({ id: Q.q.id, ok: ok });
    if (ok) {
      G.combo++; G.maxCombo = Math.max(G.maxCombo, G.combo);
      G.mult = Math.min(3, 1 + 0.25 * G.combo);
      Q.gain = Math.round(100 * G.mult);
      Q.heal = Math.round(G.p.maxhp * 0.1);   // 정답 보상: 체력 10% 회복
      G.p.hp = Math.min(G.p.maxhp, G.p.hp + Q.heal);
      if (Q.kind === 'boss') { Q.gain += Math.round(1500 * G.mult); G.p.hp = Math.min(G.p.maxhp, G.p.hp + G.p.maxhp * 0.5); }
      if (Q.kind === 'chest') { Q.reward = chestReward(); G.chestGot.push(Q.reward); }
      G.score += Q.gain;
      Snd.play('ok');
    } else {
      G.combo = 0; G.mult = 1; Q.gain = 0;
      if (Q.kind === 'boss') G.p.hp = Math.min(G.p.maxhp, G.p.hp + G.p.maxhp * 0.2);
      Snd.play('no');
    }
    hooks.onAnswer && hooks.onAnswer(Q);
  }
  // 레벨 업: 맞히면 3개 중 선택 / 틀리면 해설 → 비슷한 문제 다시 도전 → 맞히면 2개, 또 틀리면 1개
  function afterQuestion() {
    var Q = G.q;
    G.q = null;
    if (Q.kind === 'level') {
      if (Q.ok) return offer(3, '정답 보상: 3개 중 선택');
      return askQuestion('retry', Q.q.id);
    }
    if (Q.kind === 'retry') return offer(Q.ok ? 2 : 1, Q.ok ? '다시 도전 성공: 2개 중 선택' : '강화 1개만 받을 수 있어요');
    if (Q.kind === 'chest') {
      G.chestLeft--;
      if (G.chestLeft > 0) return askQuestion('chest');
    }
    G.mode = 'play';
    hooks.onResume && hooks.onResume();
  }
  function offer(n, title) {
    G.upOpts = G.noup ? [{ kind: 'heal', key: 'water', lv: 0 }] : rollUpgrades(n);
    G.mode = 'upgrade';
    hooks.onUpgrade && hooks.onUpgrade(G.upOpts, title);
  }
  // 받침 상자 문제를 맞히면 무기 하나가 바로 1단계 강해진다.
  function chestReward() {
    if (G.noup) return '보상 없음(시험용)';
    var own = Object.keys(G.w).filter(function (k) { return G.w[k].lv < 5; });
    if (own.length) { var k = pickOne(own); G.w[k].lv++; return WEAPONS[k].name + ' Lv.' + G.w[k].lv; }
    var free = Object.keys(WEAPONS).filter(function (k) { return !G.w[k]; });
    if (free.length && Object.keys(G.w).length < CONFIG.maxWeapons) { var f = pickOne(free); G.w[f] = { lv: 1, cd: 0.2 }; return WEAPONS[f].name + ' (새 무기)'; }
    var ps = Object.keys(PASSIVES).filter(function (k) { return pas(k) < 5; });
    if (ps.length) { var pk = pickOne(ps); G.pas[pk] = pas(pk) + 1; if (pk === 'armor') { G.p.maxhp += 20; G.p.hp += 20; } return PASSIVES[pk].name + ' Lv.' + G.pas[pk]; }
    G.p.hp = Math.min(G.p.maxhp, G.p.hp + 40); return '체력 +40';
  }
  // 무기 조합의 단일 대상 초당 피해(전투력 지수): 시뮬레이션 보고용
  function powerIndex() {
    var cm = cdMul(), sum = 0;
    Object.keys(G.w).forEach(function (k) {
      var lv = G.w[k].lv, v = 0;
      if (k === 'hammer') v = (14 + 5 * lv) / ((1.25 - (lv >= 5 ? 0.25 : 0)) * cm);
      else if (k === 'aura') v = (4 + 2.2 * lv) / 0.3;
      else if (k === 'chain') v = (16 + 6 * lv + (lv >= 5 ? 6 : 0)) / ((1.7 - 0.1 * lv) * cm);
      else if (k === 'beam') v = (24 + 9 * lv) / ((2.3 - 0.15 * lv) * cm);
      else if (k === 'bullet') v = (1 + (lv >= 2) + (lv >= 4)) * (11 + 4 * lv) / ((0.85 - 0.06 * lv) * cm);
      else if (k === 'blast') v = (1 + (lv >= 3) + (lv >= 5)) * (28 + 10 * lv) / ((2.6 - 0.15 * lv) * cm);
      else if (k === 'blade') v = (10 + 3 * lv) / 0.4 * 0.5;
      else if (k === 'drone') v = (1 + (lv >= 3) + (lv >= 5)) * (10 + 3 * lv) / ((1.15 - 0.08 * lv) * cm);
      sum += v;
    });
    return sum;
  }
  function rollUpgrades(n) {
    var c = [], owned = Object.keys(G.w);
    owned.forEach(function (k) { if (G.w[k].lv < 5) c.push({ kind: 'w', key: k, lv: G.w[k].lv + 1, wt: 3 }); });
    if (owned.length < CONFIG.maxWeapons) Object.keys(WEAPONS).forEach(function (k) { if (!G.w[k]) c.push({ kind: 'w', key: k, lv: 1, wt: 2.6 }); });
    Object.keys(PASSIVES).forEach(function (k) { if (pas(k) < 5) c.push({ kind: 'p', key: k, lv: pas(k) + 1, wt: 1.4 }); });
    var out = [];
    while (out.length < n && c.length) {
      var tot = c.reduce(function (s, x) { return s + x.wt; }, 0), x = R() * tot, idx = c.length - 1;
      for (var i = 0; i < c.length; i++) { x -= c[i].wt; if (x <= 0) { idx = i; break; } }
      out.push(c.splice(idx, 1)[0]);
    }
    if (!out.length) out.push({ kind: 'heal', key: 'water', lv: 0 });
    return out;
  }
  function chooseUpgrade(i) {
    var o = G.upOpts && G.upOpts[i];
    if (!o) return;
    if (o.kind === 'w') {
      if (G.w[o.key]) G.w[o.key].lv++;
      else G.w[o.key] = { lv: 1, cd: 0.2 };
    } else if (o.kind === 'p') {
      G.pas[o.key] = pas(o.key) + 1;
      if (o.key === 'armor') { G.p.maxhp += 20; G.p.hp += 20; }
    } else {
      G.p.hp = Math.min(G.p.maxhp, G.p.hp + 40);
    }
    G.upOpts = null; G.pending = Math.max(0, G.pending - 1);
    G.mode = 'play';
    Snd.play('up');
    hooks.onResume && hooks.onResume();
  }
  function finish(cleared) {
    if (G.over) return;
    G.over = true; G.mode = 'over'; G.cleared = cleared;
    var acc = G.answers.length ? G.answers.filter(function (a) { return a.ok; }).length / G.answers.length : 0;
    G.clearBonus = cleared ? 1000 + Math.round(acc * 1000) : 0;
    G.score += G.clearBonus;
    hooks.onOver && hooks.onOver(cleared);
  }

  /* ───────── 시뮬레이터용 자동 조종 ───────── */
  // 사람처럼: 가까운 적만 피하고, 평소엔 보석을 주우며 천천히 원을 그린다.
  var botOrbit = 0;
  function botDir() {
    var P = G.p, fx = 0, fy = 0, close = 0;
    var TH = +params.get('th') || 95;
    query(P.x, P.y, TH + 40, function (e) {
      var dx = P.x - e.x, dy = P.y - e.y, d = Math.hypot(dx, dy) - e.r;
      if (d > TH) return;
      var w = (e.type === 'b' ? 4 : e.type === 'e' ? 2 : e.type === 't' ? 1.5 : 1) / Math.max(8, d);
      fx += dx / (d + e.r || 1) * w; fy += dy / (d + e.r || 1) * w; close++;
    });
    botOrbit += 1 / 30 * 0.25;
    var ox = -Math.sin(botOrbit), oy = Math.cos(botOrbit);
    var gx = 0, gy = 0, gb = null, gbd = 300;
    for (var i = 0; i < G.gems.length; i++) {
      var g = G.gems[i], d = Math.hypot(g.x - P.x, g.y - P.y);
      if (d < gbd) { gbd = d; gb = g; }
    }
    if (gb) { gx = (gb.x - P.x) / (gbd || 1); gy = (gb.y - P.y) / (gbd || 1); }
    if (close) {
      var fl = Math.hypot(fx, fy) || 1, nx = fx / fl, ny = fy / fl;
      return [nx + ox * 0.4 + gx * 0.3, ny + oy * 0.4 + gy * 0.3];
    }
    if (gb) return [gx * 0.8 + ox * 0.3, gy * 0.8 + oy * 0.3];
    return [ox * 0.5, oy * 0.5];
  }

  /* ───────── 그리기 ───────── */
  var spriteCache = {};
  var ECOL = { n: ['#3d4a75', '#8fa3d9'], f: ['#6b4f1d', '#f2c14e'], t: ['#3b3f4a', '#b0b8c8'], e: ['#5b1640', '#ff4d8d'], b: ['#4a0d1c', '#ff6b6b'] };
  function sprite(type, label, r, tier) {
    var key = type + (tier || 0) + label + r;
    var s = spriteCache[key];
    if (s) return s;
    var sc = 2, size = Math.ceil((r + 3) * 2 * sc);
    s = document.createElement('canvas'); s.width = s.height = size;
    var c = s.getContext('2d'), col = (type === 'e' || type === 'b') ? ECOL[type] : TIERS[tier || 0].col;
    c.scale(sc, sc);
    var m = size / sc / 2;
    c.beginPath(); c.arc(m, m, r, 0, Math.PI * 2); c.fillStyle = col[0]; c.fill();
    c.lineWidth = 2; c.strokeStyle = col[1]; c.stroke();
    c.fillStyle = '#fff'; c.font = 'bold ' + Math.round(r * 1.15) + 'px "Noto Sans KR","Malgun Gothic",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, m, m + 1);
    spriteCache[key] = s;
    return s;
  }
  var bgTile = null;
  function makeBg() {
    var s = document.createElement('canvas'); s.width = s.height = 480;
    var c = s.getContext('2d');
    c.fillStyle = '#141b2d'; c.fillRect(0, 0, 480, 480);
    c.strokeStyle = 'rgba(255,255,255,0.045)'; c.lineWidth = 1;
    for (var i = 0; i <= 480; i += 80) { c.beginPath(); c.moveTo(i + 0.5, 0); c.lineTo(i + 0.5, 480); c.stroke(); c.beginPath(); c.moveTo(0, i + 0.5); c.lineTo(480, i + 0.5); c.stroke(); }
    c.fillStyle = 'rgba(255,255,255,0.035)'; c.font = 'bold 30px "Noto Sans KR","Malgun Gothic",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    var jm = '받침음운비음유음구개된소리거센탈락첨가';
    for (var k = 0; k < 9; k++) c.fillText(jm[(k * 5) % jm.length], 40 + (k % 3) * 160 + (k * 37) % 50, 40 + Math.floor(k / 3) * 160 + (k * 53) % 60);
    bgTile = ctx.createPattern(s, 'repeat');
  }

  function render() {
    var c = ctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (!bgTile) makeBg();
    if (!G) {
      var t = performance.now() / 1000;
      c.save(); c.translate(-(t * 20 % 480), -(t * 12 % 480)); c.fillStyle = bgTile; c.fillRect(0, 0, VW + 480, VH + 480); c.restore();
      return;
    }
    var P = G.p;
    var shx = G.shake > 0 ? rand(-4, 4) : 0, shy = G.shake > 0 ? rand(-4, 4) : 0;
    var ox = VW / 2 - P.x * Z + shx, oy = VH / 2 - P.y * Z + shy;
    c.setTransform(DPR * Z, 0, 0, DPR * Z, DPR * ox, DPR * oy);
    // 배경
    var hw = VW / 2 / Z, hh = VH / 2 / Z;
    c.fillStyle = bgTile; c.fillRect(P.x - hw - 2, P.y - hh - 2, hw * 2 + 4, hh * 2 + 4);

    // 오라
    var al = lvOf('aura');
    if (al) {
      var AR = 55 + 12 * al + (al >= 5 ? 10 : 0);
      c.beginPath(); c.arc(P.x, P.y, AR, 0, Math.PI * 2);
      c.fillStyle = 'rgba(46,196,182,0.10)'; c.fill();
      c.lineWidth = 2; c.strokeStyle = 'rgba(46,196,182,0.45)'; c.stroke();
    }
    // 보석·회복
    for (var i = 0; i < G.gems.length; i++) {
      var g = G.gems[i], gr = g.v >= 10 ? 8 : g.v >= 3 ? 6 : 4.5;
      c.fillStyle = g.v >= 10 ? '#ff7bd5' : g.v >= 3 ? '#4ade80' : '#4cc9f0';
      c.beginPath(); c.moveTo(g.x, g.y - gr); c.lineTo(g.x + gr * 0.8, g.y); c.lineTo(g.x, g.y + gr); c.lineTo(g.x - gr * 0.8, g.y); c.closePath(); c.fill();
    }
    G.heals.forEach(function (h) {
      c.fillStyle = '#4ade80'; c.fillRect(h.x - 9, h.y - 3, 18, 6); c.fillRect(h.x - 3, h.y - 9, 6, 18);
    });
    G.chests.forEach(function (b) {
      var bob = Math.sin(G.t * 5) * 3;
      c.fillStyle = '#8a5a17'; c.fillRect(b.x - 14, b.y - 9 + bob, 28, 20);
      c.fillStyle = '#ffd166'; c.fillRect(b.x - 14, b.y - 9 + bob, 28, 6); c.fillRect(b.x - 3, b.y - 5 + bob, 6, 8);
      c.strokeStyle = '#ffe9a8'; c.lineWidth = 2; c.strokeRect(b.x - 14, b.y - 9 + bob, 28, 20);
    });
    // 폭발 예고
    G.blasts.forEach(function (b) {
      if (!b.done) {
        c.beginPath(); c.arc(b.x, b.y, b.r * (b.t / b.delay), 0, Math.PI * 2);
        c.strokeStyle = 'rgba(255,77,141,0.7)'; c.lineWidth = 2; c.stroke();
      } else {
        var k = (b.t - b.delay) / 0.3;
        c.beginPath(); c.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,77,141,' + (0.45 * (1 - k)) + ')'; c.fill();
        c.fillStyle = 'rgba(255,255,255,' + (1 - k) + ')'; c.font = 'bold ' + Math.round(b.r * 0.7) + 'px "Noto Sans KR","Malgun Gothic",sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(b.label, b.x, b.y);
      }
    });
    // 적
    var es = G.enemies;
    for (var pass = 0; pass < 2; pass++)   // 일반 적 먼저, 강적·보스는 위에
    for (i = 0; i < es.length; i++) {
      var e = es[i], big = e.type === 'e' || e.type === 'b';
      if (big !== (pass === 1)) continue;
      if (Math.abs(e.x - P.x) > hw + 60 || Math.abs(e.y - P.y) > hh + 60) continue;
      if (big) {
        c.beginPath(); c.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        c.fillStyle = ECOL[e.type][0]; c.fill(); c.lineWidth = 3; c.strokeStyle = ECOL[e.type][1]; c.stroke();
        c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
        var fs = e.type === 'b' ? Math.min(30, 70 / e.word.length * 1.4) : Math.min(20, 44 / e.word.length * 1.5);
        c.font = 'bold ' + Math.round(fs) + 'px "Noto Sans KR","Malgun Gothic",sans-serif';
        c.fillText(e.word, e.x, e.y + 1);
        if (e.type === 'e') {
          c.fillStyle = 'rgba(0,0,0,.5)'; c.fillRect(e.x - 24, e.y - e.r - 10, 48, 5);
          c.fillStyle = '#ff4d8d'; c.fillRect(e.x - 24, e.y - e.r - 10, 48 * Math.max(0, e.hp / e.maxhp), 5);
        }
      } else {
        var s = sprite(e.type, e.label, e.r, e.tier), sz = s.width / 2;
        c.drawImage(s, e.x - sz / 2, e.y - sz / 2, sz, sz);
      }
      if (e.hitT > 0) { c.beginPath(); c.arc(e.x, e.y, e.r, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,0.55)'; c.fill(); }
    }
    // 무기 효과
    G.fx.forEach(function (f) {
      var k = f.t / f.dur;
      if (f.k === 'arc') {
        c.beginPath(); c.moveTo(P.x, P.y); c.arc(P.x, P.y, f.r, f.a - 1.15, f.a + 1.15); c.closePath();
        c.fillStyle = hexA(f.c, 0.35 * (1 - k)); c.fill();
        c.lineWidth = 4; c.strokeStyle = hexA(f.c, 0.9 * (1 - k)); c.beginPath(); c.arc(P.x, P.y, f.r, f.a - 1.15, f.a + 1.15); c.stroke();
      } else if (f.k === 'bolt') {
        c.lineWidth = 3; c.strokeStyle = hexA(f.c, 1 - k); c.beginPath();
        f.pts.forEach(function (p, j) {
          if (!j) c.moveTo(p[0], p[1]);
          else { var pp = f.pts[j - 1]; c.lineTo((p[0] + pp[0]) / 2 + rand(-8, 8), (p[1] + pp[1]) / 2 + rand(-8, 8)); c.lineTo(p[0], p[1]); }
        });
        c.stroke();
      } else if (f.k === 'beam') {
        c.save(); c.translate(f.x, f.y); c.rotate(f.a);
        c.fillStyle = hexA(f.c, 0.55 * (1 - k)); c.fillRect(0, -f.w / 2, f.L, f.w);
        c.fillStyle = 'rgba(255,255,255,' + (0.7 * (1 - k)) + ')'; c.fillRect(0, -f.w / 6, f.L, f.w / 3);
        c.restore();
      }
    });
    // 투사체
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = 'bold 14px "Noto Sans KR","Malgun Gothic",sans-serif';
    G.projs.forEach(function (p) {
      c.beginPath(); c.arc(p.x, p.y, p.r + 2, 0, Math.PI * 2); c.fillStyle = p.c; c.fill();
      c.fillStyle = '#10172a'; c.fillText(p.label, p.x, p.y + 1);
    });
    // 칼날
    var bl = lvOf('blade');
    if (bl) {
      var n = 1 + bl, BR = 70 + 4 * bl;
      for (i = 0; i < n; i++) {
        var a = G.bladeA + i / n * Math.PI * 2, bx = P.x + Math.cos(a) * BR, by = P.y + Math.sin(a) * BR;
        c.save(); c.translate(bx, by); c.rotate(a * 3);
        c.fillStyle = '#4cc9f0'; c.beginPath(); c.moveTo(0, -15); c.lineTo(6, 0); c.lineTo(0, 15); c.lineTo(-6, 0); c.closePath(); c.fill();
        c.restore();
      }
    }
    // 분신
    G.drones.forEach(function (d) {
      if (d.x === undefined) return;
      c.beginPath(); c.arc(d.x, d.y, 10, 0, Math.PI * 2); c.fillStyle = '#06d6a0'; c.fill();
      c.fillStyle = '#10172a'; c.font = 'bold 13px "Noto Sans KR","Malgun Gothic",sans-serif'; c.fillText('ㄴ', d.x, d.y + 1);
    });
    // 플레이어
    var blink = P.inv > 0 && Math.floor(P.inv * 20) % 2 === 0;
    if (!blink) {
      c.beginPath(); c.arc(P.x, P.y, P.r + 3, 0, Math.PI * 2); c.fillStyle = P.hurtT > 0 ? '#ff6b6b' : '#fefae0'; c.fill();
      c.lineWidth = 3; c.strokeStyle = '#ffd166'; c.stroke();
      c.fillStyle = '#10172a'; c.font = 'bold 17px "Noto Sans KR","Malgun Gothic",sans-serif'; c.fillText('받', P.x, P.y + 1);
      var fa = facing();
      c.fillStyle = '#ffd166'; c.beginPath();
      c.moveTo(P.x + Math.cos(fa) * (P.r + 11), P.y + Math.sin(fa) * (P.r + 11));
      c.lineTo(P.x + Math.cos(fa + 0.4) * (P.r + 4), P.y + Math.sin(fa + 0.4) * (P.r + 4));
      c.lineTo(P.x + Math.cos(fa - 0.4) * (P.r + 4), P.y + Math.sin(fa - 0.4) * (P.r + 4));
      c.closePath(); c.fill();
    }
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(P.x - 20, P.y + P.r + 8, 40, 5);
    c.fillStyle = P.hp / P.maxhp > 0.35 ? '#4ade80' : '#ff6b6b'; c.fillRect(P.x - 20, P.y + P.r + 8, 40 * P.hp / P.maxhp, 5);
    // 글자 효과
    G.texts.forEach(function (t) {
      var k = t.t / t.life;
      c.globalAlpha = 1 - k * k;
      c.font = 'bold ' + t.z + 'px "Noto Sans KR","Malgun Gothic",sans-serif';
      c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.7)'; c.strokeText(t.s, t.x, t.y);
      c.fillStyle = t.c; c.fillText(t.s, t.x, t.y);
    });
    c.globalAlpha = 1;
    // 보스 방향 표시
    if (G.boss && !inView(G.boss)) {
      var ba = Math.atan2(G.boss.y - P.y, G.boss.x - P.x);
      var ex = P.x + Math.cos(ba) * Math.min(hw, hh) * 0.8, ey = P.y + Math.sin(ba) * Math.min(hw, hh) * 0.8;
      c.fillStyle = '#ff6b6b'; c.beginPath();
      c.moveTo(ex + Math.cos(ba) * 16, ey + Math.sin(ba) * 16);
      c.lineTo(ex + Math.cos(ba + 2.5) * 12, ey + Math.sin(ba + 2.5) * 12);
      c.lineTo(ex + Math.cos(ba - 2.5) * 12, ey + Math.sin(ba - 2.5) * 12);
      c.closePath(); c.fill();
    }
    drawHUD();
  }
  function hexA(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + Math.max(0, a).toFixed(3) + ')';
  }
  function fmtT(s) { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  function drawHUD() {
    var c = ctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    // 경험치 막대
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, 0, VW, 22);
    c.fillStyle = '#4cc9f0'; c.fillRect(0, 0, VW * Math.min(1, G.xp / need(G.lv)), 22);
    c.fillStyle = '#fff'; c.font = 'bold 14px "Noto Sans KR","Malgun Gothic",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('Lv.' + G.lv, VW / 2, 11);
    // 시간·단계
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.font = 'bold 22px "Noto Sans KR","Malgun Gothic",sans-serif';
    c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.6)';
    var tt = fmtT(G.t) + ' / 05:00';
    c.strokeText(tt, 12, 30); c.fillStyle = G.t >= CONFIG.bossAt ? '#ff8fa3' : '#fff'; c.fillText(tt, 12, 30);
    c.font = 'bold 13px "Noto Sans KR","Malgun Gothic",sans-serif';
    var st = G.stage + '단계 · 적: ' + TIERS[G.tier].name;
    c.strokeText(st, 12, 57); c.fillStyle = TIERS[G.tier].col[1]; c.fillText(st, 12, 57);
    // 체력
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(12, 78, 150, 12);
    c.fillStyle = G.p.hp / G.p.maxhp > 0.35 ? '#4ade80' : '#ff6b6b'; c.fillRect(12, 78, 150 * G.p.hp / G.p.maxhp, 12);
    c.font = 'bold 11px "Noto Sans KR","Malgun Gothic",sans-serif'; c.fillStyle = '#fff';
    c.fillText(Math.ceil(G.p.hp) + ' / ' + G.p.maxhp, 16, 78);
    // 점수·콤보
    c.textAlign = 'right';
    c.font = 'bold 22px "Noto Sans KR","Malgun Gothic",sans-serif';
    var sc = G.score.toLocaleString() + '점';
    c.strokeText(sc, VW - 64, 30); c.fillStyle = '#ffd166'; c.fillText(sc, VW - 64, 30);
    c.font = 'bold 13px "Noto Sans KR","Malgun Gothic",sans-serif';
    var cb = G.combo ? '콤보 ' + G.combo + ' · ×' + G.mult.toFixed(2) : '정답을 맞히면 콤보!';
    c.strokeText(cb, VW - 64, 57); c.fillStyle = G.combo ? '#4ade80' : '#9aa6c4'; c.fillText(cb, VW - 64, 57);
    // 보스 체력
    if (G.boss) {
      var bw = Math.min(420, VW - 40), bx = (VW - bw) / 2, by = 96;
      c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(bx, by, bw, 14);
      c.fillStyle = '#ff4d6d'; c.fillRect(bx, by, bw * Math.max(0, G.boss.hp / G.boss.maxhp), 14);
      c.textAlign = 'center'; c.fillStyle = '#fff'; c.font = 'bold 12px "Noto Sans KR","Malgun Gothic",sans-serif';
      c.fillText('보스 ‘' + G.boss.word + '’', VW / 2, by + 1);
    }
    // 무기 아이콘
    var keys = Object.keys(G.w).concat(Object.keys(G.pas));
    var x = 12, y = VH - 50;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    keys.forEach(function (k) {
      var def = WEAPONS[k] || PASSIVES[k], lv = G.w[k] ? G.w[k].lv : G.pas[k];
      c.fillStyle = 'rgba(0,0,0,.5)'; c.fillRect(x, y, 34, 38);
      c.fillStyle = def.color; c.fillRect(x + 2, y + 2, 30, 26);
      c.fillStyle = '#10172a'; c.font = 'bold 15px "Noto Sans KR","Malgun Gothic",sans-serif'; c.fillText(def.icon, x + 17, y + 16);
      for (var i = 0; i < 5; i++) { c.fillStyle = i < lv ? '#ffd166' : 'rgba(255,255,255,.2)'; c.fillRect(x + 3 + i * 6, y + 31, 4, 4); }
      x += 38;
      if (x > VW - 50) { x = 12; y -= 42; }
    });
    // 조이스틱
    if (joy.active) {
      c.beginPath(); c.arc(joy.ox, joy.oy, 50, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,.08)'; c.fill();
      c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.25)'; c.stroke();
      c.beginPath(); c.arc(joy.ox + input.x * 50, joy.oy + input.y * 50, 22, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,.3)'; c.fill();
    }
  }

  /* ───────── 입력 ───────── */
  var keys = {};
  var joy = { active: false, id: null, ox: 0, oy: 0 };
  function updateKeyInput() {
    if (joy.active) return;
    var x = 0, y = 0;
    if (keys.ArrowLeft || keys.KeyA) x -= 1;
    if (keys.ArrowRight || keys.KeyD) x += 1;
    if (keys.ArrowUp || keys.KeyW) y -= 1;
    if (keys.ArrowDown || keys.KeyS) y += 1;
    var l = Math.hypot(x, y) || 1;
    input.x = x / l; input.y = y / l;
  }

  /* ───────── UI ───────── */
  function $(id) { return document.getElementById(id); }
  function show(id) {
    ['s-login', 's-menu', 's-rank', 's-notes', 's-help'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
  }
  function hideOverlays() { ['o-q', 'o-up', 'o-pause', 'o-result'].forEach(function (o) { $(o).classList.add('hidden'); }); }
  var bannerTimer = null;
  function banner(text, cls) {
    if (SIM) return;
    var b = $('banner');
    b.textContent = text; b.className = cls || '';
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { b.classList.add('fade'); bannerTimer = setTimeout(function () { b.className = 'hidden'; }, 450); }, 2600);
  }
  function toast(t) {
    var el = $('toast'); el.textContent = t; el.classList.remove('hidden'); el.style.opacity = 1;
    setTimeout(function () { el.style.opacity = 0; setTimeout(function () { el.classList.add('hidden'); }, 300); }, 1800);
  }

  function initLogin() {
    $('l-school').textContent = CONFIG.school + ' ' + CONFIG.grade + '학년';
    var sel = $('l-cls');
    var o0 = document.createElement('option'); o0.value = ''; o0.textContent = '반 선택'; sel.appendChild(o0);
    for (var i = 1; i <= CONFIG.classCount; i++) { var o = document.createElement('option'); o.value = i; o.textContent = i + '반'; sel.appendChild(o); }
    $('l-num').max = CONFIG.maxNumber;
    var last = Store.opt('lastLogin');
    if (last) { sel.value = last.c; $('l-num').value = last.n; $('l-name').value = last.name; }
    function hideConfirm() { $('l-confirm').classList.add('hidden'); $('l-go').classList.remove('hidden'); }
    function go(sure) {
      var c = +sel.value, n = +$('l-num').value, name = $('l-name').value.trim();
      var err = $('l-err');
      if (!(c >= 1 && c <= CONFIG.classCount)) { err.textContent = '반을 골라 주세요.'; return; }
      if (!(n >= 1 && n <= CONFIG.maxNumber)) { err.textContent = '번호를 1~' + CONFIG.maxNumber + ' 사이로 적어 주세요.'; return; }
      if (!/^[가-힣]{2,4}$/.test(name)) { err.textContent = '이름은 한글 2~4글자로 적어 주세요.'; return; }
      err.textContent = '';
      // 이 기기에서 처음 들어가는 번호면 한 번 더 확인(다른 반·번호로 잘못 등록하는 일을 줄임)
      if (sure !== true && !Store.has(c, n)) {
        $('l-confirm-t').innerHTML = '<b>' + CONFIG.grade + '학년 ' + c + '반 ' + n + '번 ' + esc(name) + '</b><br>이 기기에서 처음 들어가요. 반·번호·이름이 모두 맞나요?';
        $('l-confirm').classList.remove('hidden'); $('l-go').classList.add('hidden');
        $('l-yes').focus();
        return;
      }
      hideConfirm();
      var btn = $('l-go'), label = btn.textContent;
      btn.disabled = true; btn.textContent = '들어가는 중…';
      Store.login(c, n, name).then(function () {
        btn.disabled = false; btn.textContent = label;
        Store.opt('lastLogin', { c: c, n: n, name: name });
        openMenu();
        if (!Store.isOnline()) toast('인터넷이 안 돼서 이 기기에만 저장해요. 연결되면 올라가요.');
      }, function (e) { btn.disabled = false; btn.textContent = label; err.textContent = e.message; });
    }
    $('l-go').onclick = function () { go(); };
    $('l-yes').onclick = function () { go(true); };
    $('l-no').onclick = function () { hideConfirm(); sel.focus(); };
    ['l-cls', 'l-num', 'l-name'].forEach(function (id) { $(id).addEventListener('input', hideConfirm); });
    $('l-name').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  }
  // 선생님이 이 번호의 기록을 지웠으면: 이 기기에서도 지우고 로그인 화면으로
  function kickIfRemoved() {
    if (!Store.dropIfRemoved()) return false;
    G = null; hideOverlays(); $('pauseBtn').classList.add('hidden');
    $('l-cls').value = ''; $('l-num').value = ''; $('l-name').value = '';
    show('s-login');
    $('l-err').textContent = '선생님이 이 번호의 기록을 지웠어요. 자기 반·번호·이름으로 다시 들어와 주세요.';
    return true;
  }

  function unlocked(u, s) { return ALL || s === 1 || (u.cleared && u.cleared[s - 1]); }
  function openMenu() {
    if (kickIfRemoved()) return;
    var u = Store.current();
    if (!u) { show('s-login'); return; }
    G = null; hideOverlays(); $('pauseBtn').classList.add('hidden');
    show('s-menu');
    $('m-who').textContent = CONFIG.grade + '학년 ' + u.cls + '반 ' + u.num + '번 ' + u.name;
    var acc = u.totalAnswered ? Math.round(u.totalCorrect / u.totalAnswered * 100) + '%' : '-';
    $('m-stats').innerHTML = [['최고 점수', u.best.toLocaleString()], ['맞힌 문제', u.totalCorrect], ['정답률', acc], ['오답 정복', u.conquered]]
      .map(function (s) { return '<div class="stat"><div class="v">' + s[1] + '</div><div class="k">' + s[0] + '</div></div>'; }).join('');
    var html = '';
    for (var s = 1; s <= 5; s++) {
      var st = QB.STAGES[s], lock = !unlocked(u, s), clr = u.cleared[s];
      html += '<button class="stage' + (lock ? ' locked' : '') + (clr ? ' clear' : '') + '" data-s="' + s + '">' +
        '<div class="num">' + (lock ? '🔒' : clr ? '✓' : s) + '</div>' +
        '<div><div class="t">' + s + '단계 · ' + esc(st.name) + '</div><div class="r">' + esc(st.rules) + '</div></div>' +
        '<div class="best">' + (lock ? '앞 단계 클리어 시 열림' : '최고<b>' + (u.stageBest[s] || 0).toLocaleString() + '</b>') + '</div></button>';
    }
    $('m-stages').innerHTML = html;
    renderMastery(u);
    Array.prototype.forEach.call(document.querySelectorAll('.stage'), function (b) {
      b.onclick = function () {
        var s = +b.dataset.s;
        if (!unlocked(Store.current(), s)) { toast((s - 1) + '단계를 클리어하면 열려요!'); return; }
        if (!Store.opt('seenHelp')) { Store.opt('seenHelp', 1); openHelp(s); return; }
        startGame(s);
      };
    });
    updateSoundBtns();
  }
  // 나의 음운 지도: 규칙별 정답률과 학습지 쪽수
  function renderMastery(u) {
    var R0 = u.rules || {}, rows = QB.MAIN_RULES.map(function (k) {
      var m = R0[k] || [0, 0];
      return { k: k, c: m[0], a: m[1], acc: m[1] ? m[0] / m[1] : -1 };
    });
    var tried = rows.filter(function (r) { return r.a >= 3; }).sort(function (a, b) { return a.acc - b.acc; });
    var weak = tried.slice(0, 2).filter(function (r) { return r.acc < 0.8; }).map(function (r) { return r.k; });
    var html = '<h3>🗺️ 나의 음운 지도</h3><p class="note" style="margin:0 0 6px">규칙별 정답률이에요. 약한 규칙의 문제가 게임에 더 자주 나와요.</p>';
    html += rows.map(function (r) {
      var R1 = QB.RULES[r.k], pct = r.acc < 0 ? 0 : Math.round(r.acc * 100);
      var col = r.acc < 0 ? '#34406a' : r.acc >= 0.8 ? '#4ade80' : r.acc >= 0.6 ? '#ffd166' : '#ff6b6b';
      var isWeak = weak.indexOf(r.k) >= 0;
      return '<div class="mrow"><div class="' + (isWeak ? 'weak' : '') + '">' + esc(R1.short) + (isWeak ? ' ⚠' : '') + '</div>' +
        '<div class="bar"><i style="width:' + pct + '%;background:' + col + '"></i></div>' +
        '<div class="num">' + (r.a ? pct + '% · ' + r.a + '문' : '아직') + '</div></div>';
    }).join('');
    if (weak.length) html += '<p class="note" style="margin:8px 0 0">⚠ 복습 추천: ' + weak.map(function (k) { return esc(QB.RULES[k].name) + ' (학습지 ' + QB.RULES[k].page + '쪽)'; }).join(', ') + '</p>';
    $('m-mastery').innerHTML = html;
  }
  function updateSoundBtns() {
    var t = Snd.on ? '🔊 소리 켜짐' : '🔇 소리 꺼짐';
    $('m-sound').textContent = t; $('p-sound').textContent = t;
  }
  function toggleSound() { Snd.on = !Snd.on; Store.opt('sound', Snd.on ? 1 : 0); updateSoundBtns(); }

  var helpThen = null;
  function openHelp(thenStage) {
    helpThen = thenStage || null;
    show('s-help');
    $('h-ok').textContent = helpThen ? helpThen + '단계 시작하기!' : '알겠어요!';
    $('h-weapons').innerHTML = Object.keys(WEAPONS).map(function (k) {
      var w = WEAPONS[k], r = QB.RULES[w.rule];
      return '<tr><td><span class="dot" style="background:' + w.color + '"></span><b>' + w.name + '</b></td><td>' + esc(w.desc[0]) +
        '<br><span class="note">' + esc(r.name) + ' · ' + esc(w.fact) + '</span></td></tr>';
    }).join('');
  }

  var rankKind = 'best', rankScope = 'all';
  var RANK_DESC = { best: '한 판에서 얻은 가장 높은 점수', correct: '지금까지 맞힌 문제 수(누적)', conquer: '틀렸던 문제를 나중에 다시 맞힌 개수' };
  function openRank() {
    show('s-rank');
    Array.prototype.forEach.call(document.querySelectorAll('.tab[data-k]'), function (t) {
      t.classList.toggle('on', t.dataset.k === rankKind);
      t.onclick = function () { rankKind = t.dataset.k; openRank(); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab[data-c]'), function (t) {
      t.classList.toggle('on', t.dataset.c === rankScope);
      t.onclick = function () { rankScope = t.dataset.c; openRank(); };
    });
    var cu = Store.current();
    $('r-desc').textContent = RANK_DESC[rankKind] + (rankScope === 'mine' && cu ? ' · ' + cu.cls + '반' : ' · ' + CONFIG.grade + '학년 전체');
    $('r-note').textContent = '불러오는 중…';
    $('r-list').innerHTML = '';
    var me = Store.curKey(), kind = rankKind, scope = rankScope;
    Store.leaderboard(kind, scope === 'mine' && cu ? cu.cls : 0).then(function (list) {
      if (kind !== rankKind || scope !== rankScope) return;   // 그 사이 탭을 바꿨으면 무시
      $('r-note').textContent = Store.isOnline() ? '이름은 가운데 글자를 가려서 보여 줘요. 상위 50명까지 나와요.'
        : '인터넷에 연결되지 않아 이 기기에 저장된 기록만 보여요.';
      if (!list.length) { $('r-list').innerHTML = '<li class="empty">아직 기록이 없어요. 첫 번째 주인공이 되어 보세요!</li>'; return; }
      $('r-list').innerHTML = list.map(function (x, i) {
        var unit = rankKind === 'best' ? '점' : '개';
        var nm = x.key === me && cu ? cu.name + ' (나)' : maskName(x.name);
        return '<li class="' + (x.key === me ? 'me' : '') + '"><span class="pos">' + (i + 1) + '</span><span class="nm">' + x.cls + '반 ' + x.num + '번 ' + esc(nm) +
          (rankKind === 'best' && x.stage ? '<span class="badge">' + x.stage + '단계</span>' : '') + '</span><span class="val">' + x.value.toLocaleString() + unit + '</span></li>';
      }).join('');
    });
  }

  function expHTML(q, okFlag) {
    var e = q.exp, h = '';
    h += '<div class="ttl ' + (okFlag ? 'ok' : 'no') + '">' + (okFlag ? '정답!' : '아쉬워요!') + '</div>';
    h += '<div>정답: <span class="ans">' + esc(q.opts[q.ans]) + '</span></div>';
    if (e.chain) h += '<div class="chain">' + esc(e.chain) + '</div>';
    else if (e.answer && e.answer !== q.opts[q.ans]) h += '<div class="chain">' + esc(e.answer) + '</div>';
    if (!okFlag) {
      h += '<div style="margin-top:6px"><b>' + esc(e.rules) + '</b></div><ul>' + e.info.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    }
    if (e.note) h += '<div class="memo">💡 ' + esc(e.note) + '</div>';
    if (!okFlag && e.pages && e.pages.length) h += '<span class="pg">📖 학습지 ' + e.pages.join('·') + '쪽</span>';
    return h;
  }
  function openNotes() {
    show('s-notes');
    var u = Store.current(), ids = Object.keys(u.wrong).filter(QB.exists);
    if (!ids.length) { $('n-list').innerHTML = '<div class="empty">오답 노트가 비어 있어요. 👍</div>'; return; }
    ids.sort(function (a, b) { return u.wrong[b] - u.wrong[a]; });
    $('n-list').innerHTML = ids.map(function (id) {
      var q = QB.get(id, function () { return 0.5; }), e = q.exp;
      return '<div class="wrong-item"><div class="q">' + q.prompt + (u.wrong[id] > 1 ? '<span class="badge">' + u.wrong[id] + '번 틀림</span>' : '') + '</div>' +
        '<div class="a">정답: ' + esc(q.opts[q.ans]) + (e.chain ? ' · ' + esc(e.chain) : '') + '</div>' +
        '<div class="x">' + esc(e.rules) + ' — ' + esc(e.info[0]) + (e.note ? '<br>💡 ' + esc(e.note) : '') + ' <b>(학습지 ' + e.pages.join('·') + '쪽)</b></div></div>';
    }).join('');
  }

  /* 게임 시작·화면 연결 */
  var lastStage = 1;
  function startGame(stage) {
    lastStage = stage;
    show(null); hideOverlays();
    G = newRun(stage, Store.current());
    for (var k in keys) keys[k] = false;
    input.x = input.y = 0; joy.active = false;
    $('pauseBtn').classList.remove('hidden');
    banner(stage + '단계 · ' + QB.STAGES[stage].name + ' — 5분을 버텨라!', 'info');
  }

  var qNextTimer = null;
  hooks.onQuestion = function (Q) {
    var q = Q.q;
    var TAG = { boss: '보스 보너스 문제', retry: '다시 도전! 비슷한 문제', chest: '받침 상자 문제 ' + (3 - G.chestLeft) + '/2' };
    $('q-tag').textContent = TAG[Q.kind] || (Q.review ? '오답 다시 풀기' : '레벨 업 문제');
    $('q-tag').className = 'qtag' + (Q.kind === 'boss' ? ' boss' : (Q.review || Q.kind === 'retry') ? ' review' : Q.kind === 'chest' ? ' chest' : '');
    $('q-combo').textContent = G.combo ? '🔥 콤보 ' + G.combo + ' (×' + G.mult.toFixed(2) + ')' : '';
    $('q-prompt').innerHTML = q.prompt;
    $('q-opts').innerHTML = q.opts.map(function (o, i) { return '<button class="opt" data-i="' + i + '"><span class="k">' + (i + 1) + '</span><span>' + esc(o) + '</span></button>'; }).join('');
    Array.prototype.forEach.call($('q-opts').children, function (b) { b.onclick = function () { answer(+b.dataset.i); }; });
    $('q-fb').innerHTML = ''; $('q-next').classList.add('hidden');
    $('o-q').classList.remove('hidden');
  };
  hooks.onAnswer = function (Q) {
    var bs = $('q-opts').children;
    Array.prototype.forEach.call(bs, function (b, i) {
      b.disabled = true;
      if (i === Q.q.ans) b.classList.add('right');
      else if (i === Q.choice) b.classList.add('wrong');
    });
    var fb = '<div class="fb">' + expHTML(Q.q, Q.ok);
    if (Q.ok) fb += '<div style="margin-top:6px;color:#ffd166;font-weight:800">+' + Q.gain.toLocaleString() + '점 · ' + (Q.kind === 'boss' ? '체력 50% 회복' : '체력 +' + Q.heal) + '</div>';
    else if (Q.kind === 'boss') fb += '<div style="margin-top:6px;color:#9aa6c4">체력 20% 회복</div>';
    if (Q.kind === 'chest') fb += '<div style="margin-top:6px;font-weight:800;color:' + (Q.ok ? '#4ade80' : '#9aa6c4') + '">🎁 ' + (Q.ok ? '상자 보상: ' + esc(Q.reward) : '이번 칸은 보상 없음') + '</div>';
    if (Q.kind === 'level' && !Q.ok) fb += '<div style="margin-top:6px;color:#c4b5fd;font-weight:700">해설을 읽고 비슷한 문제에 다시 도전! 맞히면 강화 2개 중 선택</div>';
    if (Q.kind === 'retry' && !Q.ok) fb += '<div style="margin-top:6px;color:#9aa6c4">이번에는 강화 1개만 받을 수 있어요. 해설을 꼭 기억하기!</div>';
    fb += '</div>';
    $('q-fb').innerHTML = fb;
    var nb = $('q-next');
    nb.classList.remove('hidden');
    nb.disabled = true;
    clearTimeout(qNextTimer);
    qNextTimer = setTimeout(function () {
      nb.disabled = false;
      // 맞힌 경우에는 잠시 뒤 자동으로 넘어감
      if (Q.ok) qNextTimer = setTimeout(function () { if (G && G.q === Q) qNext(); }, 1100);
    }, Q.ok ? 300 : 1500);
  };
  function qNext() {
    if (!G || G.mode !== 'question' || !G.q || !G.q.answered || $('q-next').disabled) return;
    $('o-q').classList.add('hidden');
    afterQuestion();
  }
  hooks.onUpgrade = function (opts, title) {
    $('up-tag').textContent = title || '강화 선택';
    $('up-sub').textContent = 'Lv.' + G.lv + (G.pending > 1 ? ' · 남은 레벨 업 ' + (G.pending - 1) : '');
    $('up-list').innerHTML = opts.map(function (o, i) {
      var def, nm, ds, fact = '', lvt;
      if (o.kind === 'w') { def = WEAPONS[o.key]; nm = def.name; ds = def.desc[o.lv - 1]; fact = QB.RULES[def.rule].name + ' · ' + def.fact; lvt = o.lv === 1 ? '새 무기' : 'Lv.' + o.lv; }
      else if (o.kind === 'p') { def = PASSIVES[o.key]; nm = def.name; ds = def.desc; lvt = 'Lv.' + o.lv; }
      else { def = { color: '#90e0ef', icon: '💧' }; nm = '물 한 잔'; ds = '체력 40 회복'; lvt = ''; }
      return '<button class="up" data-i="' + i + '"><div class="ic" style="background:' + def.color + '">' + def.icon + '</div><div>' +
        '<div class="nm">' + esc(nm) + (lvt ? '<span class="lv">' + lvt + '</span>' : '') + '</div><div class="ds">' + esc(ds) + '</div>' +
        (fact ? '<div class="fact">' + esc(fact) + '</div>' : '') + '</div></button>';
    }).join('');
    Array.prototype.forEach.call($('up-list').children, function (b) { b.onclick = function () { $('o-up').classList.add('hidden'); chooseUpgrade(+b.dataset.i); }; });
    $('o-up').classList.remove('hidden');
  };
  hooks.onResume = function () { last = performance.now(); acc = 0; };
  hooks.onOver = function (cleared) {
    $('pauseBtn').classList.add('hidden');
    var g = G, correct = g.answers.filter(function (a) { return a.ok; }).length;
    var run = { stage: g.stage, score: g.score, time: Math.round(g.t), cleared: cleared, answers: g.answers, kills: g.kills, maxCombo: g.maxCombo };
    setTimeout(function () {
      Store.saveRun(run).then(function (r) { showResult(g, cleared, correct, r || {}); });
    }, cleared ? 300 : 900);
    if (cleared) Snd.play('clear'); else Snd.play('no');
  };
  function showResult(g, cleared, correct, r) {
    $('res-title').innerHTML = cleared ? '🎉 ' + g.stage + '단계 클리어!' : '😵 쓰러졌어요… (' + fmtT(g.t) + ')';
    $('res-score').textContent = g.score.toLocaleString() + '점';
    $('res-best').textContent = r.newBest ? '🏆 내 최고 기록 갱신!' : r.stageBest ? '⭐ 이 단계 최고 기록!' : '';
    var accp = g.answers.length ? Math.round(correct / g.answers.length * 100) : 0;
    var items = [['버틴 시간', fmtT(g.t)], ['처치', g.kills.toLocaleString()], ['정답', correct + ' / ' + g.answers.length],
                 ['정답률', accp + '%'], ['최대 콤보', g.maxCombo], ['오답 정복', '+' + (r.conqueredNow || 0)]];
    if (cleared) items.push(['클리어 보너스', '+' + g.clearBonus.toLocaleString()]);
    $('res-grid').innerHTML = items.map(function (s) { return '<div class="stat"><div class="v">' + s[1] + '</div><div class="k">' + s[0] + '</div></div>'; }).join('');
    var wrong = g.answers.filter(function (a) { return !a.ok; });
    if (wrong.length) {
      $('res-wrong').innerHTML = '<details open><summary>이번에 틀린 문제 ' + wrong.length + '개 (오답 노트에 저장됨)</summary>' +
        wrong.map(function (a) {
          var q = QB.get(a.id, function () { return 0.5; });
          if (!q) return '';
          return '<div class="wrong-item"><div class="q">' + q.prompt + '</div><div class="a">정답: ' + esc(q.opts[q.ans]) +
            (q.exp.chain ? ' · ' + esc(q.exp.chain) : '') + '</div><div class="x">' + esc(q.exp.rules) + (q.exp.note ? ' — ' + esc(q.exp.note) : '') +
            ' <b>(학습지 ' + q.exp.pages.join('·') + '쪽)</b></div></div>';
        }).join('') + '</details>';
    } else $('res-wrong').innerHTML = g.answers.length ? '<p class="newbest">이번 판 문제를 모두 맞혔어요! 👏</p>' : '';
    // 이번 판 약점 규칙
    var byRule = {};
    g.answers.forEach(function (a) { QB.rulesOf(a.id).forEach(function (r) { var m = byRule[r] || (byRule[r] = [0, 0]); if (a.ok) m[0]++; m[1]++; }); });
    var worst = Object.keys(byRule).filter(function (r) { return byRule[r][0] < byRule[r][1]; })
      .sort(function (a, b) { return (byRule[a][0] / byRule[a][1]) - (byRule[b][0] / byRule[b][1]); })[0];
    if (worst) $('res-wrong').innerHTML = '<p class="note" style="font-size:15px">📖 이번 판 약점: <b style="color:#ff8fb1">' + esc(QB.RULES[worst].name) + '</b> (' + byRule[worst][0] + '/' + byRule[worst][1] + ') → 학습지 ' + QB.RULES[worst].page + '쪽 다시 보기</p>' + $('res-wrong').innerHTML;
    if (cleared && g.stage < 5) $('res-best').textContent += (($('res-best').textContent) ? ' · ' : '') + (g.stage + 1) + '단계가 열렸어요!';
    $('o-result').classList.remove('hidden');
  }

  function pause() {
    if (!G || G.mode !== 'play' || G.over) return;
    G.mode = 'pause';
    $('p-info').textContent = G.stage + '단계 · ' + fmtT(G.t) + ' · ' + G.score.toLocaleString() + '점 · Lv.' + G.lv;
    $('o-pause').classList.remove('hidden');
  }
  function resume() {
    if (!G || G.mode !== 'pause') return;
    $('o-pause').classList.add('hidden');
    G.mode = 'play'; hooks.onResume();
  }
  function quitToMenu() {
    if (!G) return openMenu();
    var g = G;
    var run = { stage: g.stage, score: g.score, time: Math.round(g.t), cleared: false, answers: g.answers, kills: g.kills, maxCombo: g.maxCombo };
    g.over = true;
    Store.saveRun(run).then(openMenu);
  }

  function bindUI() {
    $('m-logout').onclick = function () { Store.logout().then(function () { show('s-login'); }); };
    $('m-rank').onclick = openRank;
    $('m-notes').onclick = openNotes;
    $('m-help').onclick = function () { openHelp(null); };
    $('m-sound').onclick = toggleSound;
    $('p-sound').onclick = toggleSound;
    Array.prototype.forEach.call(document.querySelectorAll('.back'), function (b) {
      b.onclick = function () {
        if (b.id === 'h-ok' && helpThen) { var s = helpThen; helpThen = null; startGame(s); return; }
        openMenu();
      };
    });
    $('q-next').onclick = qNext;
    $('pauseBtn').onclick = pause;
    $('p-resume').onclick = resume;
    $('p-quit').onclick = function () { $('o-pause').classList.add('hidden'); quitToMenu(); };
    $('res-retry').onclick = function () { startGame(lastStage); };
    $('res-menu').onclick = openMenu;

    window.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      keys[e.code] = true;
      if (G && G.mode === 'question') {
        var n = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[e.code];
        if (n !== undefined && !G.q.answered) answer(n);
        else if ((e.code === 'Enter' || e.code === 'Space') && G.q.answered) qNext();
        e.preventDefault();
      } else if (G && G.mode === 'upgrade') {
        var m = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[e.code];
        if (m !== undefined && G.upOpts && G.upOpts[m]) { $('o-up').classList.add('hidden'); chooseUpgrade(m); }
        e.preventDefault();
      } else if (G && (e.code === 'KeyP' || e.code === 'Escape')) {
        if (G.mode === 'play') pause(); else if (G.mode === 'pause') resume();
      } else if (G && G.mode === 'play' && e.code.indexOf('Arrow') === 0) e.preventDefault();
      updateKeyInput();
    });
    window.addEventListener('keyup', function (e) { keys[e.code] = false; updateKeyInput(); });
    window.addEventListener('blur', function () { for (var k in keys) keys[k] = false; updateKeyInput(); pause(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) pause(); });

    cv.addEventListener('pointerdown', function (e) {
      if (!G || G.mode !== 'play') return;
      joy.active = true; joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY;
      input.x = input.y = 0;
      try { cv.setPointerCapture(e.pointerId); } catch (er) { /* 무시 */ }
    });
    cv.addEventListener('pointermove', function (e) {
      if (!joy.active || e.pointerId !== joy.id) return;
      var dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, l = Math.hypot(dx, dy);
      if (l > 50) { joy.ox += dx / l * (l - 50); joy.oy += dy / l * (l - 50); dx = e.clientX - joy.ox; dy = e.clientY - joy.oy; l = 50; }
      input.x = l > 6 ? dx / 50 : 0; input.y = l > 6 ? dy / 50 : 0;
    });
    function endJoy(e) { if (e.pointerId !== joy.id) return; joy.active = false; input.x = input.y = 0; updateKeyInput(); }
    cv.addEventListener('pointerup', endJoy);
    cv.addEventListener('pointercancel', endJoy);
    window.addEventListener('resize', function () { resize(); bgTile = null; });
  }

  /* ───────── 메인 루프 ───────── */
  var STEP = 1 / 60, last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (ts - last) / 1000 || 0);
    last = ts;
    if (G && G.mode === 'play' && !G.over) {
      acc += dt;
      var n = 0;
      while (acc >= STEP && n < 6) {
        step(STEP); acc -= STEP; n++;
        if (G.mode !== 'play') { acc = 0; break; }
      }
      if (n >= 6) acc = 0;
    }
    render();
  }

  /* ───────── 시뮬레이션 (난이도 조정용) ───────── */
  function kq(ans) { return ans.length; }
  function runSim() {
    var N = +params.get('sim') || 5, accP = params.has('acc') ? +params.get('acc') : 0.7, stage = +params.get('stage') || 1;
    var results = [], qTypes = {};
    var simHooks = {
      onQuestion: function (Q) {
        qTypes[Q.q.type] = (qTypes[Q.q.type] || 0) + 1;
        var ok = R() < accP;
        answer(ok ? Q.q.ans : (Q.q.ans + 1) % 3);
      },
      onAnswer: function () { afterQuestion(); },
      onUpgrade: function (opts) {
        if (G.noup) { chooseUpgrade(0); return; }
        var best = 0, bs = -1;
        opts.forEach(function (o, i) {
          var s = R() * 0.5;
          if (o.kind === 'w') s += G.w[o.key] ? 2 : (Object.keys(G.w).length < 4 ? 3 : 1.2);
          else if (o.kind === 'p') s += o.key === 'armor' ? 1.5 : 1;
          if (s > bs) { bs = s; best = i; }
        });
        chooseUpgrade(best);
      },
      onResume: function () {}, onOver: function () {}
    };
    hooks = simHooks;
    var t0 = performance.now();
    for (var i = 0; i < N; i++) {
      G = newRun(stage, null);
      G.noup = params.has('noup');
      var steps = 0, hp4 = null, lv2 = null, bossT = null, nextMark = 30;
      while (!G.over && steps < 40000) {
        step(1 / 30); steps++;
        if (G.t >= nextMark) {   // 30초마다 전투력과 '보통 적 1마리 처치 시간' 기록
          var pw = powerIndex();
          G.st.pow.push(Math.round(pw)); G.st.ttk.push(+(normalHp(G.t, G.stage) / pw).toFixed(2));
          nextMark += 30;
        }
        if (hp4 === null && G.t >= 240) hp4 = Math.round(G.p.hp);
        if (lv2 === null && G.t >= 120) lv2 = G.lv;
        if (G.bossDown && bossT === null) bossT = Math.round(G.t);
      }
      results.push({ pow: G.st.pow, ttk: G.st.ttk, kq: kq(G.answers), xpT: Math.round(G.xpTotal), bossHp: G.boss ? +(G.boss.hp / G.boss.maxhp).toFixed(2) : null, cleared: G.cleared, t: Math.round(G.t), lv: G.lv, lv2: lv2, kills: G.kills, score: G.score, hp: Math.round(G.p.hp), hp4: hp4,
                     bossT: bossT, maxE: G.maxEnemies, q: G.answers.length, w: Object.keys(G.w).map(function (k) { return k + G.w[k].lv; }).join(','),
                     pas: Object.keys(G.pas).map(function (k) { return k + G.pas[k]; }).join(',') });
    }
    var out = { stage: stage, acc: accP, ms: Math.round(performance.now() - t0), qTypes: qTypes, results: results,
                clearRate: results.filter(function (r) { return r.cleared; }).length / N,
                avgLv: +(results.reduce(function (s, r) { return s + r.lv; }, 0) / N).toFixed(1),
                avgScore: Math.round(results.reduce(function (s, r) { return s + r.score; }, 0) / N),
                bossKill: results.filter(function (r) { return r.bossT; }).length / N };
    var pre = document.createElement('pre'); pre.id = 'sim-out'; pre.textContent = JSON.stringify(out);
    document.body.appendChild(pre);
  }

  /* ───────── 시작 ───────── */
  resize();
  if (SIM) {
    try { runSim(); } catch (e) { var pe = document.createElement('pre'); pe.id = 'sim-out'; pe.textContent = 'ERROR ' + e.message + '\n' + e.stack; document.body.appendChild(pe); }
    return;
  }
  Snd.on = Store.opt('sound') !== 0;
  initLogin();
  bindUI();
  if (Store.current()) { openMenu(); Store.sync().then(function () { if (!G) kickIfRemoved(); }); } else show('s-login');
  requestAnimationFrame(frame);

  // 디버그용(콘솔): 현재 상태 확인
  if (params.has('debug')) window.__eumun = {
    get G() { return G; }, Store: Store, CONFIG: CONFIG,
    // 점검용: 게임 시간을 sec초 진행 (문제가 뜨면 멈춤)
    advance: function (sec, auto) {
      var n = Math.round(sec * 60);
      while (n-- > 0 && G && !G.over) {
        if (G.mode === 'play') step(STEP);
        else if (auto && G.mode === 'question') { if (!G.q.answered) answer(G.q.q.ans); $('o-q').classList.add('hidden'); afterQuestion(); }
        else if (auto && G.mode === 'upgrade') { $('o-up').classList.add('hidden'); chooseUpgrade(0); }
        else break;
      }
      render();
      return G && { t: Math.round(G.t), mode: G.mode, lv: G.lv, hp: Math.round(G.p.hp), enemies: G.enemies.length, score: G.score };
    }
  };
})();
