/* ── Globals ──────────────────────────────────────────────────── */
let currentDays = [];
let currentRaces = [];
let currentRaceId = null;
let currentRaceData = null;

/* ── Init ─────────────────────────────────────────────────────── */
async function init() {
  const years = await fetch('/api/years').then(r => r.json());
  const yearSel = document.getElementById('year-select');
  for (const y of years) {
    const opt = document.createElement('option');
    opt.value = y; opt.textContent = y;
    yearSel.appendChild(opt);
  }
  // Default to most recent year + most recent month that has data
  const d = new Date();
  yearSel.value = years[0]; // most recent year
  const monthSel = document.getElementById('month-select');
  monthSel.value = ''; // all months by default (most recent year likely has few entries)
  yearSel.addEventListener('change', loadDays);
  monthSel.addEventListener('change', loadDays);
  document.getElementById('track-search').addEventListener('input', filterDays);
  await loadDays();
}

/* ── Days sidebar ─────────────────────────────────────────────── */
async function loadDays() {
  const year  = document.getElementById('year-select').value;
  const month = document.getElementById('month-select').value;
  const params = new URLSearchParams();
  if (year)  params.set('year', year);
  if (month) params.set('month', month);

  const list = document.getElementById('days-list');
  list.innerHTML = '<div class="sidebar-loading"><span class="sidebar-spinner"></span>Loading…</div>';

  const days = await fetch(`/api/days?${params}`).then(r => r.json());
  currentDays = days;
  renderDays(days);
}

function filterDays() {
  const q = document.getElementById('track-search').value.toLowerCase();
  const filtered = q
    ? currentDays.filter(d => d.track.toLowerCase().includes(q) || d.track_name.toLowerCase().includes(q))
    : currentDays;
  renderDays(filtered);
}

function renderDays(days) {
  const list = document.getElementById('days-list');
  list.innerHTML = '';

  if (days.length === 500) {
    const warn = document.createElement('div');
    warn.style.cssText = 'padding:8px 12px;font-size:10.5px;color:#f4a261;background:#1a2030;border-bottom:1px solid #2e3f60;';
    warn.textContent = 'Showing first 500 entries — use the month filter to narrow results.';
    list.appendChild(warn);
  }

  // Normalize dates and group by date
  for (const d of days) d.date = normalizeDate(d.date);
  const byDate = {};
  for (const d of days) {
    (byDate[d.date] = byDate[d.date] || []).push(d);
  }

  for (const [date, tracks] of Object.entries(byDate)) {
    const d = new Date(normalizeDate(date) + 'T12:00:00');
    const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

    const group = document.createElement('div');
    group.className = 'day-group';

    const dateEl = document.createElement('div');
    dateEl.className = 'day-date';
    dateEl.textContent = label;
    group.appendChild(dateEl);

    for (const t of tracks) {
      const row = document.createElement('div');
      row.className = 'day-track';
      row.dataset.date = t.date;
      row.dataset.track = t.track;
      row.innerHTML = `
        <div>
          <div class="day-track-name">${t.track} — ${t.track_name}</div>
          <div class="day-track-meta">${t.track_state || t.track_country}</div>
        </div>
        <div class="day-track-badge">${t.race_count}R</div>
      `;
      row.addEventListener('click', () => loadRaceDay(t.date, t.track, row));
      group.appendChild(row);
    }
    list.appendChild(group);
  }
}

/* ── Race day ─────────────────────────────────────────────────── */
async function loadRaceDay(date, track, clickedEl) {
  document.querySelectorAll('.day-track.active').forEach(el => el.classList.remove('active'));
  clickedEl.classList.add('active');

  document.getElementById('chart-area').innerHTML = '<div class="loading">Loading…</div>';
  document.getElementById('race-nav').classList.remove('hidden');

  const races = await fetch(`/api/races?date=${date}&track=${track}`).then(r => r.json());
  for (const r of races) r.date = normalizeDate(r.date);
  currentRaces = races;

  const d = new Date(date + 'T12:00:00');
  const label = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  // Find track name from sidebar data
  const dayEntry = currentDays.find(e => e.date === date && e.track === track);
  const trackName = dayEntry ? dayEntry.track_name : track;

  document.getElementById('race-nav-info').textContent = `${trackName} · ${label}`;

  const tabs = document.getElementById('race-tabs');
  tabs.innerHTML = '';
  for (const r of races) {
    const tab = document.createElement('button');
    tab.className = 'race-tab';
    tab.textContent = `R${r.number}`;
    tab.title = r.type || '';
    tab.addEventListener('click', () => loadRace(r.id, tab));
    tabs.appendChild(tab);
  }

  if (races.length > 0) {
    loadRace(races[0].id, tabs.firstChild);
  } else {
    document.getElementById('chart-area').innerHTML = '<div class="loading">No races found.</div>';
  }
}

/* ── Individual race ──────────────────────────────────────────── */
async function loadRace(raceId, tabEl) {
  document.querySelectorAll('.race-tab.active').forEach(el => el.classList.remove('active'));
  if (tabEl) tabEl.classList.add('active');

  currentRaceId = raceId;
  document.getElementById('chart-area').innerHTML = '<div class="loading">Loading race…</div>';

  const [data, probData] = await Promise.all([
    fetch(`/api/race/${raceId}`).then(r => r.json()),
    fetch(`/api/race/${raceId}/win-probability`).then(r => r.json()).catch(() => null),
  ]);
  currentRaceData = data;

  const chartArea = document.getElementById('chart-area');
  chartArea.innerHTML = '';
  chartArea.appendChild(buildRaceChart(data));
  if (probData && probData.horses && probData.horses.length > 0) {
    chartArea.appendChild(buildProbSection(data, probData));
  }
}

/* ── Race chart builder ────────────────────────────────────────── */
function buildRaceChart(data) {
  const { starters, fractionals, exotics, scratches } = data;
  const race = { ...data.race, date: normalizeDate(data.race.date) };

  const chart = el('div', 'race-chart');

  // ── Header ──
  const header = el('div', 'chart-header');
  const left = el('div');
  left.innerHTML = `
    <div class="chart-track-name">${race.track_name}</div>
    <div class="chart-date-race">${fmtDate(race.date)} · Race ${race.number}${race.race_name ? ' — ' + race.race_name : ''}</div>
  `;
  const right = el('div', 'chart-race-type');
  right.innerHTML = `
    <div class="chart-distance">${race.distance_text || race.distance_compact || ''}</div>
    <div class="chart-conditions">${race.surface || ''}${race.course ? ' (' + race.course + ')' : ''} · ${race.track_condition || ''}</div>
  `;
  header.appendChild(left);
  header.appendChild(right);
  chart.appendChild(header);

  // ── Info bar ──
  const infoBar = el('div', 'chart-info-bar');
  const infoParts = [
    ['Type', [race.type || '', race.breed ? `(${race.breed})` : ''].filter(Boolean).join(' ')],
    race.grade ? ['Grade', `G${race.grade}${race.black_type ? ' ' + race.black_type : ''}`] : null,
    race.purse ? ['Purse', '$' + Number(race.purse).toLocaleString()] : null,
    race.post_time ? ['Post', race.post_time] : null,
    race.final_time ? ['Final', race.final_time] : null,
    race.weather ? ['Weather', race.weather + (race.wind_speed ? ` ${race.wind_speed}mph ${race.wind_direction || ''}` : '')] : null,
    race.start_comments ? ['Start', race.start_comments] : null,
    race.off_turf ? ['Note', 'Off turf → ' + (race.surface || '') + ' ' + (race.course || '')] : null,
  ].filter(Boolean);

  for (const [lbl, val] of infoParts) {
    const item = el('div', 'info-item');
    item.innerHTML = `<span class="info-label">${lbl}:</span><span>${val}</span>`;
    infoBar.appendChild(item);
  }

  // Replay button
  const replayBtn = el('button', 'btn-replay');
  replayBtn.textContent = '▶ Replay Race';
  replayBtn.addEventListener('click', () => openReplay(data));
  infoBar.appendChild(replayBtn);
  chart.appendChild(infoBar);

  // ── Conditions text ──
  if (race.conditions) {
    const condDiv = el('div');
    condDiv.style.cssText = 'padding:5px 14px 6px;font-size:10.5px;color:#555;background:#fffcf5;border-bottom:1px solid #e8dfc8;font-family:Georgia,serif;font-style:italic;';
    condDiv.textContent = race.conditions;
    chart.appendChild(condDiv);
  }

  // ── Running line table ──
  const calls = buildCallColumns(fractionals, starters);
  const tableWrap = el('div', 'chart-table-wrap');
  const table = el('table', 'chart-table');

  // Header row
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  const headers = [
    ['left', 'Last Raced'],
    ['center', 'Pgm'],
    ['left', 'Horse Name (Jockey)'],
    ['center', 'Wgt'],
    ['center', 'M/E'],
    ['center', 'PP'],
    ...calls.map(c => ['center', c.label]),
    ['center', 'Fin'],
    ['center', 'Odds'],
    ['left', 'Comments'],
  ];
  for (const [align, label] of headers) {
    const th = document.createElement('th');
    th.textContent = label;
    if (align === 'left') th.classList.add('left');
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  // Body rows
  const tbody = document.createElement('tbody');
  // Sort by official position (nulls last), then program
  const sorted = [...starters].sort((a, b) => {
    if (a.official_position == null && b.official_position == null) return 0;
    if (a.official_position == null) return 1;
    if (b.official_position == null) return -1;
    return a.official_position - b.official_position;
  });

  for (const s of sorted) {
    const row = document.createElement('tr');
    if (s.winner) row.classList.add('winner');

    // Build POC map for this starter: point → data
    const pocByPoint = {};
    for (const poc of (s.points_of_call || [])) pocByPoint[poc.point] = poc;

    // Last raced
    const lrTd = el('td', 'last-raced left');
    if (s.last_raced_date) {
      const lrDate = fmtShortDate(s.last_raced_date);
      const lrTrack = s.last_raced_track || '';
      const lrRace = s.last_raced_number ? s.last_raced_number : '';
      const lrPos = s.last_raced_position ? fmtOrdinal(s.last_raced_position) : '';
      lrTd.innerHTML = `<span class="last-raced-date">${lrDate}</span> <span>${lrTrack}${lrRace}${lrPos ? ' ' + lrPos : ''}</span>`;
    } else {
      lrTd.textContent = '—';
    }
    row.appendChild(lrTd);

    // Program
    row.appendChild(tdText(s.program));

    // Horse + jockey
    const nameTd = el('td', 'left');
    const jockey = s.jockey_last
      ? (s.jockey_first ? s.jockey_first[0] + '. ' : '') + s.jockey_last
      : '';
    const dqBadge = s.disqualified ? ' <span style="background:#8b0000;color:#fff;padding:1px 4px;border-radius:2px;font-size:9px;">DQ</span>' : '';
    const dhBadge = s.position_dead_heat ? ' <span style="background:#555;color:#fff;padding:1px 4px;border-radius:2px;font-size:9px;">DH</span>' : '';
    nameTd.innerHTML = `
      <div class="horse-name">${s.horse || ''}${s.winner ? ' <span class="badge-win">WIN</span>' : ''}${s.favorite ? ' <span class="badge-fav">FAV</span>' : ''}${dqBadge}${dhBadge}</div>
      <div class="horse-sub">${jockey ? '(' + jockey + ')' : ''} ${s.trainer_last ? 'Tr: ' + s.trainer_last : ''}</div>
    `;
    row.appendChild(nameTd);

    // Weight
    const wgt = s.weight ? s.weight + (s.jockey_allowance ? '<sup>-' + s.jockey_allowance + '</sup>' : '') : '';
    const wgtTd = document.createElement('td');
    wgtTd.innerHTML = wgt;
    row.appendChild(wgtTd);

    // Med/Equip
    const medTd = el('td');
    if (s.medication_equipment) {
      medTd.innerHTML = `<span class="badge-med">${s.medication_equipment}</span>`;
    }
    row.appendChild(medTd);

    // PP
    row.appendChild(tdText(s.pp));

    // Call columns
    for (const call of calls) {
      const poc = pocByPoint[call.point];
      const td = el('td', 'call-cell');
      if (poc) {
        const pos = poc.position != null ? poc.position : '—';
        const len = formatLengths(poc.tot_len_bhd, poc.len_ahead, poc.position);
        td.innerHTML = `<span class="call-pos">${pos}</span><span class="call-len">${len}</span>`;
      } else {
        td.textContent = '—';
      }
      row.appendChild(td);
    }

    // Fin (official position)
    const finPos = s.official_position != null ? s.official_position : s.finish_position;
    const finTd = el('td');
    finTd.innerHTML = `<strong>${finPos != null ? finPos : '—'}</strong>`;
    row.appendChild(finTd);

    // Odds
    const oddsTd = el('td');
    oddsTd.textContent = s.odds != null ? parseFloat(s.odds).toFixed(2) : '—';
    row.appendChild(oddsTd);

    // Comments
    const cmtTd = el('td', 'left');
    cmtTd.textContent = s.comments || '';
    row.appendChild(cmtTd);

    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  chart.appendChild(tableWrap);

  // ── Fractionals ──
  if (fractionals.length > 0) {
    const fracDiv = el('div', 'chart-fractionals');
    const fracRow = el('div', 'frac-row');
    for (const f of fractionals) {
      const item = el('div', 'frac-item');
      item.innerHTML = `<span class="frac-call">${f.compact}:</span> <span class="frac-time">${f.time || '—'}</span>`;
      fracRow.appendChild(item);
    }
    fracDiv.appendChild(fracRow);
    chart.appendChild(fracDiv);
  }

  // ── WPS Payoffs ──
  const wpsHorses = sorted.filter(s => s.wps && s.wps.length > 0);
  if (wpsHorses.length > 0) {
    const wpsDiv = el('div', 'chart-wps');
    const wpsH = el('div', 'wps-header');
    wpsH.textContent = 'Mutuel Payoffs';
    wpsDiv.appendChild(wpsH);
    const grid = el('div', 'wps-grid');
    for (const s of wpsHorses) {
      const row = el('div', 'wps-horse');
      const name = el('span', 'wps-name');
      name.textContent = `${s.program}. ${s.horse}`;
      row.appendChild(name);
      for (const w of s.wps.sort((a, b) => {
        const order = { Win: 0, Place: 1, Show: 2 };
        return (order[a.type] ?? 3) - (order[b.type] ?? 3);
      })) {
        const payEl = el('span', 'wps-payoff');
        payEl.innerHTML = `$${parseFloat(w.payoff).toFixed(2)} <span class="wps-type">${w.type}</span>`;
        row.appendChild(payEl);
      }
      grid.appendChild(row);
    }
    wpsDiv.appendChild(grid);
    chart.appendChild(wpsDiv);
  }

  // ── Exotics ──
  if (exotics.length > 0) {
    const exoDiv = el('div', 'chart-exotics');
    const exoGrid = el('div', 'exotics-grid');
    for (const e of exotics) {
      const item = el('div', 'exotic-item');
      item.innerHTML = `<span class="exotic-name">${e.name}</span> <span class="exotic-nums">${e.winning_numbers}</span> $<span class="exotic-payoff">${parseFloat(e.payoff).toFixed(2)}</span>${e.pool ? ` <span style="color:#888;font-size:10px;">(Pool: $${Number(e.pool).toLocaleString()})</span>` : ''}`;
      exoGrid.appendChild(item);
    }
    exoDiv.appendChild(exoGrid);
    chart.appendChild(exoDiv);
  }

  // ── Scratches ──
  if (scratches.length > 0) {
    const scrDiv = el('div', 'chart-scratches');
    scrDiv.textContent = 'Scratched: ' + scratches.map(s => s.horse + (s.reason ? ' (' + s.reason + ')' : '')).join(' · ');
    chart.appendChild(scrDiv);
  }

  // ── Footnotes ──
  if (race.footnotes) {
    const fn = el('div', 'chart-footnotes');
    fn.textContent = race.footnotes;
    chart.appendChild(fn);
  }

  return chart;
}

/* ── Call columns helper ─────────────────────────────────────── */
function buildCallColumns(fractionals, starters) {
  // Collect distinct non-Start call points, tracking compact label per point
  const pointInfo = new Map(); // point → {compact, feet}
  for (const s of starters) {
    for (const poc of (s.points_of_call || [])) {
      if (poc.compact === 'Start') continue;
      if (!pointInfo.has(poc.point)) {
        pointInfo.set(poc.point, { compact: poc.compact, feet: poc.feet });
      }
    }
  }

  // Build fractional lookup by furlongs to find timing labels
  // (fractional point numbers differ from POC point numbers)
  const fracByFurlongs = {};
  for (const f of fractionals) {
    if (f.furlongs) fracByFurlongs[parseFloat(f.furlongs).toFixed(2)] = f;
  }

  const points = [...pointInfo.keys()].sort((a, b) => a - b);
  return points.map(pt => {
    const info = pointInfo.get(pt);
    // Try to find a fractional that matches by furlongs (for timing annotation)
    const furlKey = info.feet ? (info.feet / 660).toFixed(2) : null;
    const frac = furlKey ? fracByFurlongs[furlKey] : null;
    // Use POC compact as canonical name, fractional compact as fallback
    const label = info.compact || (frac ? frac.compact : `P${pt}`);
    return { point: pt, label };
  });
}

/* ── Helpers ─────────────────────────────────────────────────── */
function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}
function tdText(text) {
  const td = document.createElement('td');
  td.textContent = text ?? '—';
  return td;
}
function normalizeDate(dateStr) {
  // Strip time component if present (e.g. "2016-07-24T06:00:00.000Z" → "2016-07-24")
  return dateStr ? dateStr.slice(0, 10) : '';
}
function fmtDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(normalizeDate(dateStr) + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}
function fmtShortDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(normalizeDate(dateStr) + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
}
function fmtOrdinal(n) {
  if (n == null) return '';
  const s = ['th','st','nd','rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.slice(0, max) + '…' : str;
}

// Format the lengths-behind superscript (or hd/nk/nose)
function formatLengths(totLenBhd, lenAhead, position) {
  if (position === 1) {
    // Leader: show gap to 2nd
    if (lenAhead == null) return '';
    return formatLen(lenAhead) + 'A';
  }
  if (totLenBhd == null) return '';
  return formatLen(totLenBhd);
}
function formatLen(v) {
  if (v == null) return '';
  const n = parseFloat(v);
  if (n < 0.1) return 'N';   // nose
  if (n < 0.4) return 'H';   // head
  if (n < 0.8) return '½';
  if (n < 1.3) return '1';
  // Fractional lengths
  const whole = Math.floor(n);
  const frac = n - whole;
  let suffix = '';
  if (frac >= 0.7) suffix = '¾';
  else if (frac >= 0.4) suffix = '½';
  else if (frac >= 0.15) suffix = '¼';
  return whole + suffix;
}

/* ── Win Probability Panel ─────────────────────────────────────── */
// PALETTE is defined in replay.js (loaded before this file)

function buildProbSection(data, probData) {
  const { horses, calls, probs_position, probs_energy, trip } = probData;

  const section = el('div', 'chart-prob-section');

  // ── Header + toggle ──
  const header = el('div', 'prob-header');
  const title  = el('span', 'prob-title');
  title.textContent = 'Win Probability by Call Point';
  const toggleGroup = el('div', 'prob-toggle-group');
  const btnPos    = el('button', 'prob-toggle active');
  btnPos.dataset.mode = 'position';
  btnPos.textContent  = 'Position';
  const btnEnergy = el('button', 'prob-toggle');
  btnEnergy.dataset.mode = 'energy';
  btnEnergy.textContent  = 'Position + Pace';
  toggleGroup.appendChild(btnPos);
  toggleGroup.appendChild(btnEnergy);
  header.appendChild(title);
  header.appendChild(toggleGroup);
  section.appendChild(header);

  // ── SVG chart ──
  const SVG_W  = 880;
  const SVG_H  = 280;
  const M      = { top: 18, right: 24, bottom: 32, left: 46 };
  const PLOT_W = SVG_W - M.left - M.right;
  const PLOT_H = SVG_H - M.top  - M.bottom;
  const NS     = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    return e;
  }

  function buildSvg(probs) {
    const svg = svgEl('svg', { viewBox: `0 0 ${SVG_W} ${SVG_H}`, class: 'prob-svg' });
    const g   = svgEl('g',   { transform: `translate(${M.left},${M.top})` });
    svg.appendChild(g);

    // Background
    g.appendChild(svgEl('rect', { width: PLOT_W, height: PLOT_H, fill: '#fafafa', stroke: '#ddd' }));

    // Horizontal grid lines
    for (const pct of [25, 50, 75, 100]) {
      const y = PLOT_H - (pct / 100) * PLOT_H;
      g.appendChild(svgEl('line', {
        x1: 0, x2: PLOT_W, y1: y, y2: y,
        stroke: pct === 50 ? '#ccc' : '#e8e8e8', 'stroke-dasharray': '3,3',
      }));
      const lbl = svgEl('text', { x: -5, y: y + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#888' });
      lbl.textContent = pct + '%';
      g.appendChild(lbl);
    }

    // X axis
    const xStep = calls.length > 1 ? PLOT_W / (calls.length - 1) : PLOT_W;
    calls.forEach((call, i) => {
      const x = i * xStep;
      g.appendChild(svgEl('line', { x1: x, x2: x, y1: PLOT_H, y2: PLOT_H + 5, stroke: '#999' }));
      const lbl = svgEl('text', { x, y: PLOT_H + 15, 'text-anchor': 'middle', 'font-size': 10, fill: '#555' });
      lbl.textContent = call.label;
      g.appendChild(lbl);
    });

    // Lines per horse
    horses.forEach((horse, hi) => {
      const color = PALETTE[hi % PALETTE.length];
      const pts   = calls.map((call, i) => {
        const p = probs[call.label]?.[horse.id] ?? 0;
        return { x: i * xStep, y: PLOT_H - (p / 100) * PLOT_H, p };
      });

      const d = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
      g.appendChild(svgEl('path', {
        d, stroke: color, 'stroke-width': horse.winner ? 2.5 : 1.5,
        fill: 'none', opacity: horse.winner ? 1 : 0.72,
      }));

      for (const pt of pts) {
        const c = svgEl('circle', {
          cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: 3,
          fill: color, stroke: '#fff', 'stroke-width': 1,
        });
        const t = document.createElementNS(NS, 'title');
        t.textContent = `${horse.horse}: ${pt.p.toFixed(1)}%`;
        c.appendChild(t);
        g.appendChild(c);
      }

      // Program label at last point (if prob > 1%)
      const last = pts[pts.length - 1];
      if (last.p >= 1) {
        const lbl = svgEl('text', {
          x: (last.x + 4).toFixed(1), y: (last.y + 4).toFixed(1),
          'font-size': 9, fill: color,
        });
        lbl.textContent = horse.program;
        g.appendChild(lbl);
      }
    });

    return svg;
  }

  let mode = 'position';
  const svgWrap = el('div', 'prob-svg-container');
  svgWrap.appendChild(buildSvg(probs_position));
  section.appendChild(svgWrap);

  function setMode(m) {
    mode = m;
    btnPos.classList.toggle('active', m === 'position');
    btnEnergy.classList.toggle('active', m === 'energy');
    svgWrap.innerHTML = '';
    svgWrap.appendChild(buildSvg(m === 'position' ? probs_position : probs_energy));
  }
  btnPos.addEventListener('click', () => setMode('position'));
  btnEnergy.addEventListener('click', () => setMode('energy'));

  // ── Legend ──
  const legend = el('div', 'prob-legend');
  horses.forEach((h, i) => {
    const item = el('div', 'prob-legend-item');
    const dot  = el('span', 'prob-legend-dot');
    dot.style.background = PALETTE[i % PALETTE.length];
    const name = el('span', 'prob-legend-name');
    name.textContent = `${h.program}. ${h.horse}${h.winner ? ' ✓' : ''}`;
    item.appendChild(dot);
    item.appendChild(name);
    legend.appendChild(item);
  });
  section.appendChild(legend);

  // ── Trip quality ──
  const tripSection = el('div', 'prob-trip-section');
  const tripHdr = el('div', 'prob-trip-header');
  tripHdr.textContent = 'Trip Quality';
  tripSection.appendChild(tripHdr);

  const tripGrid = el('div', 'prob-trip-grid');
  horses.forEach((h, i) => {
    const t = trip[h.id];
    if (!t) return;
    const color = PALETTE[i % PALETTE.length];

    const card = el('div', 'trip-card');

    const meta = el('div', 'trip-meta');
    const nameSp = el('span', 'trip-name');
    nameSp.style.color = color;
    nameSp.textContent = `${h.program}. ${h.horse}`;
    meta.appendChild(nameSp);

    const assess = el('span', 'trip-assessment');
    assess.textContent = t.assessment;
    meta.appendChild(assess);

    if (t.signal) {
      const sig = el('span', `trip-signal trip-${t.signal.toLowerCase()}`);
      sig.textContent = t.signal;
      meta.appendChild(sig);
    }
    if (t.gateIssue) {
      const gf = el('span', 'trip-gate-flag');
      gf.textContent = 'GATE';
      meta.appendChild(gf);
    }
    card.appendChild(meta);

    // Z-bar
    const zbar = el('div', 'trip-zbar');
    for (const { section, z } of (t.sections || [])) {
      const seg = el('div', 'trip-seg');
      seg.title = `${section}: z = ${z > 0 ? '+' : ''}${z}`;
      const intensity = Math.min(Math.abs(z) / 2, 1);
      seg.style.background = z > 0.1
        ? `rgba(28,107,58,${0.3 + intensity * 0.6})`
        : z < -0.1
        ? `rgba(192,64,0,${0.3 + intensity * 0.6})`
        : '#ddd';
      const lbl = el('span', 'trip-seg-label');
      lbl.textContent = (z > 0 ? '+' : '') + z.toFixed(1);
      seg.appendChild(lbl);
      zbar.appendChild(seg);
    }
    card.appendChild(zbar);
    tripGrid.appendChild(card);
  });
  tripSection.appendChild(tripGrid);
  section.appendChild(tripSection);

  return section;
}

/* ── Replay ────────────────────────────────────────────────────── */
function openReplay(data) {
  const { race, starters, fractionals } = data;
  document.getElementById('replay-title').textContent =
    `${race.track_name} · Race ${race.number} · ${fmtDate(race.date)}`;
  document.getElementById('replay-modal').classList.remove('hidden');

  // Build replay
  initReplay(starters, fractionals, race);
}

document.getElementById('replay-close').addEventListener('click', () => {
  document.getElementById('replay-modal').classList.add('hidden');
  stopReplay();
});
document.getElementById('replay-backdrop').addEventListener('click', () => {
  document.getElementById('replay-modal').classList.add('hidden');
  stopReplay();
});

init().catch(console.error);
