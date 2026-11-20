(function () {
  'use strict';

  // Championship standings through the season: an animated leaderboard (bars = points) beside a racing line chart of
  // every driver's points (or championship position) after each race. One play/scrub control drives both; between races
  // the order holds, then slides. Data: the "Supercars 2026 Championship" source, one row per driver per race.
  var BOUND_DATASOURCE_ID = 'federated.0v8sc2026champ000000000001';
  var FIELDS = ['Race No', 'Round', 'Event', 'Phase', 'Driver Code', 'Driver Name', 'Car Number', 'Team', 'Team Colour',
    'Race Points', 'Points', 'Standing', 'Finals Reset', 'Note'];
  var ROWS = 25, TOPN = 10, RANKMAX = 25;
  var SHORT = { Sydney: 'SYD', Melbourne: 'MEL', Taupo: 'TAU', Christchurch: 'CHC', Tasmania: 'TAS', Darwin: 'DAR', Townsville: 'TOW',
    Perth: 'PER', Ipswich: 'QLD', The: 'BND', Bathurst: 'BAT', Gold: 'GC', Sandown: 'SAN', Adelaide: 'ADL' };

  var $ = function (id) { return document.getElementById(id); };
  var state = { by: {}, races: {}, drivers: {}, finals: {}, n: 1, x: 1, playing: false, speed: 1, last: 0, rowEls: {},
    mode: 'points', hot: null, pins: {}, ymax: 0, drawnX: -1, dirty: true };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SVGNS = 'http://www.w3.org/2000/svg';

  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function val(row, f) {
    var v = row[f];
    if (v === undefined) { for (var k in row) { if (k === f || k.indexOf('(' + f + ')') >= 0) { v = row[k]; break; } } }
    return v && typeof v === 'object' && 'value' in v ? v.value : v;
  }
  function setStatus(m) { $('status').textContent = m || ''; $('status').hidden = !m; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(n) { return Math.round(n).toLocaleString('en-AU'); }
  function shortEvent(e) { var w = (e || '').split(' ')[0]; return SHORT[w] || w.slice(0, 3).toUpperCase(); }

  function build(rows) {
    var by = {}, races = {}, drivers = {};
    rows.forEach(function (r) {
      var rn = num(val(r, 'Race No')), code = val(r, 'Driver Code');
      if (rn == null || !code) { return; }
      races[rn] = races[rn] || { no: rn, round: num(val(r, 'Round')), event: val(r, 'Event') || '', phase: val(r, 'Phase') || '', reset: '' };
      var reset = val(r, 'Finals Reset') || '';
      if (reset) { races[rn].reset = reset; }
      (by[rn] = by[rn] || {})[code] = { pts: num(val(r, 'Points')) || 0, rp: num(val(r, 'Race Points')) || 0,
        rank: num(val(r, 'Standing')) || 99, reset: !!reset, note: val(r, 'Note') || '' };
      if (!drivers[code]) {
        var name = val(r, 'Driver Name') || code, parts = name.split(' ');
        drivers[code] = { code: code, name: name, last: parts.slice(1).join(' ') || name, first: parts[0],
          num: val(r, 'Car Number') || '', team: val(r, 'Team') || '', colour: val(r, 'Team Colour') || '#888888' };
      }
    });
    state.by = by; state.races = races; state.drivers = drivers;
    state.n = Math.max.apply(null, Object.keys(by).map(Number));
    // Finals: drivers re-seeded at each reset race stay "in" until the next reset leaves them out
    var fin = {}, cur = null;
    for (var rn = 1; rn <= state.n; rn++) {
      if (races[rn] && races[rn].reset) {
        cur = {}; Object.keys(by[rn]).forEach(function (c) { if (by[rn][c].reset) { cur[c] = 1; } });
      }
      fin[rn] = cur;
    }
    state.finals = fin;
    $('scrub').max = state.n;
    renderRounds(); makeRows();
    setPlaying(false); seek(1);
    if (!reduceMotion) { setPlaying(true); }
  }

  function makeRows() {
    var box = $('rows'); box.textContent = ''; state.rowEls = {};
    Object.keys(state.drivers).forEach(function (k) {
      var d = state.drivers[k], el = document.createElement('div');
      el.className = 'row'; el.setAttribute('role', 'listitem'); el.setAttribute('data-code', k);
      el.innerHTML = '<span class="pos"><span class="n"></span><span class="mv"></span></span>' +
        '<span class="who"><span class="sw"></span><b></b><em></em></span>' +
        '<span class="track"><span class="bar"></span><span class="val"></span></span><span class="gain"></span>';
      el.querySelector('.sw').style.background = d.colour;
      el.querySelector('b').textContent = d.first.charAt(0) + '. ' + d.last;
      el.querySelector('em').textContent = '#' + d.num;
      el.querySelector('.bar').style.background = d.colour;
      el.title = d.name + ' · #' + d.num + ' ' + d.team;
      box.appendChild(el);
      state.rowEls[k] = { el: el, n: el.querySelector('.n'), mv: el.querySelector('.mv'), bar: el.querySelector('.bar'),
        val: el.querySelector('.val'), gain: el.querySelector('.gain'), who: el.querySelector('em') };
    });
  }

  function renderRounds() {
    var box = $('rounds'); box.textContent = ''; var span = Math.max(1, state.n - 1), seen = {};
    for (var rn = 1; rn <= state.n; rn++) {
      var r = state.races[rn]; if (!r || seen[r.round]) { continue; }
      seen[r.round] = 1;
      var i = document.createElement('i'); i.textContent = shortEvent(r.event); i.title = 'Round ' + r.round + ' · ' + r.event;
      i.style.left = (100 * (rn - 1) / span) + '%'; box.appendChild(i);
    }
  }

  // Hold each race's order briefly, then slide into the next race's.
  function ease(u) { u = Math.max(0, Math.min(1, (u - 0.3) / 0.7)); return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; }

  function at(code, rn) { var s = state.by[rn]; return s && s[code]; }

  function render() {
    var x = state.x, n = Math.floor(x), u = ease(x - n), n2 = Math.min(n + 1, state.n);
    var A = state.by[n] || {}, B = state.by[n2] || A, cur = u < 0.5 ? n : n2, C = state.by[cur] || A, P = state.by[cur - 1] || {};
    var race = state.races[cur] || {};
    $('raceno').textContent = 'Race ' + cur + ' / ' + state.n;
    $('event').textContent = 'Round ' + race.round + ' · ' + race.event;
    var ph = $('phase'); ph.textContent = race.phase || '';
    ph.className = 'phase' + (/Enduro/.test(race.phase) ? ' enduro' : /Finals/.test(race.phase) ? ' finals' : '');
    var showReset = race.reset && (cur === n2 ? u > 0.6 : true) && Math.abs(x - cur) < 0.6;
    $('banner').className = 'banner' + (showReset ? ' on' : '');
    if (race.reset) { $('bannertext').textContent = race.reset.toUpperCase(); }
    $('scrub').value = x;

    // leaderboard
    var box = $('rows'), H = box.clientHeight, rowH = Math.max(16, Math.min(30, H / ROWS));
    box.style.setProperty('--row', rowH + 'px');
    var maxPts = 1;
    Object.keys(A).forEach(function (k) { var a = A[k], b = B[k] || a; maxPts = Math.max(maxPts, a.pts + (b.pts - a.pts) * u); });
    var fin = state.finals[cur];
    Object.keys(state.rowEls).forEach(function (k) {
      var R = state.rowEls[k], a = A[k], b = B[k] || a;
      if (!a) { R.el.style.opacity = '0'; return; }
      var rank = a.rank + (b.rank - a.rank) * u, pts = a.pts + (b.pts - a.pts) * u, c = C[k] || a;
      var visible = rank <= ROWS + 0.5;
      R.el.style.opacity = visible ? '1' : '0';
      R.el.style.pointerEvents = visible ? '' : 'none';
      R.el.style.transform = 'translateY(' + ((Math.min(rank, ROWS + 1) - 1) * rowH) + 'px)';
      R.el.style.zIndex = String(200 - Math.round(rank));
      R.n.textContent = c.rank;
      var p = P[k], mv = p ? p.rank - c.rank : 0;
      R.mv.textContent = mv > 0 ? '▲' + mv : mv < 0 ? '▼' + (-mv) : '';
      R.mv.className = 'mv' + (mv > 0 ? ' up' : mv < 0 ? ' dn' : '');
      R.bar.style.width = Math.max(0.3, 82 * pts / maxPts) + '%';
      R.val.textContent = fmt(pts);
      R.gain.textContent = c.reset ? 'reset' : c.rp ? '+' + c.rp : '';
      R.gain.title = c.note || '';
      R.who.innerHTML = '#' + esc(state.drivers[k].num) + (fin && fin[k] ? ' <span class="fin">FINALS</span>' : '');
      R.el.classList.toggle('out', !!fin && !fin[k] && cur >= 30);
      R.el.classList.toggle('hot', state.hot === k);
      R.el.classList.toggle('pin', !!state.pins[k]);
      R.el.setAttribute('aria-label', 'P' + c.rank + ' ' + state.drivers[k].name + ', ' + fmt(c.pts) + ' points');
    });
    drawChart(n, n2, u, C);
  }

  function drawChart(n, n2, u, C) {
    var svg = $('svg'), W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) { return; }
    var L = 50, Rm = 118, T = 22, Bm = 26, pw = W - L - Rm, ph = H - T - Bm, N = state.n, rankMode = state.mode === 'rank';
    var X = function (r) { return L + pw * (r - 1) / Math.max(1, N - 1); };
    var tipX = n + (n2 - n) * u;
    // y scale
    var top = 0;
    Object.keys(state.by[n] || {}).forEach(function (k) {
      var a = at(k, n), b = at(k, n2) || a; top = Math.max(top, a.pts + (b.pts - a.pts) * u);
    });
    var ymax = Math.max(200, top * 1.06);
    var Y = rankMode ? function (v) { return T + ph * (Math.min(v, RANKMAX + 0.6) - 1) / (RANKMAX - 1); }
                     : function (v) { return T + ph * (1 - v / ymax); };
    var out = [];
    // phase bands and resets
    var phases = [['Sprint Cup', 1, 28.5], ['Enduro Cup', 28.5, 30.5], ['Finals', 30.5, N]];
    phases.forEach(function (p, i) {
      var a = Math.max(L, X(p[1])), b = Math.min(L + pw, X(p[2]));
      if (i % 2 === 1) { out.push('<rect class="band" x="' + a + '" y="' + T + '" width="' + (b - a) + '" height="' + ph + '"/>'); }
      if (b - a > 90) { out.push('<text class="bandt" x="' + (a + 4) + '" y="' + (T - 8) + '">' + p[0] + '</text>'); }
      else { out.push('<text class="bandt" transform="translate(' + ((a + b) / 2 + 3) + ',' + (T + 6) + ') rotate(90)">' + p[0] + '</text>'); }
    });
    // grid
    if (rankMode) {
      [1, 5, 10, 15, 20, 25].forEach(function (v) {
        out.push('<line class="gridl" x1="' + L + '" x2="' + (L + pw) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>' +
          '<text class="axt" x="' + (L - 8) + '" y="' + (Y(v) + 3) + '" text-anchor="end">P' + v + '</text>');
      });
    } else {
      var step = niceStep(ymax / 5);
      for (var v = 0; v <= ymax; v += step) {
        out.push('<line class="gridl" x1="' + L + '" x2="' + (L + pw) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>' +
          '<text class="axt" x="' + (L - 8) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + fmt(v) + '</text>');
      }
    }
    var seenRound = {};
    for (var r = 1; r <= N; r++) {
      var race = state.races[r];
      if (race && !seenRound[race.round]) {
        seenRound[race.round] = 1;
        out.push('<text class="axt" x="' + X(r) + '" y="' + (T + ph + 16) + '">' + shortEvent(race.event) + '</text>');
      }
      if (race && race.reset) { out.push('<line class="reset" x1="' + X(r) + '" x2="' + X(r) + '" y1="' + T + '" y2="' + (T + ph) + '"><title>' + esc(race.reset) + '</title></line>'); }
    }
    out.push('<line class="cursor" x1="' + X(tipX) + '" x2="' + X(tipX) + '" y1="' + T + '" y2="' + (T + ph) + '"/>');
    // lines: background first, then highlighted
    var codes = Object.keys(state.drivers), fg = [], bg = [];
    codes.forEach(function (k) {
      var c = C[k]; if (!c) { return; }
      var emph = state.pins[k] || state.hot === k || (c.rank <= TOPN && !Object.keys(state.pins).length) ||
        (Object.keys(state.pins).length && c.rank <= 3);
      (emph ? fg : bg).push(k);
    });
    function pathFor(k) {
      var d = '', started = false, v;
      for (var r = 1; r <= n; r++) {
        var s = at(k, r); if (!s) { continue; }
        v = rankMode ? s.rank : s.pts;
        if (rankMode && s.rank > RANKMAX && !started) { continue; }
        d += (started ? 'L' : 'M') + X(r).toFixed(1) + ' ' + Y(v).toFixed(1); started = true;
      }
      var a = at(k, n), b = at(k, n2) || a;
      if (a && n2 > n && u > 0) {
        v = rankMode ? a.rank + (b.rank - a.rank) * u : a.pts + (b.pts - a.pts) * u;
        d += (started ? 'L' : 'M') + X(tipX).toFixed(1) + ' ' + Y(v).toFixed(1);
      }
      return { d: d, v: v === undefined ? null : (a ? (rankMode ? a.rank + ((b.rank - a.rank) * u) : a.pts + (b.pts - a.pts) * u) : null) };
    }
    bg.forEach(function (k) { var p = pathFor(k); if (p.d) { out.push('<path class="ln bg" d="' + p.d + '"/>'); } });
    var labels = [];
    fg.forEach(function (k) {
      var p = pathFor(k), col = state.drivers[k].colour, hot = state.hot === k || state.pins[k];
      if (!p.d) { return; }
      out.push('<path class="ln fg' + (hot ? ' hot' : '') + '" stroke="' + col + '" d="' + p.d + '"/>');
      if (p.v != null) {
        out.push('<circle class="dot" r="4" fill="' + col + '" cx="' + X(tipX) + '" cy="' + Y(p.v) + '"/>');
        labels.push({ k: k, y: Y(p.v), col: col });
      }
    });
    // labels beside the tips, pushed apart so they don't overlap
    labels.sort(function (a, b) { return a.y - b.y; });
    for (var i = 1; i < labels.length; i++) { if (labels[i].y - labels[i - 1].y < 13) { labels[i].y = labels[i - 1].y + 13; } }
    var over = labels.length ? labels[labels.length - 1].y - (T + ph + 4) : 0;
    if (over > 0) { labels.forEach(function (l) { l.y -= over; }); for (var j = labels.length - 2; j >= 0; j--) { if (labels[j + 1].y - labels[j].y < 13) { labels[j].y = labels[j + 1].y - 13; } } }
    labels.forEach(function (l) {
      var c = C[l.k], d = state.drivers[l.k];
      out.push('<text class="lab" fill="' + l.col + '" x="' + (X(tipX) + 9) + '" y="' + (l.y + 4) + '">' + esc(d.last) +
        ' <tspan fill="#c9d3e3" font-weight="400">' + (rankMode ? 'P' + c.rank : fmt(c.pts)) + '</tspan></text>');
    });
    // invisible wide strokes for hover / click on every line
    codes.forEach(function (k) { if (C[k]) { var p = pathFor(k); if (p.d) { out.push('<path class="hit" data-code="' + k + '" d="' + p.d + '"/>'); } } });
    svg.innerHTML = out.join('');
    $('charttitle').textContent = rankMode ? 'Championship position after each race (top ' + RANKMAX + ')' : 'Championship points after each race';
  }

  function niceStep(raw) {
    var p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  }

  function seek(x) { state.x = Math.max(1, Math.min(state.n, x)); state.dirty = true; }
  function setPlaying(p) {
    if (p && state.x >= state.n) { state.x = 1; }
    state.playing = p; state.last = 0;
    $('play').textContent = p ? '❚❚' : '▶'; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');
  }
  function frame(ts) {
    if (state.playing && state.last) {
      var nx = state.x + (ts - state.last) / 1000 * state.speed;
      if (nx >= state.n) { nx = state.n; setPlaying(false); }
      seek(nx);
    }
    state.last = state.playing ? ts : 0;
    if (state.dirty && state.n) { state.dirty = false; render(); }
    window.requestAnimationFrame(frame);
  }

  function setHot(k) { if (state.hot !== k) { state.hot = k; state.dirty = true; } }
  function togglePin(k) { if (state.pins[k]) { delete state.pins[k]; } else { state.pins[k] = 1; } state.dirty = true; }
  function showTip(k, ev) {
    var tip = $('tip');
    if (!k) { tip.hidden = true; return; }
    var cur = Math.round(state.x), c = at(k, cur) || {}, d = state.drivers[k], box = $('plot').getBoundingClientRect();
    tip.innerHTML = '<b>' + esc(d.name) + '</b> <em>#' + esc(d.num) + ' ' + esc(d.team) + '</em><br>P' + c.rank + ' · ' + fmt(c.pts || 0) +
      ' pts after race ' + cur;
    tip.hidden = false;
    tip.style.left = Math.min(box.width - 240, ev.clientX - box.left + 12) + 'px'; tip.style.top = (ev.clientY - box.top + 12) + 'px';
  }

  function bind() {
    $('play').addEventListener('click', function () { setPlaying(!state.playing); });
    Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (b) {
      b.addEventListener('click', function () {
        state.speed = Number(b.getAttribute('data-speed'));
        Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (o) { o.classList.toggle('on', o === b); });
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.toggle button'), function (b) {
      b.addEventListener('click', function () {
        state.mode = b.getAttribute('data-mode'); state.dirty = true;
        Array.prototype.forEach.call(document.querySelectorAll('.toggle button'), function (o) { o.classList.toggle('on', o === b); });
      });
    });
    $('scrub').addEventListener('input', function () { setPlaying(false); seek(Number($('scrub').value)); });
    $('rows').addEventListener('mouseover', function (e) { var r = e.target.closest('.row'); setHot(r ? r.getAttribute('data-code') : null); });
    $('rows').addEventListener('mouseleave', function () { setHot(null); });
    $('rows').addEventListener('click', function (e) { var r = e.target.closest('.row'); if (r) { togglePin(r.getAttribute('data-code')); } });
    $('svg').addEventListener('mousemove', function (e) {
      var t = e.target.closest && e.target.closest('.hit'), k = t ? t.getAttribute('data-code') : null; setHot(k); showTip(k, e);
    });
    $('svg').addEventListener('mouseleave', function () { setHot(null); showTip(null); });
    $('svg').addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('.hit'); if (t) { togglePin(t.getAttribute('data-code')); } });
    document.addEventListener('keydown', function (e) {
      if (e.target && e.target.tagName === 'INPUT') { return; }
      if (e.key === ' ') { e.preventDefault(); setPlaying(!state.playing); }
      if (e.key === 'ArrowRight') { setPlaying(false); seek(Math.floor(state.x) + 1); }
      if (e.key === 'ArrowLeft') { setPlaying(false); seek(Math.ceil(state.x) - 1); }
      if (e.key === 'Escape') { state.pins = {}; state.dirty = true; }
    });
    window.addEventListener('resize', function () { state.dirty = true; });
    window.requestAnimationFrame(frame);
  }

  function getDataSources() {
    var wb = tableau.extensions.workbook;
    if (wb && typeof wb.getAllDataSourcesAsync === 'function') { return wb.getAllDataSourcesAsync(); }
    var wc = tableau.extensions.worksheetContent;
    if (wc && wc.worksheet && typeof wc.worksheet.getDataSourcesAsync === 'function') { return wc.worksheet.getDataSourcesAsync(); }
    return Promise.resolve([]);
  }

  function boot() {
    bind();
    if (window.__CH_TEST_ROWS) { setStatus(''); build(window.__CH_TEST_ROWS); return; }   // offline preview hook
    if (!window.tableau || !tableau.extensions) { setStatus('Extensions API not loaded'); return; }
    tableau.extensions.initializeAsync().then(getDataSources).then(function (list) {
      var ds = null;
      (list || []).forEach(function (d) { if (d && d.id === BOUND_DATASOURCE_ID) { ds = d; } });
      if (!ds) { throw new Error('Data source "' + BOUND_DATASOURCE_ID + '" is not in this workbook.'); }
      setStatus('Loading standings…');
      return ds.queryAsync({ fields: FIELDS.map(function (f) { return { fieldCaption: f }; }) });
    }).then(function (res) {
      var rows = res && Array.isArray(res.data) ? res.data : [];
      if (!rows.length) { throw new Error('No standings found.'); }
      setStatus(''); build(rows);
    }).catch(function (err) {
      setStatus('Could not load: ' + ((err && (err.message || err.errorCode)) || String(err)));
    });
  }
  boot();
})();
