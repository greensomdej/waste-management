/* ระบบบันทึกปริมาณขยะ — Green Champion (Waste Management) */
(function () {
  'use strict';

  const CFG = window.WASTE_CONFIG || {};
  const API = (CFG.API_URL || '').trim();
  // เปิดโหมดตัวอย่างได้ด้วย ?demo=1 (ไว้ฝึกใช้งาน ไม่เขียนข้อมูลจริง)
  const DEMO = !API || new URLSearchParams(location.search).has('demo');

  const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const MS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  // สีตามระบบถังขยะ 4 สี (โทนสดใส)
  const TYPE_STYLE = {
    'ขยะทั่วไป': { c: '#3b82f6', icon: '🗑️' },
    'ขยะเปียก': { c: '#22c55e', icon: '🍃' },
    'ขยะรีไซเคิล รวม': { c: '#f59e0b', icon: '♻️' },
    'ขยะติดเชื้อ': { c: '#ef4444', icon: '☣️' }
  };
  const EXTRA = ['#8b5cf6', '#14b8a6', '#ec4899', '#0ea5e9', '#a3a3a3'];
  const YEAR_COLORS = ['#10b981', '#f59e0b', '#3b82f6', '#ec4899', '#8b5cf6', '#14b8a6'];
  const DEMO_PINS = { 'สนง.เทคโนโลยี': '1234' }; // ใช้เฉพาะโหมดตัวอย่าง

  const state = { offices: [], types: [], rows: [], charts: {}, officeMode: 'kg' };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 2) => (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: d });
  const typeColor = (t) => (TYPE_STYLE[t] || {}).c || EXTRA[Math.max(0, state.types.indexOf(t)) % EXTRA.length];
  const typeIcon = (t) => (TYPE_STYLE[t] || {}).icon || '🧺';
  const isRecycle = (t) => t.includes('รีไซเคิล');
  const nowBE = () => new Date().getFullYear() + 543;
  const officeNames = () => state.offices.map((o) => o.name);

  /* ===================================================== data */

  async function loadAll() {
    setLoading(true);
    try {
      if (DEMO) {
        if (!state.rows.length) Object.assign(state, makeDemo());
      } else {
        const res = await fetch(API + '?action=all', { method: 'GET' });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || 'API error');
        state.offices = j.offices;
        state.types = j.types;
        state.rows = j.rows;
      }
      // หน่วยงาน/ประเภทที่มีในข้อมูลแต่ไม่อยู่ในรายการ
      const on = new Set(officeNames());
      state.rows.forEach((r) => { if (!on.has(r.office)) { on.add(r.office); state.offices.push({ name: r.office, pin: false }); } });
      const tn = new Set(state.types);
      state.rows.forEach((r) => { if (!tn.has(r.type)) { tn.add(r.type); state.types.push(r.type); } });
      afterLoad();
    } catch (e) {
      console.error(e);
      toast('โหลดข้อมูลไม่สำเร็จ: ' + e.message, true);
    } finally {
      setLoading(false);
    }
  }

  async function submit(payload) {
    if (DEMO) {
      if (DEMO_PINS[payload.office] && payload.pin !== DEMO_PINS[payload.office]) return { ok: false, error: 'PIN ไม่ถูกต้อง' };
      Object.entries(payload.values).forEach(([t, v]) => {
        const kg = v === '' ? null : Number(v);
        const r = state.rows.find((x) => x.y === payload.year && x.m === payload.month && x.office === payload.office && x.type === t);
        if (r) { r.kg = kg; r.by = payload.by; r.note = payload.note; r.at = new Date().toISOString(); }
        else state.rows.push({ y: payload.year, m: payload.month, office: payload.office, type: t, kg, by: payload.by, note: payload.note, at: new Date().toISOString() });
      });
      return { ok: true };
    }
    // text/plain เพื่อหลีกเลี่ยง CORS preflight ของ Apps Script
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'submit', ...payload }) });
    return res.json();
  }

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
    fillSelect($('rYear'), [['', 'ทุกปี'], ...ys], $('rYear').value);

    const eo = $('eOffice').value || localStorage.getItem('waste.office') || '';
    fillSelect($('eOffice'), [['', '— เลือกหน่วยงาน —'], ...officeNames().map((o) => [o, o])], eo);
    const eyList = [...new Set([nowBE() + 0, nowBE() - 1, ...years()])].sort((a, b) => b - a).map((y) => [y, 'พ.ศ. ' + y]);
    fillSelect($('eYear'), eyList, $('eYear').value || nowBE());
    if (!$('eMonth').options.length) {
      const prevMonth = new Date(); prevMonth.setMonth(prevMonth.getMonth() - 1);
      fillSelect($('eMonth'), MONTHS.map((m, i) => [i + 1, m]), prevMonth.getMonth() + 1);
      if (prevMonth.getFullYear() + 543 !== nowBE()) $('eYear').value = prevMonth.getFullYear() + 543;
    }
    buildInputs();

    renderDash();
    renderEntry();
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
    renderMonthly(f);
    renderShare(f);
    renderYears(f);
    renderOffice(f);
    renderPivot(f);
  }

  function prevPeriodRows(f) {
    // เดือนเดียว → เทียบเดือนก่อนหน้า, ทั้งปี → เทียบช่วงเดือนเดียวกันของปีก่อน
    if (f.M) {
      const pm = f.M === 1 ? 12 : f.M - 1, py = f.M === 1 ? f.Y - 1 : f.Y;
      return { label: 'เทียบ ' + MS[pm - 1] + ' ' + py, rows: state.rows.filter((r) => r.y === py && r.m === pm && (!f.O || r.office === f.O)) };
    }
    const months = new Set(state.rows.filter((r) => r.y === f.Y && r.kg != null).map((r) => r.m));
    return { label: 'เทียบช่วงเดียวกันปี ' + (f.Y - 1), rows: state.rows.filter((r) => r.y === f.Y - 1 && months.has(r.m) && (!f.O || r.office === f.O)) };
  }

  function deltaHtml(cur, prev) {
    if (!prev) return '<span class="muted">ไม่มีข้อมูลเปรียบเทียบ</span>';
    const d = (cur - prev) / prev * 100;
    const cls = d > 0 ? 'up' : 'down';
    return `<span class="delta ${cls}">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d), 1)}%</span>`;
  }

  function renderKpis(f) {
    const cur = state.rows.filter((r) => match(f, r, { ignoreType: true }));
    const prev = prevPeriodRows(f);
    const all = total(cur);
    const byType = sumBy(cur, (r) => r.type);
    const prevByType = sumBy(prev.rows, (r) => r.type);
    const rec = state.types.filter(isRecycle).reduce((s, t) => s + (byType.get(t) || 0), 0);
    const prevAll = total(prev.rows);
    const offCount = new Set(cur.filter((r) => r.kg != null).map((r) => r.office)).size;

    let html = `
      <div class="kpi hero-kpi">
        <div class="lbl"><span class="ic">🌍</span> ปริมาณขยะรวม</div>
        <div class="val">${fmt(all / 1000, 2)} <small>ตัน</small></div>
        <div class="meta">${fmt(all)} กก. · ${deltaHtml(all, prevAll)}</div>
        <div class="meta">${prev.label} · ${offCount} หน่วยงานที่มีข้อมูล</div>
      </div>
      <div class="kpi" style="--c:#84cc16">
        <div class="lbl"><span class="ic">🌱</span> อัตราการรีไซเคิล</div>
        <div class="val">${all ? fmt(rec / all * 100, 1) : '–'} <small>%</small></div>
        <div class="meta">ขยะรีไซเคิล ÷ ขยะทั้งหมด</div>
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
      return {
        label: t, data: MS.map((_, i) => m.get(i + 1) ?? null),
        backgroundColor: MS.map((_, i) => (!f.M || f.M === i + 1) ? col : col + '55'),
        borderRadius: 6, stack: 's'
      };
    });
    $('hMonthly').textContent = 'พ.ศ. ' + f.Y + (f.O ? ' · ' + f.O : ' · ทั้งสภากาชาดไทย');
    chart('chMonthly', {
      type: 'bar',
      data: { labels: MS, datasets },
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
      data: { labels: types, datasets: [{ data: types.map((t) => m.get(t)), backgroundColor: types.map(typeColor), borderColor: '#fffdf7', borderWidth: 3, offset: types.map((t) => t === f.T ? 14 : 0) }] },
      options: {
        maintainAspectRatio: false, cutout: '58%',
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { callbacks: { label: (c) => { const s = c.dataset.data.reduce((a, b) => a + b, 0); return ` ${c.label}: ${fmt(c.parsed)} กก. (${fmt(c.parsed / s * 100, 1)}%)`; } } }
        }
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
      type: 'line',
      data: { labels: MS, datasets },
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
      type: 'bar',
      data: { labels: offices, datasets },
      options: {
        indexAxis: 'y', maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.dataset.raw[c.dataIndex])} กก.` + (pct ? ` (${fmt(c.parsed.x, 1)}%)` : '') } }
        },
        scales: {
          x: { stacked: true, max: pct ? 100 : undefined, ticks: { callback: pct ? (v) => v + '%' : kgTick } },
          y: { stacked: true, grid: { display: false }, ticks: { font: (c) => ({ weight: offices[c.index] === f.O ? 'bold' : 'normal' }) } }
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

    // 1) ตารางสรุป
    const p = pivotData(f);
    XLSX.utils.book_append_sheet(wb, sheetFrom([...title, p.header, ...p.body.map((r) => r.map((v, i) => i ? r2(v) : v)), p.foot.map((v, i) => i ? r2(v) : v)]), p.byMonth ? 'สรุปรายเดือน' : 'สรุปตามหน่วยงาน');

    // 2) รายเดือนแยกประเภท (ปีที่เลือก)
    const yr = state.rows.filter((r) => match(f, r, { ignoreType: true, ignoreMonth: true }));
    const mAoa = [['เดือน', ...state.types, 'รวม (กก.)']];
    MONTHS.forEach((mn, i) => {
      const rr = yr.filter((r) => r.m === i + 1);
      const v = state.types.map((t) => { const x = rr.filter((r) => r.type === t && r.kg != null); return x.length ? r2(total(x)) : null; });
      mAoa.push([mn, ...v, r2(total(rr))]);
    });
    mAoa.push(['รวมทั้งปี', ...state.types.map((t) => r2(total(yr.filter((r) => r.type === t)))), r2(total(yr))]);
    XLSX.utils.book_append_sheet(wb, sheetFrom([[`รายเดือน พ.ศ. ${f.Y} · ${f.O || 'ทุกหน่วยงาน'}`], [], ...mAoa]), 'รายเดือน ' + f.Y);

    // 3) เปรียบเทียบรายปี
    const yrRows = state.rows.filter((r) => (!f.O || r.office === f.O) && (!f.T || r.type === f.T));
    const ys = [...new Set(yrRows.map((r) => r.y))].sort();
    const yAoa = [['ปี (พ.ศ.)', ...MONTHS, 'รวมทั้งปี']];
    ys.forEach((y) => {
      const rr = yrRows.filter((r) => r.y === y);
      yAoa.push([y, ...MONTHS.map((_, i) => { const x = rr.filter((r) => r.m === i + 1 && r.kg != null); return x.length ? r2(total(x)) : null; }), r2(total(rr))]);
    });
    XLSX.utils.book_append_sheet(wb, sheetFrom([[`เปรียบเทียบรายปี · ${f.O || 'ทุกหน่วยงาน'} · ${f.T || 'ทุกประเภท'}`], [], ...yAoa], [12, ...MONTHS.map(() => 11), 13]), 'เปรียบเทียบรายปี');

    // 4) ข้อมูลดิบตามตัวกรอง
    const raw = state.rows.filter((r) => match(f, r));
    XLSX.utils.book_append_sheet(wb, rawSheet(raw), 'ข้อมูลดิบ');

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
    const off = state.offices.find((x) => x.name === o);
    $('pinWrap').hidden = !(off && off.pin);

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
    const office = $('eOffice').value;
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
    const off = state.offices.find((x) => x.name === office);
    if (off && off.pin && !$('ePin').value) { toast('กรุณาใส่ PIN ของหน่วยงาน', true); $('ePin').focus(); return; }

    const payload = { office, year: +$('eYear').value, month: +$('eMonth').value, pin: $('ePin').value, by: $('eBy').value.trim(), note: $('eNote').value.trim(), values };
    const btn = $('btnSave');
    btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
    try {
      const res = await submit(payload);
      if (!res.ok) throw new Error(res.error || 'บันทึกไม่สำเร็จ');
      localStorage.setItem('waste.office', office);
      localStorage.setItem('waste.by', payload.by);
      toast(`✅ บันทึกข้อมูล ${office} · ${MONTHS[payload.month - 1]} ${payload.year} เรียบร้อย`);
      await loadAll();
      const n = $('existNote'); n.hidden = false; n.className = 'note ok';
      n.textContent = '✅ บันทึกเรียบร้อย ขอบคุณที่ร่วมเป็น Green Champion 🌿';
    } catch (e) {
      toast('❌ ' + e.message, true);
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

  /* ===================================================== ui */

  function setLoading(on) { $('loading').hidden = !on; }
  let toastT;
  function toast(msg, err) {
    const t = $('toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4200);
  }

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
    if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
  }

  function bind() {
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    ['fYear', 'fMonth', 'fOffice', 'fType'].forEach((id) => $(id).addEventListener('change', renderDash));
    $('btnRefresh').addEventListener('click', loadAll);
    $('btnExcel').addEventListener('click', exportDashboard);
    $('segOffice').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      state.officeMode = b.dataset.mode;
      $('segOffice').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      renderOffice(getFilter());
    }));

    ['eOffice', 'eYear', 'eMonth'].forEach((id) => $(id).addEventListener('change', renderEntry));
    $('entryForm').addEventListener('submit', onSave);
    $('btnClear').addEventListener('click', () => { $('wasteInputs').querySelectorAll('input').forEach((el) => { el.value = ''; }); $('eNote').value = ''; updateTotal(); });
    $('eBy').value = localStorage.getItem('waste.by') || '';

    $('sYear').addEventListener('change', renderStatus);
    $('rSearch').addEventListener('input', renderRaw);
    $('rYear').addEventListener('change', renderRaw);
    $('btnRawExcel').addEventListener('click', () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, rawSheet(rawFiltered()), 'ข้อมูลขยะ');
      XLSX.writeFile(wb, `ข้อมูลขยะ_${CFG.ORG_NAME || ''}_${$('rYear').value || 'ทุกปี'}.xlsx`);
    });

    if (CFG.ORG_NAME) { $('orgName').textContent = CFG.ORG_NAME; $('footOrg').textContent = CFG.ORG_NAME; }
    if (CFG.PROJECT_NAME) $('projName').textContent = CFG.PROJECT_NAME;
    $('demoBanner').hidden = !DEMO;

    const h = location.hash.slice(1);
    if (['dash', 'entry', 'status', 'raw'].includes(h)) switchTab(h);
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
            const trend = y === Y ? 0.95 : 1;
            const kg = Math.round(scale[i] * ratio(i)[k] * trend * (0.85 + rnd() * 0.3) * 100) / 100;
            rows.push({ y, m, office: o, type: t, kg, by: 'ตัวอย่าง', note: '', at: '' });
          });
        });
      }
    });
    return { offices: offices.map((name) => ({ name, pin: !!DEMO_PINS[name] })), types, rows };
  }

  /* ===================================================== start */
  Chart.defaults.font.family = "'IBM Plex Sans Thai', 'Prompt', sans-serif";
  Chart.defaults.font.size = 13;
  Chart.defaults.color = '#64807a';
  Chart.defaults.borderColor = '#eaf3ee';
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.padding = 16;
  Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(15,46,36,.92)';
  Chart.defaults.plugins.tooltip.padding = 12;
  Chart.defaults.plugins.tooltip.cornerRadius = 12;
  Chart.defaults.elements.bar.borderRadius = 8;

  bind();
  loadAll();
})();
