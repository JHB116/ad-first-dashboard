/* 광고 신규 실적 대시보드 — 공식 산식 (화면과 테스트가 함께 쓴다)
 * 브라우저: window.AdCalc / Node: require('./calc.js')
 * 원칙: 합계형 지표는 기간 합 ÷ 데이터 일수, 비율·CPA 는 합계 ÷ 합계 (일평균의 평균 X)
 */
(function (root) {
  'use strict';

  const TYPES = ['브랜드검색광고', '사이트검색광고', '쇼핑검색광고', 'DA', 'DA(페이먼츠)', '메시지', 'PA'];
  const TOTAL = '합계';
  const ROW_METS = ['cost', 'uv', 'uvn', 'join', 'fp', 'fpr', 'fpn', 'nb', 'nrev', 'buy', 'rev', 'wb', 'nrv'];

  // 화면 지표(추이 · 첫구매 진단 카드 순서 — 8개 + 8개) — kind: money(원) · count(명) · cpa(원/명) · ratio(0~1) · d: 카드에 쓰는 산식 설명
  const METRICS = [
    { k: 'cost', n: '광고비', kind: 'money', base: ['cost'], f: s => s.cost },
    { k: 'join', n: '가입', kind: 'count', base: ['join'], f: s => s.join },
    { k: 'jcpa', n: '가입CPA', d: '광고비 ÷ 가입', kind: 'cpa', base: ['cost', 'join'], f: s => div(s.cost, s.join), lowerBetter: true },
    { k: 'jr', n: '가입률', d: '가입 ÷ 비회원UV', kind: 'ratio', base: ['join', 'uvn'], f: s => div(s.join, s.uvn) },
    { k: 'fp', n: '첫구매객수', kind: 'count', base: ['fp'], f: s => s.fp },
    { k: 'fpr', n: '첫구매거래액', kind: 'money', base: ['fpr'], f: s => s.fpr },
    { k: 'fcpa', n: '첫구매CPA', d: '광고비 ÷ 첫구매객수', kind: 'cpa', base: ['cost', 'fp'], f: s => div(s.cost, s.fp), lowerBetter: true },
    { k: 'fpv', n: '첫구매전환율', d: '첫구매객수 ÷ 비회원UV', kind: 'ratio', base: ['fp', 'uvn'], f: s => div(s.fp, s.uvn) },
    { k: 'fpj', n: '가입첫구매전환율', d: '첫구매객수 ÷ 가입자수', kind: 'ratio', base: ['fp', 'join'], f: s => div(s.fp, s.join) },
    { k: 'nb', n: '순결제신규고객수', kind: 'count', base: ['nb'], f: s => s.nb },
    { k: 'nrev', n: '순결제신규거래액', kind: 'money', base: ['nrev'], f: s => s.nrev },
    { k: 'uv', n: 'UV', kind: 'count', base: ['uv'], f: s => s.uv },
    { k: 'uvn', n: '비회원UV', kind: 'count', base: ['uvn'], f: s => s.uvn },
    { k: 'nrv', n: '순결제거래액', kind: 'money', base: ['nrv'], f: s => s.nrv },
    { k: 'roas', n: '순결제ROAS', d: '순결제거래액 ÷ 광고비', kind: 'ratio', base: ['nrv', 'cost'], f: s => div(s.nrv, s.cost) },
    { k: 'fpa', n: '첫구매객단가', d: '첫구매거래액 ÷ 첫구매객수', kind: 'cpa', base: ['fpr', 'fp'], f: s => div(s.fpr, s.fp) },   // cpa 와 같은 원/명(만원 표기), 높을수록 좋음
  ];
  // 드릴다운 · 첫구매 진단(리뷰)에만 쓰는 보조 지표
  const EXTRA = [
    { k: 'fpu', n: 'UV 첫구매전환율', d: '첫구매객수 ÷ UV(전체)', kind: 'ratio', base: ['fp', 'uv'], f: s => div(s.fp, s.uv) },   // 비회원UV 가 없는 기간의 리뷰용
    { k: 'fpn', n: '첫구매(순결제)', kind: 'count', base: ['fpn'], f: s => s.fpn },
    { k: 'fps', n: '첫구매 비중', kind: 'ratio', base: ['fp', 'buy'], f: s => div(s.fp, s.buy) },   // 첫구매 ÷ 구매고객(총결제)
    { k: 'buy', n: '구매고객수', kind: 'count', base: ['buy'], f: s => s.buy },   // 카드에서는 뺌 — 첫구매 비중 · 구성 효과 분모용
  ];
  const METRIC = Object.fromEntries([...METRICS, ...EXTRA].map(m => [m.k, m]));

  function div(a, b) { return b ? a / b : null; }
  function pct(a, b) { return (a == null || b == null || !b || !isFinite(a) || !isFinite(b)) ? null : (a / b - 1) * 100; }

  // ── 날짜 ───────────────────────────────────────────────────────────
  const DAY = 864e5;
  function dnum(iso) { return Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY); }
  function iso(n) { return new Date(n * DAY).toISOString().slice(0, 10); }
  function dow(n) { return (new Date(n * DAY).getUTCDay()); } // 0=일
  function monthDays(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); } // m 1~12
  const WD = ['일', '월', '화', '수', '목', '금', '토'];

  // 공휴일(요일 보정에서 주말과 같이 취급) — 필요하면 추가
  const HOLIDAYS = {
    '2024-01-01': '신정', '2024-02-09': '설날', '2024-02-10': '설날', '2024-02-11': '설날', '2024-02-12': '대체공휴일',
    '2024-03-01': '삼일절', '2024-04-10': '총선', '2024-05-05': '어린이날', '2024-05-06': '대체공휴일', '2024-05-15': '부처님오신날',
    '2024-06-06': '현충일', '2024-08-15': '광복절', '2024-09-16': '추석', '2024-09-17': '추석', '2024-09-18': '추석',
    '2024-10-01': '국군의날', '2024-10-03': '개천절', '2024-10-09': '한글날', '2024-12-25': '성탄절',
    '2025-01-01': '신정', '2025-01-27': '임시공휴일', '2025-01-28': '설날', '2025-01-29': '설날', '2025-01-30': '설날',
    '2025-03-01': '삼일절', '2025-03-03': '대체공휴일', '2025-05-05': '어린이날·부처님오신날', '2025-05-06': '대체공휴일',
    '2025-06-03': '대선', '2025-06-06': '현충일', '2025-08-15': '광복절', '2025-10-03': '개천절', '2025-10-05': '추석',
    '2025-10-06': '추석', '2025-10-07': '추석', '2025-10-08': '대체공휴일', '2025-10-09': '한글날', '2025-12-25': '성탄절',
    '2026-01-01': '신정', '2026-02-16': '설날', '2026-02-17': '설날', '2026-02-18': '설날', '2026-03-01': '삼일절',
    '2026-03-02': '대체공휴일', '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일',
    '2026-06-03': '지방선거', '2026-06-06': '현충일', '2026-08-15': '광복절', '2026-08-17': '대체공휴일',
    '2026-09-24': '추석', '2026-09-25': '추석', '2026-09-26': '추석', '2026-10-03': '개천절', '2026-10-05': '대체공휴일',
    '2026-10-09': '한글날', '2026-12-25': '성탄절',
  };
  function isOff(n) { const w = dow(n); return w === 0 || w === 6 || !!HOLIDAYS[iso(n)]; }

  // 차트 주석 — 배경 이벤트
  const EVENTS = [
    { date: '2026-07-01', label: '20% 앱전용 쿠폰' },
    { date: '2026-08-01', label: '웰컴백 쿠폰 앱전용' },
  ];

  // ── 데이터셋 ───────────────────────────────────────────────────────
  // 백업의 row / af 섹션 → 타입 배열로 (dims: 값 목록, f: 인덱스·지표 배열)
  function prepare(sec, mets) {
    if (!sec) return null;
    const n = sec.n != null ? sec.n : sec.f.d.length;
    const ds = {
      dates: sec.dates, dn: Int32Array.from(sec.dates.map(dnum)), n,
      dims: sec.dims, dimKeys: Object.keys(sec.dims), mets: mets.slice(),
      f: {}, byNum: new Map(),
    };
    ds.dates.forEach((d, i) => ds.byNum.set(ds.dn[i], i));
    ds.f.d = Int32Array.from(sec.f.d);
    for (const k of ds.dimKeys) ds.f[k] = Int32Array.from(sec.f[k]);
    for (const m of ds.mets) ds.f[m] = sec.f[m] ? Float64Array.from(sec.f[m]) : new Float64Array(n);
    // 지표별 '데이터 없음' 날짜 (그 날짜 원천에 컬럼이 없었음) — 합계가 0 이 아니라 NaN 이 된다
    ds.na = {};
    for (const [m, list] of Object.entries(sec.na || {})) {
      const a = new Uint8Array(ds.dates.length);
      for (const d of list) { const i = ds.byNum.get(dnum(d)); if (i != null) a[i] = 1; }
      ds.na[m] = a;
    }
    // 백업에 지표 컬럼이 아예 없으면(예전 백업) 모든 날짜 '데이터 없음'
    for (const m of ds.mets) if (!sec.f[m]) ds.na[m] = new Uint8Array(ds.dates.length).fill(1);
    return ds;
  }

  // 조건(dim → Set 값)에 맞는 행만 · 그룹 키 함수로 일자별 합계
  // 반환: Map(groupKey → {met: Float64Array(날짜수)})
  function daily(ds, { where = null, group = null, mets = ds.mets } = {}) {
    const nd = ds.dates.length, out = new Map();
    const conds = where ? Object.entries(where).filter(([, v]) => v).map(([k, v]) => [ds.f[k], maskOf(ds.dims[k], v)]) : [];
    const gk = group ? (typeof group === 'function' ? group : (i => ds.f[group][i])) : (() => '_');
    const F = mets.map(m => ds.f[m]);
    for (let i = 0; i < ds.n; i++) {
      let ok = true;
      for (const [col, mask] of conds) if (!mask[col[i]]) { ok = false; break; }
      if (!ok) continue;
      const key = gk(i);
      if (key == null) continue;
      let o = out.get(key);
      if (!o) { o = {}; for (const m of mets) o[m] = new Float64Array(nd); withNa(o, ds.na); out.set(key, o); }
      const d = ds.f.d[i];
      for (let j = 0; j < mets.length; j++) o[mets[j]][d] += F[j][i];
    }
    return out;
  }
  function maskOf(vals, sel) {
    const s = sel instanceof Set ? sel : new Set(sel);
    return Uint8Array.from(vals.map(v => s.has(v) ? 1 : 0));
  }
  function withNa(o, na) { Object.defineProperty(o, '_na', { value: na || {}, enumerable: false }); return o; }
  function addSeries(list, mets, nd) {
    const o = {}; for (const m of mets) { o[m] = new Float64Array(nd); for (const s of list) if (s) { const a = s[m]; for (let i = 0; i < nd; i++) o[m][i] += a[i]; } }
    const src = list.find(s => s && s._na);
    return withNa(o, src ? src._na : {});
  }
  // 날짜 집합 중 하루라도 '데이터 없음'이면 그 지표의 기간 값은 없음
  function naIn(na, m, idx) { const a = na && na[m]; if (!a) return false; for (const i of idx) if (a[i]) return true; return false; }

  // ── 기간 ───────────────────────────────────────────────────────────
  // ISO 주(월~일), 표시 월·주차는 그 주 목요일 기준
  function weekInfo(n) {
    const mon = n - ((dow(n) + 6) % 7), thu = mon + 3, t = iso(thu);
    const y = +t.slice(0, 4), m = +t.slice(5, 7), dd = +t.slice(8, 10);
    return { mon, key: iso(mon), y, m, w: Math.ceil(dd / 7) };
  }
  // 데이터 날짜(인덱스)들을 월/주/일 기간으로 묶는다
  function periods(ds, grain, valid = null) {
    const map = new Map(), list = [];
    for (let i = 0; i < ds.dates.length; i++) {
      if (valid && !valid[i]) continue;
      const n = ds.dn[i], d = ds.dates[i];
      let key, label, short, y, m, start, end;
      if (grain === 'month') {
        y = +d.slice(0, 4); m = +d.slice(5, 7); key = d.slice(0, 7);
        label = `${String(y).slice(2)}.${String(m).padStart(2, '0')}`; short = label;
        start = dnum(`${key}-01`); end = start + monthDays(y, m) - 1;
      } else if (grain === 'week') {
        const w = weekInfo(n); y = w.y; m = w.m; key = w.key;
        label = `${String(y).slice(2)}년 ${m}월 ${w.w}주차`; short = `${m}/${w.w}주`;
        start = w.mon; end = w.mon + 6;
      } else {
        y = +d.slice(0, 4); m = +d.slice(5, 7); key = d;
        label = `${d.slice(2).replace(/-/g, '.')}(${WD[dow(n)]})`; short = `${m}/${+d.slice(8, 10)}`;
        start = end = n;
      }
      let p = map.get(key);
      if (!p) { p = { key, label, short, y, m, start, end, idx: [] }; map.set(key, p); list.push(p); }
      p.idx.push(i);
    }
    list.sort((a, b) => a.start - b.start);
    for (const p of list) {
      p.calDays = p.end - p.start + 1;
      p.lastN = ds.dn[p.idx[p.idx.length - 1]];
      p.partial = p.lastN < p.end;    // 진행 중(부분) 기간
    }
    return list;
  }
  // 비교 기간의 데이터 날짜 인덱스
  //  - 일·주: 전년 = 364일 전 같은 요일, 전기 = 1일/7일 전
  //  - 월: 전년 = 전년 같은 월, 전기 = 전월. 진행 중인 월이면 같은 일자(1일~N일)까지만
  function compareIdx(ds, p, grain, cmp, valid = null) {
    const out = [];
    const take = n => { const i = ds.byNum.get(n); if (i != null && (!valid || valid[i])) out.push(i); };
    if (grain === 'month') {
      let y = p.y, m = p.m;
      if (cmp === 'yoy') y -= 1; else { m -= 1; if (!m) { m = 12; y -= 1; } }
      const md = monthDays(y, m), lim = p.partial ? Math.min(md, p.lastN - p.start + 1) : md;
      const s = dnum(`${y}-${String(m).padStart(2, '0')}-01`);
      for (let k = 0; k < lim; k++) take(s + k);
    } else {
      const shift = cmp === 'yoy' ? 364 : (grain === 'week' ? 7 : 1);
      for (const i of p.idx) take(ds.dn[i] - shift);
    }
    return out;
  }
  // 날짜 범위(포함) → 데이터 날짜 인덱스
  function rangeIdx(ds, from, to, valid = null) {
    const a = typeof from === 'string' ? dnum(from) : from, b = typeof to === 'string' ? dnum(to) : to, out = [];
    for (let i = 0; i < ds.dates.length; i++) if (ds.dn[i] >= a && ds.dn[i] <= b && (!valid || valid[i])) out.push(i);
    return out;
  }

  // ── 합계 · 지표 ────────────────────────────────────────────────────
  function sumIdx(series, idx, mets) {
    const s = {}, na = series._na;
    for (const m of mets) {
      if (naIn(na, m, idx)) { s[m] = NaN; continue; }
      let v = 0; const a = series[m]; for (const i of idx) v += a[i]; s[m] = v;
    }
    return s;
  }
  // 합계형은 mode==='avg' 이면 ÷일수, CPA·비율은 합계÷합계
  function value(metric, sums, days, mode) {
    if (!days) return null;
    const v = metric.f(sums);
    if (v == null || Number.isNaN(v)) return null;
    if ((metric.kind === 'money' || metric.kind === 'count') && mode === 'avg') return v / days;
    return v;
  }
  function seriesValues(metric, series, plist, mode) {
    return plist.map(p => value(metric, sumIdx(series, p.idx, metric.base || ROW_METS), p.idx.length, mode));
  }

  // ── 추이(보정): 26년 7~8월에 빠진 만큼을 새 기본으로 ─────────────────
  // 2026-07-01(20% 앱전용 쿠폰) 이후 실적을 그 전 날짜와 비교할 때, 비교 값에 보정 계수를 곱해 낮춘다. 실적(현재 값)은 바꾸지 않는다
  const SHOCK = { from: '2026-07-01', b0: '2026-07-01', b1: '2026-08-31', p0: '2026-01-01', p1: '2026-06-30', year: 2026 };
  const SHOCK_FIXED = new Set(['cost']);   // 광고비는 우리가 정하는 값이라 보정하지 않는다
  // 보정 계수 — 지표 · 비교 연도(refYear)마다 하나. yoy = 26년 7~8월 ÷ 비교 연도 7~8월 (데이터가 두 해 모두 있는 날짜끼리)
  //  basis 'yoy': 계수 = yoy · 'trend': yoy ÷ (26년 1~6월 ÷ 비교 연도 1~6월) — 쿠폰 전부터 있던 증감은 빼고 쿠폰 뒤 추가로 빠진 몫만
  //  나빠진 쪽만 보정(CPA 는 오른 만큼, 그 외는 빠진 만큼) — 좋아졌으면 1. 비교할 값이 없으면 null
  function shockFactor(ds, metric, series, refYear, basis = 'yoy') {
    const y = refYear >= SHOCK.year ? SHOCK.year - 1 : refYear;   // 26년 상반기와 비교할 때(27년)는 전년(25년) 대비 빠진 비율
    const ratio = (a, b) => {
      const cur = [], ref = [];
      for (const i of rangeIdx(ds, a, b)) {
        const d = ds.dates[i], j = d.slice(5) === '02-29' ? null : ds.byNum.get(dnum(sameDateIn(d, y)));
        if (j != null) { cur.push(i); ref.push(j); }
      }
      const c = value(metric, sumIdx(series, cur, metric.base), cur.length, 'avg'), p = value(metric, sumIdx(series, ref, metric.base), ref.length, 'avg');
      return c == null || p == null || !(c > 0) || !(p > 0) ? null : c / p;
    };
    const yoy = ratio(SHOCK.b0, SHOCK.b1), pre = ratio(SHOCK.p0, SHOCK.p1);
    if (SHOCK_FIXED.has(metric.k)) return { yoy, pre, raw: 1, k: 1, fixed: true };
    const raw = basis === 'trend' ? (yoy != null && pre != null ? yoy / pre : null) : yoy;
    return { yoy, pre, raw, k: raw == null ? null : metric.lowerBetter ? Math.max(1, raw) : Math.min(1, raw), fixed: false };
  }
  // 비교 날짜 중 보정할 것 — 비교 날짜는 쿠폰 전, 짝이 되는 실적 날짜(toCur)는 쿠폰 뒤
  function shockIdx(ds, idx, toCur) {
    const t = dnum(SHOCK.from);
    return idx.filter(i => ds.dn[i] < t && toCur(ds.dn[i]) >= t);
  }
  // 보정한 비교 값 = 보정할 날짜의 분자(base[0])에 계수를 곱해 다시 합산. kOf(연도) = 계수, null 이면 값 없음
  function shockValue(ds, metric, series, idx, adj, mode, kOf) {
    const s = sumIdx(series, idx, metric.base), m = metric.base[0];
    for (const i of adj) {
      const k = kOf(+ds.dates[i].slice(0, 4));
      if (k == null) return null;
      s[m] += (k - 1) * series[m][i];
    }
    return value(metric, s, idx.length, mode);
  }

  // ── 드릴다운 트리 ───────────────────────────────────────────────────
  // 날짜 집합 여러 개(sets[0]=현재, [1]=비교 …)에 대해 dims 순서대로 단계별 합계
  // 노드 키 = 값 인덱스를 '|' 로 이은 접두사. 노드.s[k] = k번째 집합의 합계
  function tree(ds, { where = null, dims, sets, mets = ds.mets, rowFilter = null }) {
    const nd = ds.dates.length, K = sets.length;
    const slots = sets.map(set => { const a = new Uint8Array(nd); for (const i of set) a[i] = 1; return a; });
    const conds = where ? Object.entries(where).filter(([, v]) => v).map(([k, v]) => [ds.f[k], maskOf(ds.dims[k], v)]) : [];
    const cols = dims.map(k => ds.f[k]), F = mets.map(m => ds.f[m]);
    const nodes = new Map(), total = sets.map(() => zero(mets));
    const hit = new Int8Array(K);
    for (let i = 0; i < ds.n; i++) {
      const d = ds.f.d[i];
      let any = false;
      for (let k = 0; k < K; k++) { hit[k] = slots[k][d]; if (hit[k]) any = true; }
      if (!any) continue;
      let ok = true;
      for (const [col, mask] of conds) if (!mask[col[i]]) { ok = false; break; }
      if (!ok || (rowFilter && !rowFilter(i))) continue;
      let key = '';
      for (let L = 0; L < cols.length; L++) {
        key = L ? key + '|' + cols[L][i] : String(cols[L][i]);
        let node = nodes.get(key);
        if (!node) { node = { key, level: L, dim: dims[L], v: ds.dims[dims[L]][cols[L][i]], s: sets.map(() => zero(mets)) }; nodes.set(key, node); }
        for (let k = 0; k < K; k++) if (hit[k]) { const tgt = node.s[k]; for (let j = 0; j < mets.length; j++) tgt[mets[j]] += F[j][i]; }
      }
      for (let k = 0; k < K; k++) if (hit[k]) for (let j = 0; j < mets.length; j++) total[k][mets[j]] += F[j][i];
    }
    // '데이터 없음' 날짜가 낀 집합의 지표는 NaN
    sets.forEach((set, k) => {
      for (const m of mets) if (naIn(ds.na, m, set)) { total[k][m] = NaN; for (const n of nodes.values()) n.s[k][m] = NaN; }
    });
    return { nodes, total, days: sets.map(s => s.length) };
  }
  function zero(mets) { const o = {}; for (const m of mets) o[m] = 0; return o; }
  function children(t, parentKey, level) {
    const out = [];
    for (const n of t.nodes.values()) {
      if (n.level !== level) continue;
      if (level > 0 && n.key.slice(0, n.key.lastIndexOf('|')) !== parentKey) continue;
      out.push(n);
    }
    return out;
  }
  // 노드 키 → 행 필터 (그 노드의 추이 그리기용)
  function keyWhere(ds, dims, key) {
    const parts = key.split('|').map(Number), w = {};
    parts.forEach((ix, L) => { w[dims[L]] = new Set([ds.dims[dims[L]][ix]]); });
    return w;
  }

  // ── 베이스라인 · 계절 기대치 · 요일 보정 ─────────────────────────────
  // series: {buy, fp, uv, ...} 일자 배열. base/recent: 날짜 인덱스 배열. ref*: 비교 연도 같은 구간
  function avgOf(series, idx, mets) { const s = sumIdx(series, idx, mets), n = idx.length; const o = { days: n }; for (const m of mets) o[m] = n ? s[m] / n : null; return o; }
  function weekdaySplit(ds, idx) {
    const off = [], on = [];
    for (const i of idx) (isOff(ds.dn[i]) ? off : on).push(i);
    return { on, off };
  }
  // 베이스라인을 비교구간의 평일/주말·휴일 구성으로 다시 가중
  function weekdayAdjusted(ds, series, baseIdx, recentIdx, mets) {
    const b = weekdaySplit(ds, baseIdx), r = weekdaySplit(ds, recentIdx);
    const aOn = avgOf(series, b.on, mets), aOff = avgOf(series, b.off, mets), n = recentIdx.length, o = { on: r.on.length, off: r.off.length };
    for (const m of mets) {
      if (!n || aOn[m] == null || aOff[m] == null) { o[m] = null; continue; }
      o[m] = (aOn[m] * r.on.length + aOff[m] * r.off.length) / n;
    }
    return o;
  }
  // 기대치 계산에 쓰는 날짜 집합 8개: 베이스라인 · 최근 · 비교 연도 베이스라인 · 비교 연도 최근
  //  + 베이스라인 평일 / 주말·휴일 · 비교 연도 베이스라인 평일 / 주말·휴일. mix = 최근 구간의 [평일, 주말·휴일] 일수
  function expSets(ds, { base, recent, refBase, refRecent }) {
    const b = weekdaySplit(ds, base), rb = weekdaySplit(ds, refBase), r = weekdaySplit(ds, recent), rr = weekdaySplit(ds, refRecent);
    return { sets: [base, recent, refBase, refRecent, b.on, b.off, rb.on, rb.off], mix: [r.on.length, r.off.length], refMix: [rr.on.length, rr.off.length] };
  }
  // 지표 하나의 베이스라인 · 최근 · 기대치. sums[k] · days[k] = expSets 의 집합 k 합계 · 일수 (C.tree 결과를 그대로 넣어도 된다)
  //  기대치(계절) exp = B × (RR ÷ RB) · 기대치(계절·요일보정) expAdj = W × (RR ÷ RW)
  //  W · RW = 베이스라인을 평일 / 주말·휴일 평균으로 나눠 (각 해) 최근 구간의 요일 구성으로 다시 가중한 값
  //  비율 · CPA 는 분자 · 분모 각각의 일평균으로 계산한다(= 분자 기대치 ÷ 분모 기대치)
  function expectRow(metric, sums, days, es) {
    const mets = metric.base;
    const avg = k => { const o = {}; for (const m of mets) o[m] = days[k] ? sums[k][m] / days[k] : null; return o; };
    const adj = (on, off, [nOn, nOff]) => {
      const a = avg(on), b = avg(off), n = nOn + nOff, o = {};
      for (const m of mets) o[m] = (!n || a[m] == null || b[m] == null) ? null : (a[m] * nOn + b[m] * nOff) / n;
      return o;
    };
    const get = o => { for (const m of mets) if (o[m] == null || Number.isNaN(o[m])) return null; const v = metric.f(o); return v == null || !isFinite(v) ? null : v; };
    const b = get(avg(0)), r = get(avg(1)), rb = get(avg(2)), rr = get(avg(3)), w = get(adj(4, 5, es.mix)), rw = get(adj(6, 7, es.refMix));
    const season = (rb && rr != null) ? rr / rb : null;            // 비교 연도 같은 구간 증감 배수
    const exp = (b != null && season != null) ? b * season : null;  // 기대치(계절)
    const seasonAdj = (rw && rr != null) ? rr / rw : null;           // 비교 연도도 요일 보정
    const expAdj = (w != null && seasonAdj != null) ? w * seasonAdj : null;
    // 화면에 쓰는 기대치: 계절·요일보정, 요일 보정을 못 하면(한 구간에 평일이나 주말·휴일이 없음) 계절만
    const ex = expAdj != null ? expAdj : exp;
    return { base: b, recent: r, chg: pct(r, b), refBase: rb, refRecent: rr, season: season == null ? null : (season - 1) * 100,
      exp, vsExp: pct(r, exp), adjBase: w, refAdj: rw, seasonAdj, expAdj, vsExpAdj: pct(r, expAdj),
      ex, vsEx: pct(r, ex), exKind: expAdj != null ? 'adj' : exp != null ? 'season' : null };
  }
  function baseline(ds, series, ranges, keys = ['buy', 'fp', 'fps', 'uv', 'fpu']) {
    const es = expSets(ds, ranges);
    const mets = [...new Set(keys.flatMap(k => METRIC[k].base))];
    const sums = es.sets.map(idx => sumIdx(series, idx, mets)), days = es.sets.map(idx => idx.length);
    const rows = {};
    for (const k of keys) rows[k] = expectRow(METRIC[k], sums, days, es);
    return { rows, sums, days, mix: es.mix, refMix: es.refMix };
  }
  // 날짜를 다른 연도의 같은 월·일로 (2/29 → 2/28)
  function sameDateIn(isoDate, year) {
    let md = isoDate.slice(5);
    if (md === '02-29' && monthDays(year, 2) < 29) md = '02-28';
    return `${year}-${md}`;
  }

  // ── 구성 효과 분해 (shift-share) ───────────────────────────────────
  // items: [{name, b:{buy,fp}, r:{buy,fp}}] (일평균). 비중 R = Σ w_i r_i
  //  구성효과 = Σ (w1-w0) r0 · 내부효과 = Σ w1 (r1-r0)
  function mixDecompose(items) {
    const O0 = items.reduce((a, x) => a + x.b.buy, 0), O1 = items.reduce((a, x) => a + x.r.buy, 0);
    const F0 = items.reduce((a, x) => a + x.b.fp, 0), F1 = items.reduce((a, x) => a + x.r.fp, 0);
    let mix = 0, within = 0;
    // 항목 몫 c = 분자 ÷ 전체 분모 의 변화(F1/O1 − F0/O0) — 합 = R1 − R0 (분모가 0 인데 분자가 있는 항목도 빠짐없이)
    // 구성 효과 = (분모 비중 변화) × 출발 비율, 내부 효과 = c − 구성 효과
    const rows = items.map(x => {
      const w0 = O0 ? x.b.buy / O0 : 0, w1 = O1 ? x.r.buy / O1 : 0;
      const r0 = x.b.buy ? x.b.fp / x.b.buy : 0;
      const c = (O1 ? x.r.fp / O1 : 0) - (O0 ? x.b.fp / O0 : 0);
      const m = (w1 - w0) * r0, wi = c - m;
      mix += m; within += wi;
      return { ...x, w0, w1, r0: x.b.buy ? r0 : null, r1: x.r.buy ? x.r.fp / x.r.buy : null, mix: m, within: wi, dfp: x.r.fp - x.b.fp };
    });
    const R0 = div(F0, O0), R1 = div(F1, O1);
    return { rows, R0, R1, mix, within, F0, F1, O0, O1 };
  }

  // ── 백업 합치기 ────────────────────────────────────────────────────
  // 브라우저에 저장된 백업(base)에 새로 만든 백업(add)을 합친다. add 에 있는 날짜는 add 값으로 교체, 나머지는 base 유지
  //  사이트검색 리포트(siteDates = 사이트검색광고가 리포트 값인 날짜):
  //  - add 가 리포트만으로 만든 백업(partial)이면 그 날짜의 사이트검색광고만 바꾸고, base 에 없는 날짜는 넣지 않는다
  //  - add 가 로우로 날짜를 바꿔도 base 에 리포트 값이 있고 add 에는 없으면 사이트검색광고는 base 값을 유지
  const SITE_TYPE = '사이트검색광고';
  function mergeBackup(base, add) {
    if (!base || !base.row) return add;
    if (!add || !add.row) return base;
    const B = base.row, A = add.row, partial = !!A.partial;
    const bDates = new Set(B.dates), bSite = new Set(B.siteDates || []), aSite = new Set(A.siteDates || []);
    const addDates = new Set(partial ? A.dates.filter(d => bDates.has(d)) : A.dates);
    const isSite = (S, i) => S.f.t && S.dims.t[S.f.t[i]] === SITE_TYPE;
    // 행 단위로 남길지: base 는 add 가 바꾸지 않는 날짜 · 유형, add 는 base 가 지키는 사이트검색광고를 뺀 나머지
    const keepB = (i, d) => !addDates.has(d) || (partial ? !isSite(B, i) : (isSite(B, i) && bSite.has(d) && !aSite.has(d)));
    const keepA = (i, d) => addDates.has(d) && (partial || !(isSite(A, i) && bSite.has(d) && !aSite.has(d)));
    const dimKeys = [...new Set([...Object.keys(B.dims), ...Object.keys(A.dims)])];
    const metKeys = [...new Set([...Object.keys(B.f), ...Object.keys(A.f)])].filter(k => k !== 'd' && !dimKeys.includes(k));
    const dates = [...new Set([...B.dates, ...addDates])].sort();
    const dIx = new Map(dates.map((d, i) => [d, i]));
    // 차원 값 사전 합치기 (광고유형은 고정 순서)
    const dims = {}, remap = { B: {}, A: {} };
    for (const k of dimKeys) {
      const bv = B.dims[k] || ['-'], av = A.dims[k] || ['-'];
      let vals = [...new Set([...bv, ...av])];
      if (k === 't') vals = TYPES.filter(t => vals.includes(t)).concat(vals.filter(t => !TYPES.includes(t)));
      const ix = new Map(vals.map((v, i) => [v, i]));
      dims[k] = vals; remap.B[k] = bv.map(v => ix.get(v)); remap.A[k] = av.map(v => ix.get(v));
    }
    const f = { d: [] };
    for (const k of [...dimKeys, ...metKeys]) f[k] = [];
    const push = (S, side, keep) => {
      const n = S.f.d.length;
      for (let i = 0; i < n; i++) {
        const d = S.dates[S.f.d[i]];
        if (!keep(i, d)) continue;
        f.d.push(dIx.get(d));
        for (const k of dimKeys) f[k].push(S.f[k] ? remap[side][k][S.f[k][i]] : remap[side][k][0]);
        for (const m of metKeys) f[m].push(S.f[m] ? S.f[m][i] : 0);
      }
    };
    push(B, 'B', keepB);
    push(A, 'A', keepA);
    // '데이터 없음' 날짜: base 의 남은 날짜 + add 날짜 (한쪽에 지표 컬럼이 아예 없으면 그쪽 날짜 전부). 리포트만 담은 add 는 '데이터 없음'을 바꾸지 않는다
    const full = partial ? new Set() : addDates;
    const na = {};
    for (const m of metKeys) {
      const set = new Set();
      if (B.f[m]) (B.na && B.na[m] || []).forEach(d => { if (!full.has(d)) set.add(d); });
      else B.dates.forEach(d => { if (!full.has(d)) set.add(d); });
      if (!partial) {
        if (A.f[m]) (A.na && A.na[m] || []).forEach(d => set.add(d));
        else A.dates.forEach(d => set.add(d));
      }
      if (set.size) na[m] = [...set].sort();
    }
    const siteDates = [...new Set([...[...bSite].filter(d => dIx.has(d)), ...[...aSite].filter(d => addDates.has(d))])].sort();
    const sb = (base.source || {}).row || {}, sa = (add.source || {}).row || {};
    const ub = sb.unclassified || {}, ua = sa.unclassified || {};
    const files = [...(sb.files || []), ...(partial ? [] : (sa.files || []))];
    const row = {
      files, file: files.slice(-3).join(', '), rows: f.d.length, from: dates[0], to: dates[dates.length - 1], days: dates.length,
      unclassified: partial ? ub : { rows: (ub.rows || 0) + (ua.rows || 0), cost: (ub.cost || 0) + (ua.cost || 0), join: (ub.join || 0) + (ua.join || 0),
        adtypes: [...new Set([...(ub.adtypes || []), ...(ua.adtypes || [])])] },
      na: Object.fromEntries(Object.entries(na).map(([m, v]) => [m, { from: v[0], to: v[v.length - 1], days: v.length }])),
    };
    const site = sa.site || sb.site;
    if (site) row.site = { ...site, total: siteDates.length, files: [...new Set([...((sb.site || {}).files || []), ...((sa.site || {}).files || [])])] };
    const replaced = A.dates.filter(d => bDates.has(d)).length;
    const out = { dates, dims, f, n: f.d.length, na };
    if (siteDates.length) out.siteDates = siteDates;
    return {
      format: add.format, version: add.version, created: add.created, lastDate: dates[dates.length - 1],
      source: { ...(base.source || {}), row }, row: out,
      merged: { added: dates.length - B.dates.length, replaced, kept: dates.length - addDates.size, site: partial ? addDates.size : 0, skipped: partial ? A.dates.length - addDates.size : 0 },
    };
  }

  // ── 표기 ───────────────────────────────────────────────────────────
  // 광고비·거래액: 백만원 소수 1자리(10만원 이하면 만원) · CPA: 만원 · 비율: %
  function fmtNum(v, dp = 1) {
    if (v == null || !isFinite(v)) return '–';
    if (Math.abs(v) < 0.5 * Math.pow(10, -dp)) v = 0;   // -0.0 방지
    return v.toLocaleString('ko-KR', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }
  function fmt(kind, v, opt = {}) {
    if (v == null || !isFinite(v)) return '–';
    if (kind === 'money') {
      if (Math.abs(v) < 1e5 && v !== 0 && !opt.fixed) return fmtNum(v / 1e4, 1) + '만';
      return fmtNum(v / 1e6, opt.dp != null ? opt.dp : 1);
    }
    if (kind === 'cpa') return fmtNum(v / 1e4, 1);
    if (kind === 'ratio') return fmtNum(v * 100, opt.dp != null ? opt.dp : 1) + '%';
    if (kind === 'count') return fmtNum(v, opt.dp != null ? opt.dp : (Math.abs(v) >= 1000 ? 0 : 1));
    return fmtNum(v, 1);
  }
  // 차트 축 값 (단위 환산만)
  function scaled(kind, v) {
    if (v == null) return null;
    if (kind === 'money') return v / 1e6;
    if (kind === 'cpa') return v / 1e4;
    if (kind === 'ratio') return v * 100;
    return v;
  }
  function unit(kind, mode) {
    if (kind === 'money') return mode === 'avg' ? '백만원/일' : '백만원';
    if (kind === 'cpa') return '만원';
    if (kind === 'ratio') return '%';
    return mode === 'avg' ? '명/일' : '명';
  }

  const api = {
    TYPES, TOTAL, ROW_METS, METRICS, EXTRA, METRIC, HOLIDAYS, EVENTS, WD,
    div, pct, dnum, iso, dow, isOff, monthDays, weekInfo,
    prepare, daily, addSeries, naIn, periods, compareIdx, rangeIdx, sumIdx, value, seriesValues,
    SHOCK, shockFactor, shockIdx, shockValue,
    tree, children, keyWhere, avgOf, weekdaySplit, weekdayAdjusted, expSets, expectRow, baseline, sameDateIn, mixDecompose,
    fmt, fmtNum, scaled, unit, mergeBackup,
  };
  root.AdCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
