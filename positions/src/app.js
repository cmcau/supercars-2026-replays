(function () {
  'use strict';

  // Racing bar chart of the running order: one bar per car, ordered by position at every timing line (three per lap:
  // the end of sector 1, sector 2 and the lap), interpolated between lines so cars slide past each other. Data: the "Supercars 2026 Lap Positions" source.
  var BOUND_DATASOURCE_ID = "federated.0v8sc2026pos00000000000001";
  var FIELDS = ['Race', 'Lap', 'Driver Number', 'Car Label', 'Team', 'Team Colour', 'Position', 'Gap Label', 'Bar', 'Laps Down', 'Pitted This Lap', 'Step', 'Sector', 'Flag'];
  var BAR_MAX = 130;
  var BANNER = { SC: 'SAFETY CAR', VSC: 'VIRTUAL SAFETY CAR', RED: 'RED FLAG' };

  var $ = function (id) { return document.getElementById(id); };
  var state = { steps: {}, stepInfo: {}, cars: {}, nSteps: 1, nLaps: 1, x: 1, playing: false, speed: 1, last: 0, rowEls: {} };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function val(row, f) {
    var v = row[f];
    if (v === undefined) {                                   // VDS may key columns by caption with an aggregation prefix
      for (var k in row) { if (k === f || k.indexOf('(' + f + ')') >= 0) { v = row[k]; break; } }
    }
    return v && typeof v === 'object' && 'value' in v ? v.value : v;
  }
  function setStatus(m) { $('status').textContent = m || ''; $('status').hidden = !m; }

  function build(rows) {
    var steps = {}, info = {}, cars = {}, race = '';
    rows.forEach(function (r) {
      var st = num(val(r, 'Step')), lap = num(val(r, 'Lap')), k = num(val(r, 'Driver Number'));
      if (st == null || k == null) { return; }
      race = race || val(r, 'Race');
      info[st] = { lap: lap, sector: num(val(r, 'Sector')), flag: val(r, 'Flag') || '' };
      (steps[st] = steps[st] || {})[k] = {
        pos: num(val(r, 'Position')), bar: num(val(r, 'Bar')) || 0, gap: val(r, 'Gap Label') || '',
        down: num(val(r, 'Laps Down')) || 0, pit: num(val(r, 'Pitted This Lap')) === 1 };
      cars[k] = cars[k] || { num: k, label: val(r, 'Car Label') || ('#' + k), team: val(r, 'Team') || '', colour: val(r, 'Team Colour') || '#888888' };
    });
    setPlaying(false);
    state.steps = steps; state.stepInfo = info; state.cars = cars;
    state.nSteps = Math.max.apply(null, Object.keys(steps).map(Number));
    state.nLaps = info[state.nSteps].lap;
    $('title').textContent = race + ' · Running order';
    $('scrub').max = state.nSteps;
    makeRows();
    renderBands();
    seek(1);
    if (!reduceMotion) { setPlaying(true); }
  }

  function makeRows() {
    var box = $('rows'); box.textContent = ''; state.rowEls = {};
    Object.keys(state.cars).forEach(function (k) {
      var c = state.cars[k], el = document.createElement('div');
      el.className = 'row'; el.setAttribute('role', 'listitem');
      el.innerHTML = '<span class="pos"></span><span class="who"><span class="sw"></span><b></b><em></em></span>' +
        '<span class="track"><span class="bar"></span></span><span class="gap"></span>';
      var name = c.label.split(' ');
      el.querySelector('.sw').style.background = c.colour;
      el.querySelector('b').textContent = name[0];
      el.querySelector('em').textContent = name.slice(1).join(' ') + ' · ' + c.team;
      el.querySelector('.bar').style.background = c.colour;
      box.appendChild(el);
      state.rowEls[k] = { el: el, pos: el.querySelector('.pos'), bar: el.querySelector('.bar'), gap: el.querySelector('.gap') };
    });
  }

  // Hold each timing line's order briefly, then slide into the next line's order.
  function ease(u) {
    u = Math.max(0, Math.min(1, (u - 0.25) / 0.75));
    return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  }

  function render() {
    var x = state.x, n = Math.floor(x), u = ease(x - n);
    var A = state.steps[n] || {}, B = state.steps[Math.min(n + 1, state.nSteps)] || A;
    var box = $('rows'), H = box.clientHeight, count = Object.keys(A).length || 1;
    var rowH = Math.max(14, Math.min(30, H / Math.max(count, Object.keys(state.cars).length)));
    box.style.setProperty('--row', rowH + 'px');
    Object.keys(state.rowEls).forEach(function (k) {
      var R = state.rowEls[k], a = A[k], b = B[k] || a;
      if (!a) { R.el.style.opacity = '0'; R.el.style.pointerEvents = 'none'; return; }
      var gone = !B[k] && n < state.nSteps;                        // retires before the next lap: fade out
      var pos = a.pos + (b.pos - a.pos) * u, bar = a.bar + (b.bar - a.bar) * u;
      var cur = u < 0.5 ? a : b;
      R.el.style.opacity = gone ? String(1 - u) : '1';
      R.el.style.transform = 'translateY(' + ((pos - 1) * rowH) + 'px)';
      R.el.style.height = rowH + 'px';
      R.el.style.zIndex = String(100 - Math.round(pos));
      R.bar.style.width = (100 * bar / BAR_MAX) + '%';
      R.pos.textContent = cur.pos;
      R.gap.innerHTML = '';
      R.gap.appendChild(document.createTextNode(cur.gap));
      if (cur.pit) { var t = document.createElement('span'); t.className = 'tag'; t.textContent = 'PIT'; R.gap.appendChild(t); }
      R.el.classList.toggle('lapped', cur.down > 0);
      R.el.classList.toggle('leader', cur.pos === 1);
      R.el.setAttribute('aria-label', 'P' + cur.pos + ' ' + state.cars[k].label + ', ' + cur.gap);
    });
    var si = state.stepInfo[u < 0.5 ? n : Math.min(state.nSteps, n + 1)] || { lap: 1, sector: 1 };
    $('lap').textContent = si.lap + ' / ' + state.nLaps;
    $('line').textContent = si.sector === 3 ? 'Finish line' : 'Sector ' + si.sector;
    var f = si.flag, fb = $('flag');
    fb.className = 'flag' + (f ? ' on ' + f.toLowerCase() : '');
    if (f) { $('flagtext').textContent = BANNER[f] || f; $('flaglap').textContent = 'LAP ' + si.lap; }
    $('scrub').value = x;
  }

  // Timeline bands for every flag period, so the safety car is visible on the scrubber before you get there.
  function renderBands() {
    var box = $('bands'); box.textContent = '';
    var span = Math.max(1, state.nSteps - 1), run = null;
    for (var st = 1; st <= state.nSteps + 1; st++) {
      var f = (state.stepInfo[st] || {}).flag || '';
      if (run && f !== run.f) {
        var b = document.createElement('i'); b.className = run.f.toLowerCase();
        b.style.left = (100 * (run.a - 1.5) / span) + '%'; b.style.width = (100 * (st - run.a) / span) + '%';
        b.title = (BANNER[run.f] || run.f) + ', lap ' + state.stepInfo[run.a].lap + (st - 1 > run.a ? '–' + state.stepInfo[st - 1].lap : '');
        box.appendChild(b); run = null;
      }
      if (f && !run) { run = { f: f, a: st }; }
    }
  }

  function seek(x) { state.x = Math.max(1, Math.min(state.nSteps, x)); render(); }
  function setPlaying(p) {
    if (p && state.x >= state.nSteps) { state.x = 1; }
    state.playing = p; state.last = 0;
    $('play').textContent = p ? '❚❚' : '▶'; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');
  }
  function frame(ts) {
    if (state.playing && state.last) {
      var nx = state.x + (ts - state.last) / 1000 * state.speed * 3;     // speed is in laps/s; three timing lines a lap
      if (nx >= state.nSteps) { nx = state.nSteps; setPlaying(false); }
      seek(nx);
    }
    state.last = state.playing ? ts : 0;
    window.requestAnimationFrame(frame);
  }

  function bind() {
    $('play').addEventListener('click', function () { setPlaying(!state.playing); });
    Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (b) {
      b.addEventListener('click', function () {
        state.speed = Number(b.getAttribute('data-speed'));
        Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (o) { o.classList.toggle('on', o === b); });
      });
    });
    $('scrub').addEventListener('input', function () { setPlaying(false); seek(Number($('scrub').value)); });
    document.addEventListener('keydown', function (e) {
      if (e.target && e.target.tagName === 'INPUT') { return; }
      if (e.key === ' ') { e.preventDefault(); setPlaying(!state.playing); }
      if (e.key === 'ArrowRight') { setPlaying(false); seek(Math.floor(state.x) + 1); }
      if (e.key === 'ArrowLeft') { setPlaying(false); seek(Math.ceil(state.x) - 1); }
    });
    window.addEventListener('resize', render);
    window.requestAnimationFrame(frame);
  }

  function getDataSources() {
    var wb = tableau.extensions.workbook;
    if (wb && typeof wb.getAllDataSourcesAsync === 'function') { return wb.getAllDataSourcesAsync(); }
    var wc = tableau.extensions.worksheetContent;
    if (wc && wc.worksheet && typeof wc.worksheet.getDataSourcesAsync === 'function') { return wc.worksheet.getDataSourcesAsync(); }
    return Promise.resolve([]);
  }

  // One race at a time: the picker lists every race in the data source, in race-number order.
  var ds = null, loadSeq = 0;
  function raceNo(name) { var m = /Race (\d+)/.exec(name || ''); return m ? Number(m[1]) : 999; }
  function fillPicker(names) {
    var sel = $('race'); sel.textContent = '';
    names.sort(function (a, b) { return raceNo(a) - raceNo(b); }).forEach(function (n) {
      var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o);
    });
    var saved = null;
    try { saved = window.localStorage.getItem('v8pos.race'); } catch (e) { /* storage unavailable */ }
    sel.value = saved && names.indexOf(saved) >= 0 ? saved : names[names.length - 1];
    return sel.value;
  }
  function loadRace(name) {
    var seq = ++loadSeq;
    try { window.localStorage.setItem('v8pos.race', name); } catch (e) { /* storage unavailable */ }
    if (window.__POS_TEST_ROWS) { build(window.__POS_TEST_ROWS.filter(function (r) { return r.Race === name; })); return; }
    setPlaying(false); setStatus('Loading ' + name + '…');
    ds.queryAsync({ fields: FIELDS.map(function (f) { return { fieldCaption: f }; }),
      filters: [{ field: { fieldCaption: 'Race' }, filterType: 'SET', values: [name], exclude: false }] }).then(function (res) {
      if (seq !== loadSeq) { return; }
      var rows = res && Array.isArray(res.data) ? res.data : [];
      if (!rows.length) { throw new Error('No lap positions found for ' + name + '.'); }
      setStatus(''); build(rows);
    }).catch(function (err) {
      if (seq === loadSeq) { setStatus('Could not load: ' + ((err && (err.message || err.errorCode)) || String(err))); }
    });
  }

  function boot() {
    bind();
    $('race').addEventListener('change', function () { loadRace($('race').value); });
    if (window.__POS_TEST_ROWS) {                                                  // offline preview hook
      var seen = {}; window.__POS_TEST_ROWS.forEach(function (r) { seen[r.Race] = 1; });
      setStatus(''); loadRace(fillPicker(Object.keys(seen))); return;
    }
    if (!window.tableau || !tableau.extensions) { setStatus('Extensions API not loaded'); return; }
    tableau.extensions.initializeAsync().then(getDataSources).then(function (list) {
      (list || []).forEach(function (d) { if (d && d.id === BOUND_DATASOURCE_ID) { ds = d; } });
      if (!ds) { throw new Error('Data source "' + BOUND_DATASOURCE_ID + '" is not in this workbook.'); }
      setStatus('Loading race list…');
      return ds.queryAsync({ fields: [{ fieldCaption: 'Race' }] });
    }).then(function (res) {
      var names = {};
      (res && res.data || []).forEach(function (r) { var v = val(r, 'Race'); if (v) { names[v] = 1; } });
      var list = Object.keys(names);
      if (!list.length) { throw new Error('No races found.'); }
      loadRace(fillPicker(list));
    }).catch(function (err) {
      setStatus('Could not load: ' + ((err && (err.message || err.errorCode)) || String(err)));
    });
  }
  boot();
})();
