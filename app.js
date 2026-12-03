/* ระบบบันทึกปริมาณขยะ — Green Champion (Waste Management) */
(function () {
  'use strict';

  const CFG = window.WASTE_CONFIG || {};
  const API = (CFG.API_URL || '').trim();
  // เปิดโหมดตัวอย่างได้ด้วย ?demo=1 (ไว้ฝึกใช้งาน ไม่เขียนข้อมูลจริง)
  const DEMO = !API || new URLSearchParams(location.search).has('demo');

  const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const MS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const ADMIN = '__admin__';

  // สีตามระบบถังขยะ 4 สี (ปรับให้สว่าง อ่านชัดบนพื้นเข้ม)
  const TYPE_STYLE = {
    'ขยะทั่วไป': { c: '#60a5fa', icon: '🗑️' },
    'ขยะเปียก': { c: '#4ade80', icon: '🍃' },
    'ขยะรีไซเคิล รวม': { c: '#fbbf24', icon: '♻️' },
    'ขยะติดเชื้อ': { c: '#f87171', icon: '☣️' }
  };
  const EXTRA = ['#c084fc', '#2dd4bf', '#f472b6', '#38bdf8', '#d4d4d4'];
  const YEAR_COLORS = ['#a3e635', '#fbbf24', '#60a5fa', '#f472b6', '#c084fc', '#2dd4bf'];
  const DEFAULT_SET = {
    'target.reduce.ขยะทั่วไป': 5, 'target.reduce.ขยะเปียก': 5, 'target.reduce.ขยะติดเชื้อ': 3, 'target.recycleRate': 15,
    'ef.ขยะทั่วไป': 0.73, 'ef.ขยะเปียก': 0.53, 'ef.ขยะติดเชื้อ': 0.95, 'ef.ขยะรีไซเคิล รวม': 0,
    'saving.recycle': 1.0, 'tree.kgPerYear': 9.5
  };
  const DEMO_PINS = { 'สนง.เทคโนโลยี': '1234', [ADMIN]: '0000' }; // ใช้เฉพาะโหมดตัวอย่าง

  const state = { offices: [], types: [], rows: [], settings: { ...DEFAULT_SET }, charts: {}, officeMode: 'kg', demo: null };
  let sess = null;
  try { sess = JSON.parse(sessionStorage.getItem('waste.sess') || 'null'); } catch (e) { sess = null; }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 2) => (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: d });
  const typeColor = (t) => (TYPE_STYLE[t] || {}).c || EXTRA[Math.max(0, state.types.indexOf(t)) % EXTRA.length];
  const typeIcon = (t) => (TYPE_STYLE[t] || {}).icon || '🧺';
  const isRecycle = (t) => t.includes('รีไซเคิล');
  const nowBE = () => new Date().getFullYear() + 543;
  const officeNames = () => state.offices.map((o) => o.name);
  const isAdmin = () => !!sess && sess.role === 'admin';
  const setv = (k) => { const v = Number(state.settings[k]); return isNaN(v) ? (DEFAULT_SET[k] ?? 0) : v; };
  const kgOrTon = (v) => v >= 1000 ? `${fmt(v / 1000, 2)} <small>ตัน</small>` : `${fmt(v, 1)} <small>กก.</small>`;

  /* ===================================================== API */

  async function api(action, payload = {}) {
    if (DEMO) return demoApi(action, payload);
    const body = { action, ...payload };
    if (sess && sess.token) body.token = sess.token;
    // text/plain เพื่อหลีกเลี่ยง CORS preflight ของ Apps Script
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    const j = await res.json();
    if (!j.ok && j.error === 'AUTH') { expire(); throw new Error('หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่'); }
    return j;
  }

  /** จำลอง API ในโหมดตัวอย่าง */
  function demoApi(action, p) {
    const d = state.demo || (state.demo = makeDemo());
    const auth = () => sess && sess.token && sess.token.startsWith('demo:');
    switch (action) {
      case 'public':
        return { ok: true, offices: d.offices.map((o) => o.name), types: d.types, summary: summarize(d.rows, d.types, d.offices.length) };
      case 'login': {
        const pin = DEMO_PINS[p.office];
        if (!pin) return { ok: false, error: 'โหมดตัวอย่าง: ใช้ สนง.เทคโนโลยี (1234) หรือ ผู้ดูแลระบบ (0000)' };
        if (p.pin !== pin) return { ok: false, error: 'PIN ไม่ถูกต้อง' };
        const role = p.office === ADMIN ? 'admin' : 'office';
        return { ok: true, token: 'demo:' + p.office, office: role === 'admin' ? '' : p.office, role };
      }
      case 'data':
        if (!auth()) return { ok: false, error: 'AUTH' };
        return { ok: true, offices: d.offices.map((o) => ({ name: o.name })), types: d.types, rows: d.rows, settings: d.settings };
      case 'submit': {
        if (!auth()) return { ok: false, error: 'AUTH' };
        const office = isAdmin() ? p.office : sess.office;
        const by = isAdmin() ? (p.by ? p.by + ' ' : '') + '(ผู้ดูแลระบบ)' : p.by;
        Object.entries(p.values).forEach(([t, v]) => {
          const kg = v === '' ? null : Number(v);
          const r = d.rows.find((x) => x.y === p.year && x.m === p.month && x.office === office && x.type === t);
          if (r) Object.assign(r, { kg, by, note: p.note, at: new Date().toISOString() });
          else d.rows.push({ y: p.year, m: p.month, office, type: t, kg, by, note: p.note, at: new Date().toISOString() });
        });
        return { ok: true };
      }
      case 'changePin': {
        const acct = isAdmin() ? ADMIN : sess.office;
        if (p.oldPin !== DEMO_PINS[acct]) return { ok: false, error: 'PIN เดิมไม่ถูกต้อง' };
        if (!/^\d{4,8}$/.test(p.newPin)) return { ok: false, error: 'PIN ใหม่ต้องเป็นตัวเลข 4–8 หลัก' };
        DEMO_PINS[acct] = p.newPin;
        return { ok: true };
      }
      case 'saveSettings':
        if (!isAdmin()) return { ok: false, error: 'เฉพาะผู้ดูแลระบบ' };
        Object.assign(d.settings, p.settings);
        return { ok: true, settings: d.settings };
    }
    return { ok: false, error: 'unknown action' };
  }

  /** สรุปเดือนล่าสุดที่ส่งข้อมูลแล้วอย่างน้อยครึ่งหนึ่งของหน่วยงาน (ฝั่งเซิร์ฟเวอร์คำนวณแบบเดียวกัน) */
  function summarize(rows, types, nOffices) {
    const has = rows.filter((r) => r.kg != null);
    if (!has.length) return null;
    const cnt = new Map();
    has.forEach((r) => { const k = r.y * 100 + r.m; if (!cnt.has(k)) cnt.set(k, new Set()); cnt.get(k).add(r.office); });
    const keys = [...cnt.keys()].sort((a, b) => b - a);
    const k = keys.find((x) => cnt.get(x).size >= nOffices / 2) || keys[0];
    const y = Math.floor(k / 100), m = k % 100, pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    const byType = {}; types.forEach((t) => { byType[t] = 0; });
    let total = 0, prevTotal = 0, ytd = 0, ytdRecycle = 0;
    has.forEach((r) => {
      if (r.y === y && r.m === m) { byType[r.type] = (byType[r.type] || 0) + r.kg; total += r.kg; }
      if (r.y === py && r.m === pm) prevTotal += r.kg;
      if (r.y === y) { ytd += r.kg; if (isRecycle(r.type)) ytdRecycle += r.kg; }
    });
    return { y, m, byType, total, prevTotal, officeCount: cnt.get(k).size, ytd, ytdRecycle };
  }

  /* ===================================================== auth flow */

  async function showLogin() {
    document.body.classList.remove('is-admin');
    $('app').hidden = true;
    $('loginScreen').hidden = false;
    $('demoNote').hidden = !DEMO;
    try {
      const j = await api('public');
      if (!j.ok) throw new Error(j.error);
      const keep = $('lOffice').value || localStorage.getItem('waste.office') || '';
      fillSelect($('lOffice'), [['', '— เลือกหน่วยงาน —'], [ADMIN, '🛡️ ผู้ดูแลระบบ (Admin)'], ...j.offices.map((o) => [o, o])], keep);
      renderLive(j.summary, j.types, j.offices.length);
    } catch (e) {
      console.error(e);
      $('liveLabel').textContent = 'เชื่อมต่อระบบไม่ได้';
      if (!$('lOffice').options.length) fillSelect($('lOffice'), [['', '— เชื่อมต่อระบบไม่ได้ —']]);
    }
  }

  function renderLive(s, types, nOff) {
    if (!s) { $('liveLabel').textContent = 'ยังไม่มีข้อมูล'; return; }
    $('liveLabel').textContent = `${MONTHS[s.m - 1]} ${s.y}`;
    $('liveTotal').textContent = fmt(s.total / 1000, 2);
    const pm = s.m === 1 ? 12 : s.m - 1;
    $('liveDelta').innerHTML = s.prevTotal ? `<span class="tag ${s.total >= s.prevTotal ? 'up' : 'down'}">${s.total >= s.prevTotal ? '▲' : '▼'} ${fmt(Math.abs(s.total - s.prevTotal) / s.prevTotal * 100, 1)}% จาก ${MS[pm - 1]}</span>` : '';
    $('liveTypes').innerHTML = types.map((t) => {
      const v = s.byType[t] || 0;
      return `<div class="lt" style="--c:${typeColor(t)}"><span class="ico">${typeIcon(t)}</span><span class="nm">${esc(t)}</span><span class="kg">${kgOrTon(v)}</span><span class="bar"><i style="width:${s.total ? v / s.total * 100 : 0}%"></i></span></div>`;
    }).join('');
    $('liveFoot').textContent = `ส่งข้อมูลแล้ว ${s.officeCount}/${nOff} หน่วยงาน · สะสมปี ${s.y}: ${fmt(s.ytd / 1000, 1)} ตัน · อัตรารีไซเคิล ${fmt(s.ytd ? s.ytdRecycle / s.ytd * 100 : 0, 1)}%`;
  }

  async function onLogin(ev) {
    ev.preventDefault();
    const office = $('lOffice').value, pin = $('lPin').value.trim();
    const fail = (msg) => { toast('❌ ' + msg, true); const f = $('loginForm'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); };
    if (!office) return fail('กรุณาเลือกหน่วยงาน');
    if (!pin) { $('lPin').focus(); return fail('กรุณาใส่ PIN'); }
    const btn = $('btnLogin');
    btn.disabled = true; btn.textContent = 'กำลังตรวจสอบ…';
    try {
      const r = await api('login', { office, pin });
      if (!r.ok) { $('lPin').select(); return fail(r.error || 'เข้าสู่ระบบไม่สำเร็จ'); }
      sess = { token: r.token, office: r.office, role: r.role };
      sessionStorage.setItem('waste.sess', JSON.stringify(sess));
      localStorage.setItem('waste.office', office);
      $('lPin').value = '';
      await loadData();
      toast(isAdmin() ? '🛡️ เข้าสู่ระบบผู้ดูแลระบบ' : `🌿 ยินดีต้อนรับ ${sess.office}`);
    } catch (e) {
      fail('เชื่อมต่อระบบไม่ได้: ' + e.message);
    } finally {
      btn.disabled = false; btn.innerHTML = 'เข้าสู่ระบบ <span aria-hidden="true">→</span>';
    }
  }

  function expire() {
    sess = null;
    sessionStorage.removeItem('waste.sess');
  }

  function logout() {
    expire();
    state.rows = [];
    showLogin();
  }

  function showApp() {
    $('loginScreen').hidden = true;
    $('app').hidden = false;
    document.body.classList.toggle('is-admin', isAdmin());
    $('uName').textContent = isAdmin() ? 'ผู้ดูแลระบบ' : sess.office;
    $('uRole').textContent = isAdmin() ? 'ADMIN · ดูแลทุกหน่วยงาน' : 'หน่วยงาน';
    $('uAvatar').textContent = isAdmin() ? '🛡️' : '🏢';
    $('pinFor').textContent = isAdmin() ? 'บัญชีผู้ดูแลระบบ' : sess.office;
    const h = location.hash.slice(1);
    switchTab(['dash', 'entry', 'rank', 'status', 'raw', 'settings'].includes(h) ? h : 'dash');
  }

  /* ===================================================== data */

  async function loadData() {
    setLoading(true);
    try {
      const j = await api('data');
      if (!j.ok) throw new Error(j.error || 'API error');
      state.offices = j.offices;
      state.types = j.types;
      state.rows = j.rows;
      state.settings = { ...DEFAULT_SET, ...(j.settings || {}) };
      const on = new Set(officeNames());
      state.rows.forEach((r) => { if (!on.has(r.office)) { on.add(r.office); state.offices.push({ name: r.office }); } });
      const tn = new Set(state.types);
      state.rows.forEach((r) => { if (!tn.has(r.type)) { tn.add(r.type); state.types.push(r.type); } });
      showApp();
      afterLoad();
    } catch (e) {
      console.error(e);
      toast(e.message, true);
      if (!sess || $('app').hidden) showLogin();
    } finally {
      setLoading(false);
    }
  }

  async function submit(payload) { return api('submit', payload); }

  function years() {
    const ys = new Set(state.rows.map((r) => r.y));
    ys.add(nowBE());
    return [...ys].sort((a, b) => b - a);
  }

  function sumBy(rows, keyFn) {
    const m = new Map();
    rows.forEach((r) => { if (r.kg == null) return; const k = keyFn(r); m.set(k, (m.get(k) || 0) + r.kg); });
    return m;
  }
  const total = (rows) => rows.reduce((s, r) => s + (r.kg || 0), 0);

  /* ===================================================== filters */

  function fillSelect(el, items, value) {
    el.innerHTML = items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    if (value != null && items.some(([v]) => String(v) === String(value))) el.value = value;
  }

  function latestYear() {
    return state.rows.length ? Math.max(...state.rows.map((r) => r.y)) : nowBE();
  }

  function afterLoad() {
    const ys = years().map((y) => [y, 'พ.ศ. ' + y]);
    const prev = { y: $('fYear').value, m: $('fMonth').value, o: $('fOffice').value, t: $('fType').value };
    fillSelect($('fYear'), ys, prev.y || latestYear());
    fillSelect($('fMonth'), [[0, 'ทั้งปี'], ...MONTHS.map((m, i) => [i + 1, m])], prev.m || 0);
    fillSelect($('fOffice'), [['', 'ทุกหน่วยงาน (ทั้งสภากาชาดไทย)'], ...officeNames().map((o) => [o, o])], prev.o);
    fillSelect($('fType'), [['', 'ทุกประเภท'], ...state.types.map((t) => [t, t])], prev.t);

    fillSelect($('sYear'), ys, $('sYear').value || latestYear());
    fillSelect($('kYear'), ys, $('kYear').value || latestYear());
    fillSelect($('rYear'), [['', 'ทุกปี'], ...ys], $('rYear').value);

    const eo = isAdmin() ? ($('eOffice').value || '') : sess.office;
    fillSelect($('eOffice'), [['', '— เลือกหน่วยงาน —'], ...officeNames().map((o) => [o, o])], eo);
    $('eOffice').disabled = !isAdmin();
    const eyList = [...new Set([nowBE(), nowBE() - 1, ...years()])].sort((a, b) => b - a).map((y) => [y, 'พ.ศ. ' + y]);
    fillSelect($('eYear'), eyList, $('eYear').value || nowBE());
    if (!$('eMonth').options.length) {
      const prevMonth = new Date(); prevMonth.setMonth(prevMonth.getMonth() - 1);
      fillSelect($('eMonth'), MONTHS.map((m, i) => [i + 1, m]), prevMonth.getMonth() + 1);
      if (prevMonth.getFullYear() + 543 !== nowBE()) $('eYear').value = prevMonth.getFullYear() + 543;
    }
    buildInputs();
    buildSettingInputs();

    renderDash();
    renderEntry();
    renderRank();
    renderStatus();
    renderRaw();
  }

  function getFilter() {
    return { Y: +$('fYear').value, M: +$('fMonth').value, O: $('fOffice').value, T: $('fType').value };
  }
  const match = (f, r, { ignoreType = false, ignoreMonth = false } = {}) =>
    r.y === f.Y && (ignoreMonth || !f.M || r.m === f.M) && (!f.O || r.office === f.O) && (ignoreType || !f.T || r.type === f.T);

  function periodText(f) {
    return `${f.M ? MONTHS[f.M - 1] + ' ' : 'ทั้งปี '}พ.ศ. ${f.Y} · ${f.O || 'ทุกหน่วยงาน'} · ${f.T || 'ทุกประเภทขยะ'}`;
  }

  /* ===================================================== dashboard */

  function renderDash() {
    const f = getFilter();
    $('periodLabel').textContent = '📍 ' + periodText(f);
    renderKpis(f);
    renderTargets(f);
    renderCarbon(f);
    renderMonthly(f);
    renderShare(f);
    renderYears(f);
    renderOffice(f);
    renderPivot(f);
  }

  /** ช่วงเปรียบเทียบ: เดือนเดียว → เดือนเดียวกันของปีก่อน, ทั้งปี → ช่วงเดือนที่มีข้อมูลของปีนี้ในปีก่อน */
  function samePeriodLastYear(f) {
    const months = f.M ? new Set([f.M]) : new Set(state.rows.filter((r) => r.y === f.Y && r.kg != null && (!f.O || r.office === f.O)).map((r) => r.m));
    return state.rows.filter((r) => r.y === f.Y - 1 && months.has(r.m) && (!f.O || r.office === f.O));
  }

  function prevPeriodRows(f) {
    if (f.M) {
      const pm = f.M === 1 ? 12 : f.M - 1, py = f.M === 1 ? f.Y - 1 : f.Y;
      return { label: 'เทียบ ' + MS[pm - 1] + ' ' + py, rows: state.rows.filter((r) => r.y === py && r.m === pm && (!f.O || r.office === f.O)) };
    }
    return { label: 'เทียบช่วงเดียวกันปี ' + (f.Y - 1), rows: samePeriodLastYear(f) };
  }

  function deltaHtml(cur, prev) {
    if (!prev) return '<span class="muted">ไม่มีข้อมูลเปรียบเทียบ</span>';
    const d = (cur - prev) / prev * 100;
    return `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d), 1)}%</span>`;
  }

  function renderKpis(f) {
    const cur = state.rows.filter((r) => match(f, r, { ignoreType: true }));
    const prev = prevPeriodRows(f);
    const all = total(cur);
    const byType = sumBy(cur, (r) => r.type);
    const prevByType = sumBy(prev.rows, (r) => r.type);
    const rec = state.types.filter(isRecycle).reduce((s, t) => s + (byType.get(t) || 0), 0);
    const offCount = new Set(cur.filter((r) => r.kg != null).map((r) => r.office)).size;

    let html = `
      <div class="kpi hero-kpi">
        <div class="lbl"><span class="ic">🌍</span> ปริมาณขยะรวม</div>
        <div class="val">${fmt(all / 1000, 2)} <small>ตัน</small></div>
        <div class="meta">${fmt(all)} กก. · ${deltaHtml(all, total(prev.rows))}</div>
        <div class="meta">${prev.label} · ${offCount} หน่วยงานที่มีข้อมูล</div>
      </div>
      <div class="kpi" style="--c:#a3e635">
        <div class="lbl"><span class="ic">🌱</span> อัตราการรีไซเคิล</div>
        <div class="val">${all ? fmt(rec / all * 100, 1) : '–'} <small>%</small></div>
        <div class="meta">เป้าหมาย ${fmt(setv('target.recycleRate'), 1)}%</div>
        <div class="bar"><i style="width:${all ? Math.min(100, rec / all * 100) : 0}%"></i></div>
      </div>`;
    state.types.forEach((t) => {
      const v = byType.get(t) || 0;
      html += `
      <div class="kpi clickable ${f.T === t ? 'sel' : ''}" style="--c:${typeColor(t)}" data-type="${esc(t)}" title="คลิกเพื่อกรองประเภทนี้">
        <div class="lbl"><span class="ic">${typeIcon(t)}</span> ${esc(t)}</div>
        <div class="val">${fmt(v / 1000, 2)} <small>ตัน</small></div>
        <div class="meta">${all ? fmt(v / all * 100, 1) : 0}% · ${deltaHtml(v, prevByType.get(t) || 0)}</div>
        <div class="bar"><i style="width:${all ? v / all * 100 : 0}%"></i></div>
      </div>`;
    });
    $('kpis').innerHTML = html;
    $('kpis').querySelectorAll('.kpi[data-type]').forEach((el) => el.addEventListener('click', () => {
      $('fType').value = $('fType').value === el.dataset.type ? '' : el.dataset.type;
      renderDash();
    }));
  }

  /* ---------- เป้าหมาย ---------- */
  function renderTargets(f) {
    const cur = state.rows.filter((r) => match(f, r, { ignoreType: true }));
    const prev = samePeriodLastYear(f);
    const curT = sumBy(cur, (r) => r.type), prevT = sumBy(prev, (r) => r.type);
    $('hTarget').textContent = `${f.M ? MONTHS[f.M - 1] : 'ช่วงที่มีข้อมูล'} ${f.Y} เทียบปี ${f.Y - 1}`;
    let html = '';
    state.types.filter((t) => !isRecycle(t)).forEach((t) => {
      const goal = setv('target.reduce.' + t);
      const c = curT.get(t) || 0, p = prevT.get(t) || 0;
      if (!goal) return;
      let st, cls, width = 0, sub;
      if (!p) { st = 'ไม่มีฐานปีก่อน'; cls = 'na'; sub = `ปีนี้ ${fmt(c / 1000, 2)} ตัน · ยังไม่มีข้อมูลปี ${f.Y - 1} ให้เทียบ`; }
      else {
        const red = (p - c) / p * 100; // + = ลดลง
        width = Math.max(0, Math.min(100, red / (goal * 2) * 100));
        cls = red >= goal ? 'ok' : 'no';
        st = red >= 0 ? `ลด ${fmt(red, 1)}%` : `เพิ่ม ${fmt(-red, 1)}%`;
        sub = `${fmt(p / 1000, 2)} → ${fmt(c / 1000, 2)} ตัน · ${red >= goal ? 'บรรลุเป้า 🎉' : `ต้องลดอีก ${fmt(Math.max(0, c - p * (1 - goal / 100)), 0)} กก.`}`;
      }
      html += `<div class="tg" style="--c:${typeColor(t)}"><span class="ic">${typeIcon(t)}</span>
        <span class="nm">${esc(t)}<small>เป้า ลด ${fmt(goal, 1)}%</small></span><span class="st ${cls}">${st}</span>
        <span class="track"><i style="width:${width}%"></i><b style="left:50%" title="เป้าหมาย"></b></span>
        <span class="sub">${sub}</span></div>`;
    });
    const goalR = setv('target.recycleRate');
    if (goalR) {
      const all = total(cur);
      const rec = state.types.filter(isRecycle).reduce((s, t) => s + (curT.get(t) || 0), 0);
      const rate = all ? rec / all * 100 : 0;
      const scale = Math.max(goalR * 1.5, rate);
      html += `<div class="tg" style="--c:#a3e635"><span class="ic">♻️</span>
        <span class="nm">อัตรารีไซเคิล<small>เป้า ≥ ${fmt(goalR, 1)}%</small></span><span class="st ${all ? (rate >= goalR ? 'ok' : 'no') : 'na'}">${all ? fmt(rate, 1) + '%' : '–'}</span>
        <span class="track"><i style="width:${scale ? rate / scale * 100 : 0}%"></i><b style="left:${scale ? goalR / scale * 100 : 0}%" title="เป้าหมาย"></b></span>
        <span class="sub">${all ? (rate >= goalR ? 'บรรลุเป้า 🎉' : `ต้องรีไซเคิลเพิ่มอีก ${fmt(Math.max(0, all * goalR / 100 - rec), 0)} กก.`) : 'ยังไม่มีข้อมูล'}</span></div>`;
    }
    $('targets').innerHTML = html || '<p class="hint">ยังไม่ได้ตั้งเป้าหมาย (ผู้ดูแลระบบตั้งได้ที่แท็บ ⚙️ ตั้งค่า)</p>';
  }

  /* ---------- คาร์บอนเทียบเท่า ---------- */
  function renderCarbon(f) {
    const cur = state.rows.filter((r) => match(f, r, { ignoreType: true }));
    const byT = sumBy(cur, (r) => r.type);
    let emit = 0, recKg = 0;
    state.types.forEach((t) => {
      const kg = byT.get(t) || 0;
      if (isRecycle(t)) recKg += kg;
      emit += kg * setv('ef.' + t);
    });
    const saved = recKg * setv('saving.recycle');
    const perTree = setv('tree.kgPerYear') || 1;
    const trees = saved / perTree;
    $('hCarbon').textContent = f.M ? MONTHS[f.M - 1] + ' ' + f.Y : 'ทั้งปี ' + f.Y;
    const treeIcons = '🌳'.repeat(Math.min(24, Math.max(1, Math.round(Math.log10(trees + 1) * 6))));
    $('carbon').innerHTML = `<div class="co2">
      <div><div class="hint">ก๊าซเรือนกระจกจากขยะ</div><div class="co2-big">${fmt(emit / 1000, 2)} <small>tCO2e</small></div></div>
      <div class="co2-row"><span class="e">♻️</span><div><b>${fmt(saved / 1000, 2)} tCO2e</b><span>ลดได้จากการรีไซเคิล ${fmt(recKg / 1000, 2)} ตัน</span></div></div>
      <div class="co2-row"><span class="e">🌳</span><div><b>≈ ${fmt(trees, 0)} ต้น</b><span>เทียบเท่าการดูดซับ CO2 ของต้นไม้ใน 1 ปี</span><div class="trees" aria-hidden="true">${treeIcons}</div></div></div>
    </div>`;
  }

  function chart(id, cfg) {
    if (state.charts[id]) state.charts[id].destroy();
    state.charts[id] = new Chart($(id), cfg);
    return state.charts[id];
  }

  const kgTick = (v) => v >= 1000 ? fmt(v / 1000, 1) + ' ตัน' : fmt(v, 0) + ' กก.';
  const tooltipKg = { callbacks: { label: (c) => ` ${c.dataset.label || c.label}: ${fmt(c.parsed.y ?? c.parsed.x ?? c.parsed)} กก.` } };

  function renderMonthly(f) {
    const rows = state.rows.filter((r) => match(f, r, { ignoreMonth: true }));
    const types = f.T ? [f.T] : state.types;
    const datasets = types.map((t) => {
      const m = sumBy(rows.filter((r) => r.type === t), (r) => r.m);
      const col = typeColor(t);
      return { label: t, data: MS.map((_, i) => m.get(i + 1) ?? null), backgroundColor: MS.map((_, i) => (!f.M || f.M === i + 1) ? col : col + '40'), borderRadius: 6, stack: 's' };
    });
    $('hMonthly').textContent = 'พ.ศ. ' + f.Y + (f.O ? ' · ' + f.O : ' · ทั้งสภากาชาดไทย');
    chart('chMonthly', {
      type: 'bar', data: { labels: MS, datasets },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' }, tooltip: { ...tooltipKg, footer: (items) => 'รวม ' + fmt(items.reduce((s, i) => s + (i.parsed.y || 0), 0)) + ' กก.' } },
        scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ticks: { callback: kgTick } } },
        onClick: (_, els) => { if (els.length) { $('fMonth').value = els[0].index + 1; renderDash(); } }
      }
    });
  }

  function renderShare(f) {
    const rows = state.rows.filter((r) => match(f, r, { ignoreType: true }));
    const m = sumBy(rows, (r) => r.type);
    const types = state.types.filter((t) => m.get(t));
    $('hShare').textContent = f.M ? MONTHS[f.M - 1] : 'ทั้งปี';
    chart('chShare', {
      type: 'doughnut',
      data: { labels: types, datasets: [{ data: types.map((t) => m.get(t)), backgroundColor: types.map(typeColor), borderColor: '#0c271d', borderWidth: 4, offset: types.map((t) => t === f.T ? 14 : 0) }] },
      options: {
        maintainAspectRatio: false, cutout: '60%',
        plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => { const s = c.dataset.data.reduce((a, b) => a + b, 0); return ` ${c.label}: ${fmt(c.parsed)} กก. (${fmt(c.parsed / s * 100, 1)}%)`; } } } }
      }
    });
  }

  function renderYears(f) {
    const rows = state.rows.filter((r) => (!f.O || r.office === f.O) && (!f.T || r.type === f.T));
    const ys = [...new Set(rows.filter((r) => r.kg != null).map((r) => r.y))].sort((a, b) => a - b);
    const datasets = ys.map((y, i) => {
      const m = sumBy(rows.filter((r) => r.y === y), (r) => r.m);
      const col = YEAR_COLORS[(ys.length - 1 - i) % YEAR_COLORS.length];
      return { label: 'พ.ศ. ' + y, data: MS.map((_, k) => m.get(k + 1) ?? null), borderColor: col, backgroundColor: col + '22', tension: .35, fill: y === f.Y, borderWidth: y === f.Y ? 3 : 2, pointRadius: 3, spanGaps: false };
    });
    $('yearChips').innerHTML = ys.slice().reverse().map((y) => {
      const yr = rows.filter((r) => r.y === y);
      const n = new Set(yr.filter((r) => r.kg != null).map((r) => r.m)).size;
      const t = total(yr);
      return `<span class="chip">พ.ศ. ${y}: <b>${fmt(t / 1000, 1)}</b> ตัน · ${n} เดือน · เฉลี่ย ${fmt(n ? t / n / 1000 : 0, 1)} ตัน/เดือน</span>`;
    }).join('') || '<span class="hint">ยังไม่มีข้อมูล</span>';
    chart('chYears', {
      type: 'line', data: { labels: MS, datasets },
      options: {
        maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'bottom' }, tooltip: tooltipKg },
        scales: { x: { grid: { display: false } }, y: { ticks: { callback: kgTick } } }
      }
    });
  }

  function renderOffice(f) {
    const rows = state.rows.filter((r) => r.y === f.Y && (!f.M || r.m === f.M) && (!f.T || r.type === f.T));
    const tot = sumBy(rows, (r) => r.office);
    const offices = officeNames().slice().sort((a, b) => (tot.get(b) || 0) - (tot.get(a) || 0));
    const types = f.T ? [f.T] : state.types;
    const pct = state.officeMode === 'pct';
    const mine = sess && sess.office;
    const datasets = types.map((t) => {
      const m = sumBy(rows.filter((r) => r.type === t), (r) => r.office);
      return {
        label: t, backgroundColor: typeColor(t), borderRadius: 4, stack: 's',
        data: offices.map((o) => { const v = m.get(o) || 0; return pct ? (tot.get(o) ? v / tot.get(o) * 100 : 0) : v; }),
        raw: offices.map((o) => m.get(o) || 0)
      };
    });
    $('officeBox').style.height = Math.max(300, offices.length * 26 + 80) + 'px';
    chart('chOffice', {
      type: 'bar', data: { labels: offices, datasets },
      options: {
        indexAxis: 'y', maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.dataset.raw[c.dataIndex])} กก.` + (pct ? ` (${fmt(c.parsed.x, 1)}%)` : '') } } },
        scales: {
          x: { stacked: true, max: pct ? 100 : undefined, ticks: { callback: pct ? (v) => v + '%' : kgTick } },
          y: { stacked: true, grid: { display: false }, ticks: {
            color: (c) => offices[c.index] === mine ? '#a3e635' : '#d6efe3',
            font: (c) => ({ weight: offices[c.index] === f.O || offices[c.index] === mine ? 'bold' : 'normal' }) } }
        },
        onClick: (_, els) => { if (els.length) { const o = offices[els[0].index]; $('fOffice').value = $('fOffice').value === o ? '' : o; renderDash(); } }
      }
    });
  }

  /** ตารางสรุป : ถ้าเลือกหน่วยงานเดียว → แถวเป็นเดือน, ไม่เช่นนั้น → แถวเป็นหน่วยงาน */
  function pivotData(f) {
    const byMonth = !!f.O;
    const rows = state.rows.filter((r) => byMonth ? match(f, r, { ignoreType: true, ignoreMonth: true }) : match(f, r, { ignoreType: true }));
    const keys = byMonth ? MS.map((_, i) => i + 1) : officeNames();
    const label = byMonth ? (k) => MONTHS[k - 1] : (k) => k;
    const types = state.types;
    const grand = total(rows);
    const header = [byMonth ? 'เดือน' : 'หน่วยงาน', ...types, 'รวม (กก.)', '% ของทั้งหมด', '% รีไซเคิล'];
    const body = keys.map((k) => {
      const rr = rows.filter((r) => (byMonth ? r.m : r.office) === k);
      const vals = types.map((t) => { const x = rr.filter((r) => r.type === t && r.kg != null); return x.length ? total(x) : null; });
      const s = total(rr);
      const rec = types.reduce((a, t, i) => a + (isRecycle(t) ? (vals[i] || 0) : 0), 0);
      return [label(k), ...vals, s, grand ? s / grand * 100 : 0, s ? rec / s * 100 : 0];
    });
    if (!byMonth) body.sort((a, b) => b[types.length + 1] - a[types.length + 1]);
    const colTot = types.map((t) => total(rows.filter((r) => r.type === t)));
    const recAll = types.reduce((a, t, i) => a + (isRecycle(t) ? colTot[i] : 0), 0);
    const foot = ['รวมทั้งหมด', ...colTot, grand, 100, grand ? recAll / grand * 100 : 0];
    return { header, body, foot, types, byMonth };
  }

  function renderPivot(f) {
    const p = pivotData(f);
    $('pivotTitle').textContent = p.byMonth ? `ตารางสรุปรายเดือน · ${f.O} · พ.ศ. ${f.Y}` : `ตารางสรุปรายหน่วยงาน · ${f.M ? MONTHS[f.M - 1] + ' ' : 'ทั้งปี '}พ.ศ. ${f.Y}`;
    const nT = p.types.length;
    const cell = (v, i) => {
      if (i === 0) return `<td>${esc(v)}</td>`;
      if (i > nT + 1) return `<td>${fmt(v, 1)}%</td>`;
      return v == null ? '<td class="muted">–</td>' : `<td>${fmt(v)}</td>`;
    };
    $('pivot').innerHTML =
      `<thead><tr>${p.header.map((h, i) => `<th>${i > 0 && i <= nT ? `<span class="sw" style="background:${typeColor(h)}"></span>` : ''}${esc(h)}</th>`).join('')}</tr></thead>` +
      `<tbody>${p.body.map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('')}</tbody>` +
      `<tfoot><tr>${p.foot.map(cell).join('')}</tr></tfoot>`;
  }

  /* ===================================================== ranking */

  function renderRank() {
    const y = +$('kYear').value;
    const mine = sess && sess.office;
    const nT = state.types.length;
    const list = (el, items, unit, digits = 1) => {
      const top = items.slice(0, 10);
      const myIdx = items.findIndex((x) => x.o === mine);
      const max = Math.max(...items.map((x) => Math.abs(x.v)), 1);
      let html = top.map((x) => `<li class="${x.o === mine ? 'me' : ''}"><span class="n">${esc(x.o)}</span><span class="v">${fmt(x.v, digits)}${unit}</span><span class="bar"><i style="width:${Math.max(0, x.v) / max * 100}%"></i></span></li>`).join('');
      if (myIdx >= 10) html += `<li class="me empty"><span class="n">อันดับของ ${esc(mine)}: ที่ ${myIdx + 1} จาก ${items.length} (${fmt(items[myIdx].v, digits)}${unit})</span></li>`;
      $(el).innerHTML = html || '<li class="empty"><span class="n muted">ยังไม่มีข้อมูล</span></li>';
    };

    const rows = state.rows.filter((r) => r.y === y && r.kg != null);
    // 1) อัตรารีไซเคิล
    const recycle = officeNames().map((o) => {
      const rr = rows.filter((r) => r.office === o);
      const all = total(rr);
      return { o, v: all ? total(rr.filter((r) => isRecycle(r.type))) / all * 100 : null };
    }).filter((x) => x.v != null).sort((a, b) => b.v - a.v);
    list('rankRecycle', recycle, '%');

    // 2) ลดขยะ (ไม่รวมรีไซเคิล) เทียบเดือนเดียวกันของปีก่อน
    const prevRows = state.rows.filter((r) => r.y === y - 1 && r.kg != null);
    const reduce = officeNames().map((o) => {
      const cur = rows.filter((r) => r.office === o && !isRecycle(r.type));
      const months = new Set(cur.map((r) => r.m));
      const prev = prevRows.filter((r) => r.office === o && !isRecycle(r.type) && months.has(r.m));
      const p = total(prev), c = total(cur);
      return { o, v: p ? (p - c) / p * 100 : null };
    }).filter((x) => x.v != null).sort((a, b) => b.v - a.v);
    $('rankReduceHint').textContent = reduce.length ? `ขยะที่ไม่ใช่รีไซเคิล · เทียบเดือนเดียวกันของปี ${y - 1} (ค่าบวก = ลดลง)` : `ต้องมีข้อมูลปี ${y - 1} ก่อนจึงจะจัดอันดับได้`;
    list('rankReduce', reduce, '%');

    // 3) ส่งครบทุกประเภท
    const submit = officeNames().map((o) => {
      const cnt = new Map();
      rows.filter((r) => r.office === o).forEach((r) => cnt.set(r.m, (cnt.get(r.m) || 0) + 1));
      return { o, v: [...cnt.values()].filter((n) => n >= nT).length };
    }).sort((a, b) => b.v - a.v);
    list('rankSubmit', submit, ' เดือน', 0);
  }

  /* ===================================================== excel */

  function sheetFrom(aoa, widths) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = (widths || aoa[0].map((_, i) => i === 0 ? 26 : 14)).map((w) => ({ wch: w }));
    return ws;
  }
  const r2 = (v) => v == null ? null : Math.round(v * 100) / 100;

  function exportDashboard() {
    const f = getFilter();
    const wb = XLSX.utils.book_new();
    const title = [['ปริมาณขยะ ' + (CFG.ORG_NAME || '') + ' — ' + periodText(f)], ['ดาวน์โหลดเมื่อ ' + new Date().toLocaleString('th-TH')], []];

    const p = pivotData(f);
    XLSX.utils.book_append_sheet(wb, sheetFrom([...title, p.header, ...p.body.map((r) => r.map((v, i) => i ? r2(v) : v)), p.foot.map((v, i) => i ? r2(v) : v)]), p.byMonth ? 'สรุปรายเดือน' : 'สรุปตามหน่วยงาน');

    const yr = state.rows.filter((r) => match(f, r, { ignoreType: true, ignoreMonth: true }));
    const mAoa = [['เดือน', ...state.types, 'รวม (กก.)']];
    MONTHS.forEach((mn, i) => {
      const rr = yr.filter((r) => r.m === i + 1);
      const v = state.types.map((t) => { const x = rr.filter((r) => r.type === t && r.kg != null); return x.length ? r2(total(x)) : null; });
      mAoa.push([mn, ...v, r2(total(rr))]);
    });
    mAoa.push(['รวมทั้งปี', ...state.types.map((t) => r2(total(yr.filter((r) => r.type === t)))), r2(total(yr))]);
    XLSX.utils.book_append_sheet(wb, sheetFrom([[`รายเดือน พ.ศ. ${f.Y} · ${f.O || 'ทุกหน่วยงาน'}`], [], ...mAoa]), 'รายเดือน ' + f.Y);

    const yrRows = state.rows.filter((r) => (!f.O || r.office === f.O) && (!f.T || r.type === f.T));
    const ys = [...new Set(yrRows.map((r) => r.y))].sort();
    const yAoa = [['ปี (พ.ศ.)', ...MONTHS, 'รวมทั้งปี']];
    ys.forEach((y) => {
      const rr = yrRows.filter((r) => r.y === y);
      yAoa.push([y, ...MONTHS.map((_, i) => { const x = rr.filter((r) => r.m === i + 1 && r.kg != null); return x.length ? r2(total(x)) : null; }), r2(total(rr))]);
    });
    XLSX.utils.book_append_sheet(wb, sheetFrom([[`เปรียบเทียบรายปี · ${f.O || 'ทุกหน่วยงาน'} · ${f.T || 'ทุกประเภท'}`], [], ...yAoa], [12, ...MONTHS.map(() => 11), 13]), 'เปรียบเทียบรายปี');

    XLSX.utils.book_append_sheet(wb, rawSheet(state.rows.filter((r) => match(f, r))), 'ข้อมูลดิบ');
    XLSX.writeFile(wb, `ขยะ_${(f.O || 'สภากาชาดไทย').replace(/[\\/:*?"<>|]/g, '')}_${f.M ? MS[f.M - 1].replace(/\./g, '') + '_' : ''}${f.Y}.xlsx`);
  }

  function rawSheet(rows) {
    const aoa = [['ปี (พ.ศ.)', 'เดือน', 'ชื่อเดือน', 'หน่วยงาน', 'ประเภทขยะ', 'น้ำหนัก (กก.)', 'ผู้บันทึก', 'หมายเหตุ', 'เวลาบันทึก']];
    sortRows(rows).forEach((r) => aoa.push([r.y, r.m, MONTHS[r.m - 1], r.office, r.type, r.kg, r.by, r.note, r.at ? new Date(r.at).toLocaleString('th-TH') : '']));
    return sheetFrom(aoa, [10, 7, 12, 26, 18, 14, 20, 24, 20]);
  }

  function sortRows(rows) {
    const oi = new Map(officeNames().map((o, i) => [o, i]));
    const ti = new Map(state.types.map((t, i) => [t, i]));
    return rows.slice().sort((a, b) => b.y - a.y || b.m - a.m || (oi.get(a.office) ?? 999) - (oi.get(b.office) ?? 999) || (ti.get(a.type) ?? 9) - (ti.get(b.type) ?? 9));
  }

  /* ===================================================== entry */

  function buildInputs() {
    $('wasteInputs').innerHTML = state.types.map((t, i) => `
      <div class="bin" style="--c:${typeColor(t)}">
        <div class="bin-head"><span class="icon">${typeIcon(t)}</span>${esc(t)}</div>
        <input type="number" inputmode="decimal" min="0" step="0.01" data-type="${esc(t)}" id="w${i}" placeholder="0.00">
        <div class="prev" id="wp${i}"></div>
      </div>`).join('');
    $('wasteInputs').querySelectorAll('input').forEach((el) => el.addEventListener('input', updateTotal));
  }

  function updateTotal() {
    let s = 0;
    $('wasteInputs').querySelectorAll('input').forEach((el) => { s += Number(el.value) || 0; });
    $('eTotal').textContent = fmt(s);
  }

  function renderEntry() {
    const o = $('eOffice').value, y = +$('eYear').value, m = +$('eMonth').value;
    const ex = state.rows.filter((r) => r.office === o && r.y === y && r.m === m);
    const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    const prev = state.rows.filter((r) => r.office === o && r.y === py && r.m === pm);
    state.types.forEach((t, i) => {
      const r = ex.find((x) => x.type === t);
      $('w' + i).value = r && r.kg != null ? r.kg : '';
      const p = prev.find((x) => x.type === t);
      $('wp' + i).textContent = o ? `เดือนก่อน (${MS[pm - 1]} ${py}): ${p && p.kg != null ? fmt(p.kg) + ' กก.' : '–'}` : '';
    });
    const any = ex.find((x) => x.kg != null);
    const note = $('existNote');
    if (o && any) {
      note.hidden = false; note.className = 'note';
      note.innerHTML = `⚠️ ${esc(o)} มีข้อมูล ${MONTHS[m - 1]} ${y} แล้ว${any.by ? ' (บันทึกโดย ' + esc(any.by) + ')' : ''} — แก้ไขแล้วกดบันทึกเพื่อเขียนทับ`;
      $('eNote').value = any.note || '';
    } else {
      note.hidden = true;
      $('eNote').value = '';
    }
    updateTotal();
    renderHistory(o);
  }

  function renderHistory(o) {
    if (!o) { $('history').innerHTML = '<tbody><tr><td class="empty">เลือกหน่วยงานเพื่อดูข้อมูลย้อนหลัง</td></tr></tbody>'; $('histHint').textContent = ''; return; }
    const rows = state.rows.filter((r) => r.office === o);
    const keys = [...new Set(rows.map((r) => r.y * 100 + r.m))].sort((a, b) => b - a).slice(0, 24);
    $('histHint').textContent = o + ' · 24 เดือนล่าสุด (คลิกแถวเพื่อแก้ไข)';
    $('history').innerHTML = `<thead><tr><th>เดือน</th>${state.types.map((t) => `<th><span class="sw" style="background:${typeColor(t)}"></span>${esc(t)}</th>`).join('')}<th>รวม</th><th>ผู้บันทึก</th></tr></thead><tbody>` +
      (keys.map((k) => {
        const y = Math.floor(k / 100), m = k % 100;
        const rr = rows.filter((r) => r.y === y && r.m === m);
        const by = (rr.find((r) => r.by) || {}).by || '';
        return `<tr data-y="${y}" data-m="${m}" style="cursor:pointer"><td>${MONTHS[m - 1]} ${y}</td>${state.types.map((t) => { const r = rr.find((x) => x.type === t); return r && r.kg != null ? `<td>${fmt(r.kg)}</td>` : '<td class="muted">–</td>'; }).join('')}<td><b>${fmt(total(rr))}</b></td><td class="left">${esc(by)}</td></tr>`;
      }).join('') || `<tr><td class="empty" colspan="${state.types.length + 3}">ยังไม่มีข้อมูล</td></tr>`) + '</tbody>';
    $('history').querySelectorAll('tr[data-y]').forEach((tr) => tr.addEventListener('click', () => {
      $('eYear').value = tr.dataset.y; $('eMonth').value = tr.dataset.m; renderEntry();
      $('entryForm').scrollIntoView({ behavior: 'smooth' });
    }));
  }

  async function onSave(ev) {
    ev.preventDefault();
    const office = isAdmin() ? $('eOffice').value : sess.office;
    if (!office) { toast('กรุณาเลือกหน่วยงาน', true); return; }
    const values = {};
    let filled = 0;
    for (const el of $('wasteInputs').querySelectorAll('input')) {
      const v = el.value.trim();
      if (v !== '' && (isNaN(+v) || +v < 0)) { toast('น้ำหนักต้องเป็นตัวเลขไม่ติดลบ', true); el.focus(); return; }
      values[el.dataset.type] = v === '' ? '' : +v;
      if (v !== '') filled++;
    }
    if (!filled) { toast('กรุณากรอกน้ำหนักอย่างน้อย 1 ประเภท', true); return; }

    const payload = { office, year: +$('eYear').value, month: +$('eMonth').value, by: $('eBy').value.trim(), note: $('eNote').value.trim(), values };
    const btn = $('btnSave');
    btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
    try {
      const res = await submit(payload);
      if (!res.ok) throw new Error(res.error || 'บันทึกไม่สำเร็จ');
      localStorage.setItem('waste.by', payload.by);
      toast(`✅ บันทึกข้อมูล ${office} · ${MONTHS[payload.month - 1]} ${payload.year} เรียบร้อย`);
      await loadData();
      const n = $('existNote'); n.hidden = false; n.className = 'note ok';
      n.textContent = '✅ บันทึกเรียบร้อย ขอบคุณที่ร่วมเป็น Green Champion 🌿';
    } catch (e) {
      toast('❌ ' + e.message, true);
      if (!sess) showLogin();
    } finally {
      btn.disabled = false; btn.textContent = '💾 บันทึกข้อมูล';
    }
  }

  /* ===================================================== status */

  function renderStatus() {
    const y = +$('sYear').value;
    const rows = state.rows.filter((r) => r.y === y && r.kg != null);
    const nT = state.types.length;
    const cnt = new Map();
    rows.forEach((r) => { const k = r.office + '|' + r.m; cnt.set(k, (cnt.get(k) || 0) + 1); });
    const monthDone = MS.map((_, i) => officeNames().filter((o) => cnt.get(o + '|' + (i + 1))).length);
    $('statusTbl').innerHTML =
      `<thead><tr><th>หน่วยงาน</th>${MS.map((m) => `<th>${m}</th>`).join('')}</tr></thead><tbody>` +
      officeNames().map((o) => `<tr><td>${esc(o)}</td>${MS.map((_, i) => {
        const c = cnt.get(o + '|' + (i + 1)) || 0;
        const cls = c >= nT ? 'full' : c ? 'part' : 'none';
        return `<td><span class="dot ${cls}" title="${esc(o)} · ${MONTHS[i]}: ${c}/${nT} ประเภท"></span></td>`;
      }).join('')}</tr>`).join('') +
      `</tbody><tfoot><tr><td>ส่งแล้ว (หน่วยงาน)</td>${monthDone.map((n) => `<td>${n}/${officeNames().length}</td>`).join('')}</tr></tfoot>`;
  }

  /* ===================================================== raw */

  function rawFiltered() {
    const q = $('rSearch').value.trim().toLowerCase();
    const y = $('rYear').value;
    return sortRows(state.rows.filter((r) => (!y || r.y === +y) && (!q || [r.office, r.type, r.by, r.note, MONTHS[r.m - 1]].join(' ').toLowerCase().includes(q))));
  }

  function renderRaw() {
    const rows = rawFiltered();
    const show = rows.slice(0, 1000);
    $('rawTbl').innerHTML = `<thead><tr><th>ปี</th><th>เดือน</th><th>หน่วยงาน</th><th>ประเภทขยะ</th><th>น้ำหนัก (กก.)</th><th>ผู้บันทึก</th><th>หมายเหตุ</th><th>เวลาบันทึก</th></tr></thead><tbody>` +
      show.map((r) => `<tr><td>${r.y}</td><td class="left">${MONTHS[r.m - 1]}</td><td class="left">${esc(r.office)}</td><td class="left"><span class="sw" style="background:${typeColor(r.type)}"></span>${esc(r.type)}</td><td>${r.kg == null ? '<span class="muted">–</span>' : fmt(r.kg)}</td><td class="left">${esc(r.by)}</td><td class="left">${esc(r.note)}</td><td class="left">${r.at ? esc(new Date(r.at).toLocaleString('th-TH')) : ''}</td></tr>`).join('') + '</tbody>';
    $('rawCount').textContent = `ทั้งหมด ${fmt(rows.length, 0)} รายการ` + (rows.length > show.length ? ` (แสดง ${show.length} รายการแรก — ดาวน์โหลด Excel เพื่อดูทั้งหมด)` : '') + ` · รวม ${fmt(total(rows))} กก.`;
  }

  /* ===================================================== settings */

  function settingKeys() {
    return [
      ['h', '🎯 เป้าลดขยะ (% เทียบช่วงเดียวกันปีก่อน)'],
      ...state.types.filter((t) => !isRecycle(t)).map((t) => ['target.reduce.' + t, `ลด${t} (%)`]),
      ['target.recycleRate', 'อัตรารีไซเคิลขั้นต่ำ (%)'],
      ['h', '🌏 ค่าคาร์บอน (kgCO2e ต่อ 1 กก.)'],
      ...state.types.map((t) => ['ef.' + t, t]),
      ['saving.recycle', 'ลดได้จากการรีไซเคิล 1 กก.'],
      ['tree.kgPerYear', 'ต้นไม้ 1 ต้นดูดซับ/ปี (kgCO2e)']
    ];
  }

  function buildSettingInputs() {
    $('settingInputs').innerHTML = settingKeys().map(([k, l]) => k === 'h'
      ? `<h4>${esc(l)}</h4>`
      : `<label>${esc(l)}<input type="number" step="0.01" min="0" data-key="${esc(k)}" value="${esc(setv(k))}"></label>`).join('');
  }

  async function onSaveSettings(ev) {
    ev.preventDefault();
    const settings = {};
    for (const el of $('settingInputs').querySelectorAll('input')) {
      const v = el.value.trim();
      if (v === '' || isNaN(+v) || +v < 0) { toast('กรุณาใส่ตัวเลขไม่ติดลบ', true); el.focus(); return; }
      settings[el.dataset.key] = +v;
    }
    const btn = $('btnTargets'); btn.disabled = true;
    try {
      const r = await api('saveSettings', { settings });
      if (!r.ok) throw new Error(r.error);
      state.settings = { ...DEFAULT_SET, ...(r.settings || settings) };
      renderDash();
      toast('✅ บันทึกการตั้งค่าเรียบร้อย');
    } catch (e) { toast('❌ ' + e.message, true); if (!sess) showLogin(); } finally { btn.disabled = false; }
  }

  async function onChangePin(ev) {
    ev.preventDefault();
    const oldPin = $('pOld').value.trim(), newPin = $('pNew').value.trim(), newPin2 = $('pNew2').value.trim();
    if (!oldPin) return toast('กรุณาใส่ PIN เดิม', true);
    if (!/^\d{4,8}$/.test(newPin)) return toast('PIN ใหม่ต้องเป็นตัวเลข 4–8 หลัก', true);
    if (newPin !== newPin2) return toast('ยืนยัน PIN ใหม่ไม่ตรงกัน', true);
    if (newPin === oldPin) return toast('PIN ใหม่ต้องไม่ซ้ำกับ PIN เดิม', true);
    if (/^(\d)\1+$/.test(newPin) || '0123456789'.includes(newPin) || '9876543210'.includes(newPin)) return toast('PIN นี้เดาง่ายเกินไป กรุณาเลือก PIN อื่น', true);
    const btn = $('btnPin'); btn.disabled = true;
    try {
      const r = await api('changePin', { oldPin, newPin });
      if (!r.ok) throw new Error(r.error);
      ['pOld', 'pNew', 'pNew2'].forEach((id) => { $(id).value = ''; });
      toast('✅ เปลี่ยน PIN เรียบร้อย ครั้งหน้าใช้ PIN ใหม่ในการเข้าสู่ระบบ');
    } catch (e) { toast('❌ ' + e.message, true); if (!sess) showLogin(); } finally { btn.disabled = false; }
  }

  /* ===================================================== ui */

  function setLoading(on) { $('loading').hidden = !on; }
  let toastT;
  function toast(msg, err) {
    const t = $('toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4200);
  }

  function switchTab(name) {
    if (name === 'status' && !isAdmin()) name = 'dash';
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
    if (location.hash.slice(1) !== name) history.replaceState(null, '', location.search + '#' + name);
  }

  function bind() {
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    ['fYear', 'fMonth', 'fOffice', 'fType'].forEach((id) => $(id).addEventListener('change', renderDash));
    $('btnRefresh').addEventListener('click', loadData);
    $('btnExcel').addEventListener('click', exportDashboard);
    $('segOffice').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      state.officeMode = b.dataset.mode;
      $('segOffice').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      renderOffice(getFilter());
    }));

    $('loginForm').addEventListener('submit', onLogin);
    $('lEye').addEventListener('click', () => { const i = $('lPin'); i.type = i.type === 'password' ? 'text' : 'password'; });
    $('btnLogout').addEventListener('click', logout);

    ['eOffice', 'eYear', 'eMonth'].forEach((id) => $(id).addEventListener('change', renderEntry));
    $('entryForm').addEventListener('submit', onSave);
    $('btnClear').addEventListener('click', () => { $('wasteInputs').querySelectorAll('input').forEach((el) => { el.value = ''; }); $('eNote').value = ''; updateTotal(); });
    $('eBy').value = localStorage.getItem('waste.by') || '';

    $('kYear').addEventListener('change', renderRank);
    $('sYear').addEventListener('change', renderStatus);
    $('rSearch').addEventListener('input', renderRaw);
    $('rYear').addEventListener('change', renderRaw);
    $('btnRawExcel').addEventListener('click', () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, rawSheet(rawFiltered()), 'ข้อมูลขยะ');
      XLSX.writeFile(wb, `ข้อมูลขยะ_${CFG.ORG_NAME || ''}_${$('rYear').value || 'ทุกปี'}.xlsx`);
    });
    $('pinForm').addEventListener('submit', onChangePin);
    $('targetForm').addEventListener('submit', onSaveSettings);

    if (CFG.ORG_NAME) document.querySelectorAll('.org-name').forEach((el) => { el.textContent = CFG.ORG_NAME; });
    $('demoBanner').hidden = !DEMO;
  }

  /* ===================================================== demo data */

  function makeDemo() {
    const offices = ['โรงพยาบาลจุฬาฯ', 'โรงพยาบาลสมเด็จฯ', 'ศูนย์โลหิตฯ', 'สถานเสาวภา', 'ศูนย์พลาสมาฯ', 'ศูนย์บริจาคอวัยวะ', 'ศูนย์ดวงตา', 'สนง.จัดหารายได้', 'สนง.บรรเทาทุกข์', 'สนง.ทรัพย์สิน', 'สนง.เลขาธิการ', 'กลยุทธ์องค์กร + จัดซื้อ', 'สนง.คลัง', 'สนง.ตรวจสอบ', 'สนง.บริหารกลาง', 'สนง.บุคคล', 'สนง.ยุวกาชาด', 'สนง.เทคโนโลยี', 'สนง.เหล่ากาชาด', 'สนง.กายภาพ', 'ศูนย์ฝึกอบรม', 'สนง.สารนิเทศ', 'จดหมายเหตุ'];
    const scale = [400000, 40000, 30000, 3000, 1500, 180, 130, 550, 450, 90, 60, 30, 250, 110, 150, 140, 120, 150, 140, 120, 90, 40, 45];
    const types = ['ขยะทั่วไป', 'ขยะเปียก', 'ขยะรีไซเคิล รวม', 'ขยะติดเชื้อ'];
    const ratio = (i) => i < 5 ? [1, .03, .15, .4] : [1, .35, .12, 0];
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const rows = [];
    const Y = nowBE();
    [[Y - 1, 12], [Y, 10]].forEach(([y, last]) => {
      for (let m = 1; m <= last; m++) {
        offices.forEach((o, i) => {
          if (y === Y && m === last && i % 4 === 1) return; // บางหน่วยงานยังไม่ส่ง
          types.forEach((t, k) => {
            const trend = y === Y ? (0.88 + (i % 7) * 0.04) * (k === 2 ? 1.25 : 1) : 1;
            const kg = Math.round(scale[i] * ratio(i)[k] * trend * (0.85 + rnd() * 0.3) * 100) / 100;
            rows.push({ y, m, office: o, type: t, kg, by: 'ตัวอย่าง', note: '', at: '' });
          });
        });
      }
    });
    return { offices: offices.map((name) => ({ name })), types, rows, settings: { ...DEFAULT_SET } };
  }

  /* ===================================================== start */
  Chart.defaults.font.family = "'IBM Plex Sans Thai', 'Prompt', sans-serif";
  Chart.defaults.font.size = 13;
  Chart.defaults.color = '#c9e6d8';
  Chart.defaults.borderColor = 'rgba(134, 239, 172, .1)';
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.padding = 16;
  Chart.defaults.plugins.legend.labels.color = '#eafff3';
  Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(2, 12, 9, .95)';
  Chart.defaults.plugins.tooltip.borderColor = 'rgba(163, 230, 53, .35)';
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.padding = 12;
  Chart.defaults.plugins.tooltip.cornerRadius = 12;
  Chart.defaults.elements.bar.borderRadius = 8;

  bind();
  if (sess && sess.token) loadData(); else showLogin();
})();
