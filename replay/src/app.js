(function () {
  'use strict';

  // Desktop scaffolding replaces this with the Extensions API DataSource.id.
  var BOUND_DATASOURCE_ID = "federated.0v8sc2026laps0000000000001";

  var RACES = window.F1_RACES || {};      // per race: track outline, reference speed profile, flags (vendor/tracks.js)
  var RACE_NAMES = Object.keys(RACES).sort(function (a, b) {        // championship race order (several races share a date)
    return (RACES[a].raceNo || 0) - (RACES[b].raceNo || 0) || (RACES[a].date < RACES[b].date ? -1 : 1);
  });
  var REF = RACES[RACE_NAMES[RACE_NAMES.length - 1]];
  var BANNER = { VSC: 'VIRTUAL SAFETY CAR', SC: 'SAFETY CAR', RED: 'RED FLAG · RACE SUSPENDED' };
  var SPEEDS = [1, 5, 10, 30, 60];
  var GRID_SPACING_M = 8;                  // grid slots ~8 m apart (staggered 16 m rows)
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('track'), ctx = canvas.getContext('2d');

  var state = {
    cars: [], byNum: {}, t: -5, end: 5100, playing: false, speed: 10, selected: null, hover: null,
    labels: true, winner: null, periods: [], totalLaps: 58, view: null, dots: [], race: null, loadSeq: 0
  };

  // ---------------------------------------------------------------- reference profile
  // REF.frac[i] = fraction of lap distance covered after i * REF.step seconds of the reference lap.
  var refSecStart = [0, REF.sectors[0], REF.sectors[0] + REF.sectors[1]];
  function useRace(name) {
    REF = RACES[name];
    refSecStart = [0, REF.sectors[0], REF.sectors[0] + REF.sectors[1]];
  }

  function refFracAt(refT) {
    var x = Math.max(0, Math.min(REF.lap, refT)) / REF.step, i = Math.floor(x);
    if (i >= REF.frac.length - 1) { return 1; }
    return REF.frac[i] + (REF.frac[i + 1] - REF.frac[i]) * (x - i);
  }

  function refTimeAtFrac(f) {             // inverse of refFracAt (frac is monotonic)
    var a = REF.frac, lo = 0, hi = a.length - 1;
    if (f <= 0) { return 0; }
    if (f >= 1) { return REF.lap; }
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (a[m] <= f) { lo = m; } else { hi = m; } }
    return (lo + (f - a[lo]) / ((a[hi] - a[lo]) || 1)) * REF.step;
  }

  // A long stop (garage time) sits inside the pit-in lap's last sector or the pit-out lap's first sector. Stretching
  // that sector evenly would crawl the car round the track, so instead it drives the sector at a normal pace and waits
  // at the pit box: before the line on a pit-in lap, just after it on a pit-out lap.
  var PIT_BOX_IN = 0.985, PIT_BOX_OUT = 0.005;
  function sectorHold(lap, k) {           // {drive: s of driving, hold: s parked, at: 'end' | 'start'} or null
    var s = lap.s[k], normal = REF.sectors[k] * 1.3 + 25;
    if (s <= normal + 90) { return null; }         // ordinary stops keep the even stretch; only garage time is held
    if (k === 2 && lap.pitIn) { return { drive: normal, hold: s - normal, at: 'end' }; }
    if (k === 0 && lap.pitOut && !lap.pitIn) { return { drive: normal, hold: s - normal, at: 'start' }; }
    return null;
  }
  // reference-lap time (within sector k) of the pit box
  function boxRefT(k, at) { return Math.max(refSecStart[k], Math.min(refSecStart[k] + REF.sectors[k], refTimeAtFrac(at === 'end' ? PIT_BOX_IN : PIT_BOX_OUT))); }

  // Car time into a lap -> fraction of the lap, stretching each reference sector to the car's real sector time.
  function lapFrac(lap, tau) {
    var s = lap.s, acc = 0;
    for (var k = 0; k < 3; k++) {
      if (tau <= acc + s[k] || k === 2) {
        var x = Math.max(0, Math.min(s[k], tau - acc)), h = sectorHold(lap, k), rt;
        if (!h) {
          rt = refSecStart[k] + (x / s[k]) * REF.sectors[k];
        } else {
          var box = boxRefT(k, h.at), r0 = refSecStart[k], r1 = r0 + REF.sectors[k];
          if (h.at === 'end') {            // drive to the box, wait, then the last metres to the line
            var d1 = h.drive * (box - r0) / REF.sectors[k];
            rt = x <= d1 ? r0 + (x / d1) * (box - r0)
               : x <= d1 + h.hold ? box
               : box + ((x - d1 - h.hold) / (h.drive - d1)) * (r1 - box);
          } else {                         // from the line to the box, wait, then drive the rest of the sector
            var d0 = h.drive * (box - r0) / REF.sectors[k];
            rt = x <= d0 ? r0 + (x / (d0 || 1)) * (box - r0)
               : x <= d0 + h.hold ? box
               : box + ((x - d0 - h.hold) / (h.drive - d0)) * (r1 - box);
          }
        }
        return refFracAt(rt);
      }
      acc += s[k];
    }
    return 1;
  }

  function lapTimeAtFrac(lap, f) {        // inverse of lapFrac (at the pit box: the moment the car arrives there)
    var rt = refTimeAtFrac(f), acc = 0;
    for (var k = 0; k < 3; k++) {
      if (rt <= refSecStart[k] + REF.sectors[k] || k === 2) {
        var h = sectorHold(lap, k), r0 = refSecStart[k], u = (rt - r0) / REF.sectors[k];
        if (!h) { return acc + u * lap.s[k]; }
        var box = boxRefT(k, h.at), dBox = h.drive * (box - r0) / REF.sectors[k];
        if (rt <= box) { return acc + dBox * (rt - r0) / ((box - r0) || 1); }
        return acc + dBox + h.hold + (h.drive - dBox) * (rt - box) / ((r0 + REF.sectors[k] - box) || 1);
      }
      acc += lap.s[k];
    }
    return lap.dur;
  }

  // ---------------------------------------------------------------- race model
  function findLap(car, t) {
    var L = car.laps, lo = 0, hi = L.length - 1;
    if (!L.length || t < L[0].start) { return -1; }
    while (lo < hi) { var m = (lo + hi + 1) >> 1; if (L[m].start <= t) { lo = m; } else { hi = m - 1; } }
    return lo;
  }

  // Race distance in laps (1.25 = a quarter of the way round lap 2). Lap 1 starts from the car's grid slot.
  function distAt(car, t) {
    if (t <= 0 || !car.laps.length) { return -car.gridOff; }
    if (t >= car.finishT) { return car.laps.length; }
    var i = findLap(car, t), lap = car.laps[i], f = lapFrac(lap, t - lap.start);
    if (lap.n === 1) { f = -car.gridOff + f * (1 + car.gridOff); }
    return lap.n - 1 + f;
  }

  function timeAtDist(car, d) {           // when did this car reach race distance d?
    var n = Math.floor(d) + 1, lap = car.laps[n - 1];
    if (!lap) { return null; }
    var f = d - (n - 1);
    if (n === 1) { f = (f + car.gridOff) / (1 + car.gridOff); }
    return lap.start + lapTimeAtFrac(lap, f);
  }

  function carState(car, t) {
    var d = distAt(car, t), done = t >= car.finishT && car.laps.length > 0;
    var i = findLap(car, Math.min(t, car.finishT - 1e-3)), lap = car.laps[Math.max(0, i)];
    var f = d - Math.floor(d), inPit = false;
    if (!done && lap && t > 0 && d >= 0) {          // d < 0 is the grid slot behind the line, not the end of a lap
      inPit = (lap.pitIn && f > 0.93) || (lap.pitOut && f < 0.06);
    }
    var retired = done && car.status === 'Retired';
    return { car: car, d: d, done: done, out: retired, fin: done && !retired,
             lapNo: lap ? lap.n : 0, inPit: inPit };
  }

  // ---------------------------------------------------------------- data
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  function pick(row, cap) {
    if (cap in row) { return row[cap]; }
    var keys = Object.keys(row);
    for (var i = 0; i < keys.length; i++) { if (keys[i].indexOf('(' + cap + ')') !== -1) { return row[keys[i]]; } }
    return null;
  }

  var DIMS = ['Driver Number', 'Driver', 'Driver Name', 'Team', 'Team Colour', 'Lap', 'Status'];
  var RACE_FIELD = 'Race';
  var MEAS = ['Lap Start (s)', 'Sector 1 (s)', 'Sector 2 (s)', 'Sector 3 (s)', 'Lap Time (s)',
              'Pit In', 'Pit Out', 'Stop Time (s)', 'Grid', 'Final Position'];

  // Each row is already one driver on one lap, so every field is fetched as-is (no aggregation). That also
  // copes with columns Tableau types as text because some values are blank (e.g. Grid for pit-lane starters).
  function lapQuery(race) {
    return { fields: DIMS.concat(MEAS).map(function (c) { return { fieldCaption: c }; }),
      filters: [{ field: { fieldCaption: RACE_FIELD }, filterType: 'SET', values: [race], exclude: false }] };
  }

  function buildModel(rows) {
    var cars = {}, lengthM = REF.lengthM || 5000;
    rows.forEach(function (r) {
      var dn = num(pick(r, 'Driver Number'));
      var c = cars[dn] || (cars[dn] = {
        num: dn, code: pick(r, 'Driver'), name: pick(r, 'Driver Name'), team: pick(r, 'Team'),
        colour: pick(r, 'Team Colour') || '#888888', grid: num(pick(r, 'Grid')) || 22,
        finalPos: num(pick(r, 'Final Position')) || null, status: pick(r, 'Status'), laps: []
      });
      c.laps.push({ n: num(pick(r, 'Lap')), start: num(pick(r, 'Lap Start (s)')),
        s: [num(pick(r, 'Sector 1 (s)')), num(pick(r, 'Sector 2 (s)')), num(pick(r, 'Sector 3 (s)'))],
        dur: num(pick(r, 'Lap Time (s)')), pitIn: num(pick(r, 'Pit In')) > 0, pitOut: num(pick(r, 'Pit Out')) > 0,
        stop: num(pick(r, 'Stop Time (s)')) });
    });
    var list = Object.keys(cars).map(function (k) { return cars[k]; });
    list.forEach(function (c) {
      c.laps.sort(function (a, b) { return a.n - b.n; });
      var last = c.laps[c.laps.length - 1];
      c.finishT = last ? last.start + last.dur : 0;
      c.finished = c.status === 'Finished';
      c.gridOff = ((c.grid - 1) * GRID_SPACING_M + 6) / lengthM;
      c.lastLapTime = function (t) {
        var i = findLap(c, t); return i > 0 ? c.laps[i - 1].dur : null;
      };
    });
    state.cars = list;
    state.byNum = cars;
    state.winner = list.filter(function (c) { return c.finalPos === 1; })[0] || list[0];
    state.totalLaps = state.winner.laps.length;
    state.end = Math.max.apply(null, list.map(function (c) { return c.finishT; })) + 20;
    $('time').max = String(Math.ceil(state.end));
  }

  // ---------------------------------------------------------------- standings
  function standings(t) {
    var st = state.cars.map(function (c) { return carState(c, t); });
    st.sort(function (a, b) {
      // Finishers keep their finishing order; everyone else by distance; retirements at the bottom.
      var ra = a.out ? 2 : 0, rb = b.out ? 2 : 0;
      if (ra !== rb) { return ra - rb; }
      if (a.out && b.out) { return b.d - a.d; }
      if (a.fin && b.fin) { return (a.car.finalPos || 99) - (b.car.finalPos || 99); }
      if (b.d !== a.d) { return b.d - a.d; }
      return a.car.grid - b.car.grid;
    });
    var lead = st[0];
    st.forEach(function (s, i) {
      s.pos = i + 1;
      if (t <= 0) { s.gap = i === 0 ? 'Grid' : 'P' + s.car.grid; return; }
      if (s.out) { s.gap = 'OUT'; return; }
      if (i === 0) { s.gap = 'Leader'; return; }
      var lapsDown = Math.floor(lead.d) - Math.floor(s.d) - (lead.d - Math.floor(lead.d) < s.d - Math.floor(s.d) ? 1 : 0);
      if (s.fin && lead.fin) {
        lapsDown = lead.car.laps.length - s.car.laps.length;
        s.gap = lapsDown > 0 ? '+' + lapsDown + (lapsDown > 1 ? ' laps' : ' lap')
                             : '+' + (s.car.finishT - lead.car.finishT).toFixed(3);
        return;
      }
      if (lapsDown >= 1) { s.gap = '+' + lapsDown + (lapsDown > 1 ? ' laps' : ' lap'); return; }
      var tl = timeAtDist(lead.car, Math.max(0, s.d));
      s.gap = tl == null ? '' : '+' + Math.max(0, t - tl).toFixed(1);
    });
    return st;
  }

  // ---------------------------------------------------------------- race feed
  // Built once from the timing data. Passes are read from the order cars cross each timing line
  // (finish line, sector 1 and sector 2 lines), which is exact, rather than from interpolated positions.
  function crossings(car) {               // index p = (lap-1)*3 + k  ->  time car crossed timing line k of that lap
    var out = [];
    car.laps.forEach(function (l) {
      out.push(l.start + l.s[0], l.start + l.s[0] + l.s[1], l.start + l.dur);
    });
    return out;
  }

  function pitAffected(car, p) {          // is the stretch leading up to timing point p in or out of the pit lane?
    var lap = car.laps[Math.floor(p / 3)], k = p % 3;
    return !!lap && ((lap.pitOut && k === 0) || (lap.pitIn && k === 2));
  }

  function posAt(car, t) {
    var st = standings(t);
    for (var i = 0; i < st.length; i++) { if (st[i].car === car) { return st[i].pos; } }
    return null;
  }

  function raceLapAt(t) {
    if (t <= 0) { return 1; }
    var d = Math.max.apply(null, state.cars.map(function (c) { return distAt(c, t); }));
    return Math.min(state.totalLaps, Math.floor(Math.max(0, d)) + 1);
  }

  function sentence(msg) {
    var s = String(msg).toLowerCase().replace(/^fia stewards:\s*/, '');
    s = s.replace(/\(([a-z]{3})\)/g, function (m, c) { return '(' + c.toUpperCase() + ')'; }).replace(/\bvsc\b/g, 'VSC');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]; }); }

  function buildFeed() {
    var ev = [], cars = state.cars, X = cars.map(crossings);
    var maxP = Math.max.apply(null, X.map(function (a) { return a.length; }));
    function add(t, kind, html) { ev.push({ t: t, kind: kind, html: html }); }
    function chip(c) {
      var col = /^#[0-9a-f]{3,8}$/i.test(c.colour) ? c.colour : '#888888';
      return '<i class="sw" style="background:' + col + '"></i><b>' + esc(c.code) + '</b>';
    }

    add(0, 'flag', 'Lights out! The ' + esc(raceName()) + ' is under way');

    // the start: who leads at the first timing line, and anyone gaining or losing 3+ places
    var s1 = cars.map(function (c, i) { return { c: c, t: X[i][0] }; })
      .filter(function (o) { return o.t != null; })
      .sort(function (a, b) { return a.t - b.t; });
    var gridOrder = cars.slice().sort(function (a, b) { return a.grid - b.grid; });
    s1.forEach(function (o, i) {
      var from = gridOrder.indexOf(o.c) + 1, to = i + 1;
      if (i === 0) {
        add(o.t, 'lead', chip(o.c) + (from === 1 ? ' converts pole and leads lap 1' : ' leads after a flying start from P' + from));
      } else if (from - to >= 3) {
        add(o.t + 0.01 * i, 'pass', chip(o.c) + ' gains ' + (from - to) + ' places at the start, P' + from + ' → P' + to);
      } else if (to - from >= 3) {
        add(o.t + 0.01 * i, 'loss', chip(o.c) + ' loses ' + (to - from) + ' places at the start, P' + from + ' → P' + to);
      }
    });

    // passes between consecutive timing lines; one driver passing several cars on the same stretch is one event
    for (var p = 0; p < maxP - 1; p++) {
      var moves = {};
      for (var i = 0; i < cars.length; i++) {
        for (var j = i + 1; j < cars.length; j++) {
          var a = X[i], b = X[j];
          if (a.length <= p + 1 || b.length <= p + 1) { continue; }
          var before = a[p] < b[p], after = a[p + 1] < b[p + 1];
          if (before === after) { continue; }
          if (pitAffected(cars[i], p + 1) || pitAffected(cars[j], p + 1)) { continue; }
          var win = after ? i : j, lose = after ? j : i;
          (moves[win] || (moves[win] = [])).push(lose);
        }
      }
      Object.keys(moves).forEach(function (w) {
        var t = X[w][p + 1], pos = posAt(cars[w], t + 0.01);
        if (!pos) { return; }
        var losers = moves[w].sort(function (a, b) { return X[a][p + 1] - X[b][p + 1]; }).map(function (k) { return chip(cars[k]); });
        var names = losers.length > 1 ? losers.slice(0, -1).join(', ') + ' and ' + losers[losers.length - 1] : losers[0];
        if (pos === 1) { add(t, 'lead', chip(cars[w]) + ' takes the lead from ' + names); }
        else { add(t, 'pass', chip(cars[w]) + ' passes ' + names + ' for P' + pos); }
      });
    }

    // pit stops and retirements
    cars.forEach(function (c) {
      c.laps.forEach(function (l) {
        if (!l.pitIn) { return; }
        var from = posAt(c, l.start + l.s[0] + l.s[1]);
        add(l.start + l.dur - 6, 'pit', chip(c) + ' pits from P' + from + (l.stop ? ' · ' + l.stop.toFixed(1) + ' s stop' : ''));
      });
      if (c.status === 'Retired' && c.laps.length) { add(c.finishT, 'out', chip(c) + ' retires from the race'); }
      else if (!c.finished && c.laps.length && c.finishT > state.winner.finishT) {
        add(c.finishT, 'info', chip(c) + ' takes the flag ' + (state.totalLaps - c.laps.length) + ' laps down, not classified');
      }
    });

    // race control: flag periods and stewards' penalties
    (REF.periods || []).forEach(function (p) {
      if (p[0] === 'VSC') { add(p[1], 'vsc', 'Virtual Safety Car deployed'); add(p[2], 'vsc', 'VSC ending, racing resumes'); }
      else if (p[0] === 'SC') { add(p[1], 'sc', 'Safety Car deployed'); add(p[2], 'sc', 'Safety Car in, racing resumes'); }
      else if (p[0] === 'RED') {
        add(p[1], 'red', 'Red flag! Race suspended' + (p[3] ? ' for ' + p[3] + ' min (shortened in the replay)' : ''));
        add(p[2], 'red', 'The race restarts');
      }
    });
    (REF.penalties || []).forEach(function (e) { add(e[0], 'info', esc(sentence(e[1]))); });

    // the finish
    var fin = cars.filter(function (c) { return c.finished; }).sort(function (a, b) { return a.finalPos - b.finalPos; });
    if (fin.length) {
      add(fin[0].finishT, 'flag', 'Chequered flag! ' + chip(fin[0]) + ' wins the ' + esc(raceName()));
      if (fin.length >= 3) { add(fin[2].finishT + 0.01, 'flag', 'Podium: ' + fin.slice(0, 3).map(chip).join(', ')); }
    }

    ev.sort(function (a, b) { return a.t - b.t; });
    ev.forEach(function (e, i) { e.id = i; e.lap = raceLapAt(e.t); });
    state.feed = ev;
  }

  // ---------------------------------------------------------------- drawing
  function resize() {
    var r = canvas.parentNode.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    state.w = Math.max(300, r.width); state.h = Math.max(240, r.height);
    canvas.width = state.w * dpr; canvas.height = state.h * dpr;
    canvas.style.width = state.w + 'px'; canvas.style.height = state.h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layoutStage();
    paint();
  }

  // Place the track and the race feed so they don't overlap. Tries the feed in each corner and the track
  // nudged off-centre, shrinking the track only when no arrangement fits; keeps the current corner when it
  // still works so the feed doesn't jump (e.g. when a flag banner changes the stage height).
  var FEED_H = 214, GAP = 14;
  function layoutStage() {
    var T = REF.track, w = state.w, h = state.h, pad = 44;
    var xs = T.map(function (p) { return p[0]; }), ys = T.map(function (p) { return p[1]; });
    var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs);
    var miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
    var dx = maxx - minx || 1, dy = maxy - miny || 1;
    var base = Math.min((w - 2 * pad) / dx, (h - 2 * pad) / dy);
    var fw = Math.min(340, w - 2 * GAP), fh = Math.min(FEED_H, h - 2 * GAP);

    function view(sc, ax, ay) {
      var s = base * sc;
      return { s: s, ox: pad + (w - 2 * pad - dx * s) * ax - minx * s, oy: pad + (h - 2 * pad - dy * s) * ay + maxy * s };
    }
    function rect(corner) {
      var l = corner.charAt(1) === 'l' ? GAP : w - GAP - fw, t = corner.charAt(0) === 't' ? GAP : h - GAP - fh;
      return { l: l, t: t, r: l + fw, b: t + fh };
    }
    function clear(v, r) {
      // track half-width + glow on every side, plus room for the driver label drawn to the right of a dot
      var L = r.l - 16 - 48, R = r.r + 16, Tp = r.t - 16, B = r.b + 16;
      for (var i = 0; i < T.length; i++) {
        var x = v.ox + T[i][0] * v.s, y = v.oy - T[i][1] * v.s;
        if (x > L && x < R && y > Tp && y < B) { return false; }
      }
      return true;
    }

    var corners = ['bl', 'br', 'tl', 'tr'];
    if (state.feedCorner) { corners.splice(corners.indexOf(state.feedCorner), 1); corners.unshift(state.feedCorner); }
    var aligns = [[0.5, 0.5], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]];
    var best = null;
    for (var sc = 1; sc >= 0.55 && !best; sc -= 0.05) {
      for (var c = 0; c < corners.length && !best; c++) {
        for (var a = 0; a < aligns.length && !best; a++) {
          var v = view(sc, aligns[a][0], aligns[a][1]);
          if (clear(v, rect(corners[c]))) { best = { v: v, corner: corners[c] }; }
        }
      }
    }
    if (!best) { best = { v: view(0.55, 1, 0), corner: 'bl' }; }      // very small stage: accept some overlap
    state.view = best.v;
    state.feedCorner = best.corner;
    var fs = $('feed').parentNode.style, top = best.corner.charAt(0) === 't', left = best.corner.charAt(1) === 'l';
    fs.width = fw + 'px';
    fs.left = left ? GAP + 'px' : 'auto'; fs.right = left ? 'auto' : GAP + 'px';
    fs.top = top ? GAP + 'px' : 'auto'; fs.bottom = top ? 'auto' : GAP + 'px';
  }

  function P(p) { var v = state.view; return [v.ox + p[0] * v.s, v.oy - p[1] * v.s]; }   // y up -> screen

  function pointAtFrac(f) {
    f = ((f % 1) + 1) % 1;
    var x = refTimeAtFrac(f) / REF.step, i = Math.floor(x), T = REF.track;
    var a = T[Math.min(i, T.length - 1)], b = T[Math.min(i + 1, T.length - 1)], u = x - i;
    return P([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }

  function drawTrack() {
    var T = REF.track;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    [[22, '#1a2131'], [16, '#2b3446'], [1.2, 'rgba(255,255,255,0.10)']].forEach(function (st) {
      ctx.beginPath();
      T.forEach(function (p, i) { var q = P(p); if (i) { ctx.lineTo(q[0], q[1]); } else { ctx.moveTo(q[0], q[1]); } });
      ctx.strokeStyle = st[1]; ctx.lineWidth = st[0]; ctx.stroke();
    });
    // sector boundaries
    [REF.sectors[0], REF.sectors[0] + REF.sectors[1]].forEach(function (rt, k) {
      var q = pointAtFrac(refFracAt(rt));
      ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, Math.PI * 2);
      ctx.fillStyle = '#8d99ae'; ctx.fill();
      ctx.fillStyle = '#8d99ae'; ctx.font = '11px "Tableau Book", "Segoe UI", sans-serif';
      ctx.fillText('S' + (k + 2), q[0] + 8, q[1] - 8);
    });
    // start / finish line, drawn across the track
    var a = P(T[0]), b = P(T[2]), dx = b[0] - a[0], dy = b[1] - a[1], m = Math.hypot(dx, dy) || 1;
    var nx = -dy / m * 11, ny = dx / m * 11;
    for (var k = 0; k < 6; k++) {
      var u0 = k / 6, u1 = (k + 1) / 6;
      ctx.beginPath();
      ctx.moveTo(a[0] - nx + 2 * nx * u0, a[1] - ny + 2 * ny * u0);
      ctx.lineTo(a[0] - nx + 2 * nx * u1, a[1] - ny + 2 * ny * u1);
      ctx.strokeStyle = k % 2 ? '#0b0f17' : '#eef2f8'; ctx.lineWidth = 5; ctx.lineCap = 'butt'; ctx.stroke();
    }
    ctx.fillStyle = '#eef2f8'; ctx.font = '600 11px "Tableau Book", "Segoe UI", sans-serif';
    var lbl = 'START / FINISH', lw = ctx.measureText(lbl).width;
    // Put the label past one end of the line, on whichever side keeps it clear of the track and inside the canvas.
    var pts = T.map(P), lh = 11, best = null;
    [1, -1].forEach(function (s) {
      var ux = s * nx / 11, uy = s * ny / 11;                    // unit normal pointing away from the line
      var ex = a[0] + ux * 20, ey = a[1] + uy * 20;              // 20px out from the centre of the line (9px past its end)
      var bx = ux >= -0.35 ? (ux > 0.35 ? ex : ex - lw / 2) : ex - lw;
      var by = uy > 0.35 ? ey : (uy < -0.35 ? ey - lh : ey - lh / 2);
      var hits = 0, pad = 9;
      pts.forEach(function (q) { if (q[0] > bx - pad && q[0] < bx + lw + pad && q[1] > by - pad && q[1] < by + lh + pad) { hits++; } });
      var out = (bx < 6 || bx + lw > state.w - 6 || by < 6 || by + lh > state.h - 6) ? 1000 : 0;
      var score = hits + out;
      if (!best || score < best.score) { best = { score: score, x: bx, y: by }; }
    });
    var lx = Math.max(6, Math.min(state.w - lw - 6, best.x)), ly = Math.max(6, Math.min(state.h - lh - 6, best.y));
    ctx.textBaseline = 'top'; ctx.fillText(lbl, lx, ly); ctx.textBaseline = 'alphabetic';
  }

  function drawCars(st) {
    var dots = [];
    // draw back-markers first so the leaders sit on top
    st.slice().reverse().forEach(function (s) {
      if (s.done && (s.out || state.t - s.car.finishT > 12)) { return; }
      var q = pointAtFrac(s.d), c = s.car, sel = state.selected === c.num, hov = state.hover === c.num;
      var r = sel || hov ? 8.5 : 6.5;
      ctx.globalAlpha = s.done ? Math.max(0.15, 1 - (state.t - c.finishT) / 12) : 1;
      ctx.beginPath(); ctx.arc(q[0], q[1], r + 2, 0, Math.PI * 2); ctx.fillStyle = '#0b0f17'; ctx.fill();
      ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); ctx.fillStyle = c.colour; ctx.fill();
      ctx.lineWidth = sel ? 2.5 : 1.2; ctx.strokeStyle = sel ? '#ffffff' : 'rgba(255,255,255,0.85)'; ctx.stroke();
      if (state.labels || sel || hov) {
        ctx.font = (sel ? '700 ' : '600 ') + '11px "Tableau Book", "Segoe UI", sans-serif';
        var txt = c.code, w = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(11,15,23,0.78)';
        ctx.fillRect(q[0] + r + 3, q[1] - 8, w + 8, 16);
        ctx.fillStyle = '#eef2f8'; ctx.fillText(txt, q[0] + r + 7, q[1] + 4);
      }
      ctx.globalAlpha = 1;
      dots.push({ num: c.num, x: q[0], y: q[1], s: s });
    });
    state.dots = dots;
  }

  // ---------------------------------------------------------------- UI
  function fmtClock(t) {
    var s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
  }

  var rowEls = {};
  function renderBoard(st) {
    var ol = $('board');
    if (!ol.children.length) {
      state.cars.forEach(function (c) {
        var li = document.createElement('li'); li.tabIndex = 0;
        li.innerHTML = '<span class="pos"></span><span class="drv"><i class="bar"></i><span class="code"></span>' +
          '<span class="team"></span></span><span class="gap"></span>';
        li.querySelector('.bar').style.background = c.colour;
        li.querySelector('.code').textContent = c.code;
        li.querySelector('.team').textContent = c.team;
        li.title = c.name + ' · ' + c.team;
        var choose = function () { state.selected = state.selected === c.num ? null : c.num; };
        li.addEventListener('click', choose);
        li.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
        rowEls[c.num] = li; ol.appendChild(li);
      });
    }
    st.forEach(function (s) {
      var li = rowEls[s.car.num];
      if (ol.children[s.pos - 1] !== li) { ol.insertBefore(li, ol.children[s.pos - 1]); }
      li.querySelector('.pos').textContent = s.pos;
      var g = li.querySelector('.gap');
      g.textContent = '';
      if (s.inPit || s.out || (s.fin && s.car.finished)) {
        var tag = document.createElement('span');
        tag.className = 'tag ' + (s.inPit ? 'pit' : s.out ? 'out' : 'fin');
        tag.textContent = s.inPit ? 'PIT' : s.out ? 'OUT' : (s.pos === 1 ? 'WIN' : 'FIN');
        g.appendChild(tag);
        if (s.fin && s.pos > 1) { g.appendChild(document.createTextNode(' ' + s.gap)); }
      } else {
        g.textContent = s.gap;
      }
      li.classList.toggle('sel', state.selected === s.car.num);
    });
  }

  function renderTop(st) {
    var lead = st[0];
    var lap = state.t <= 0 ? 0 : Math.min(state.totalLaps, Math.floor(Math.max(0, lead.d)) + 1);
    state.lapNow = lap;
    $('lap').textContent = state.t <= 0 ? 'Grid' : (lead.fin ? 'Flag' : lap + ' / ' + state.totalLaps);
    $('clock').textContent = state.t < 0 ? '-0:0' + Math.ceil(-state.t) : fmtClock(state.t);
    var act = null;
    state.periods.forEach(function (p) { if (state.t >= p[1] && state.t < p[2]) { act = p; } });
    var strip = $('vsc'), cls = 'vsc' + (act ? ' on' + (act[0] === 'SC' ? ' sc' : act[0] === 'RED' ? ' red' : '') : '');
    if (strip.className !== cls) { strip.className = cls; }
    if (act) { $('vsctext').textContent = BANNER[act[0]]; }
    $('vscsub').textContent = act ? (act[0] === 'RED' && act[3] ? act[3] + ' MIN STOPPAGE' : 'LAP ' + lap) : '';
  }

  var shownFeed = {};
  function renderFeed() {
    var ol = $('feed'), list = (state.feed || []).filter(function (e) { return e.t <= state.t; }).slice(-5).reverse();
    var key = list.map(function (e) { return e.id; }).join(',');
    if (key === ol.dataset.key) { return; }
    ol.dataset.key = key;
    var animate = state.playing && !reduceMotion, seen = shownFeed;
    shownFeed = {};
    ol.textContent = '';
    list.forEach(function (e) {
      var li = document.createElement('li');
      li.className = 'k-' + e.kind + (animate && !seen[e.id] ? ' new' : '');
      var lap = document.createElement('span'); lap.className = 'lapno'; lap.textContent = 'LAP ' + e.lap;
      var txt = document.createElement('span'); txt.className = 'txt';
      txt.innerHTML = e.html;               // markup built in buildFeed from escaped data values only
      li.appendChild(lap); li.appendChild(txt); ol.appendChild(li);
      shownFeed[e.id] = true;
    });
  }

  function showTip(d, x, y) {
    var tip = $('tip');
    if (!d) { tip.hidden = true; return; }
    var c = d.s.car, last = c.lastLapTime(state.t);
    tip.textContent = '';
    var h = document.createElement('strong'); h.textContent = c.name; tip.appendChild(h);
    [['Team', c.team], ['Position', 'P' + d.s.pos], ['Lap', String(d.s.lapNo)],
     ['Last lap', last ? Math.floor(last / 60) + ':' + (last % 60).toFixed(3).padStart(6, '0') : '–'],
     ['Gap', d.s.gap], ['Started', 'P' + c.grid]].forEach(function (kv) {
      var row = document.createElement('div'), k = document.createElement('span'), v = document.createElement('b');
      k.textContent = kv[0]; v.textContent = kv[1]; row.appendChild(k); row.appendChild(v); tip.appendChild(row);
    });
    tip.hidden = false;
    tip.style.left = Math.min(x + 14, state.w - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + 'px';
  }

  function renderBands() {
    var b = $('bands'), lo = Number($('time').min), span = state.end - lo;
    b.textContent = '';
    state.periods.forEach(function (v) {
      var i = document.createElement('i');
      i.className = v[0] === 'SC' ? 'sc' : v[0] === 'RED' ? 'red' : '';
      i.style.left = ((v[1] - lo) / span * 100) + '%';
      i.style.width = Math.max(0.3, (v[2] - v[1]) / span * 100) + '%';
      i.title = { VSC: 'Virtual Safety Car', SC: 'Safety Car', RED: 'Red flag' }[v[0]];
      b.appendChild(i);
    });
  }

  function setPlaying(on) {
    state.playing = on;
    $('play').textContent = on ? '❚❚' : '▶';
    $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  }

  function bind() {
    var sp = $('speeds');
    SPEEDS.forEach(function (v) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = v + '×';
      b.addEventListener('click', function () { state.speed = v; markSpeed(); });
      b.dataset.v = v; sp.appendChild(b);
    });
    function markSpeed() {
      Array.prototype.forEach.call(sp.children, function (b) {
        var on = Number(b.dataset.v) === state.speed; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
    }
    markSpeed();
    $('play').addEventListener('click', function () {
      if (state.t >= state.end - 0.5) { state.t = -5; }
      setPlaying(!state.playing);
    });
    $('time').addEventListener('input', function (e) { state.t = Number(e.target.value); });
    $('labels').addEventListener('change', function (e) { state.labels = e.target.checked; });
    canvas.addEventListener('mousemove', function (e) {
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 14;
      state.dots.forEach(function (d) { var dd = Math.hypot(d.x - x, d.y - y); if (dd < bd) { bd = dd; best = d; } });
      state.hover = best ? best.num : null;
      showTip(best, x, y);
    });
    canvas.addEventListener('mouseleave', function () { state.hover = null; showTip(null); });
    canvas.addEventListener('click', function () { if (state.hover != null) { state.selected = state.selected === state.hover ? null : state.hover; } });
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { return; }
      if (e.key === ' ' && e.target === document.body) { e.preventDefault(); $('play').click(); }
    });
    window.addEventListener('resize', resize);
    if (window.ResizeObserver) { new ResizeObserver(function () { resize(); }).observe(canvas.parentNode); }
  }

  var lastTs = null, lastUi = 0;
  // Draw the canvas for the current time; returns the standings so the DOM can reuse them.
  function paint() {
    if (!state.view) { return null; }
    ctx.clearRect(0, 0, state.w, state.h);
    drawTrack();
    if (!state.cars.length) { return null; }
    var st = standings(state.t);
    drawCars(st);
    return st;
  }

  function frame(ts) {
    if (lastTs == null) { lastTs = ts; }
    var dt = Math.min(0.1, (ts - lastTs) / 1000); lastTs = ts;
    if (state.playing && state.cars.length) {
      state.t = Math.min(state.end, state.t + dt * state.speed);
      if (state.t >= state.end) { setPlaying(false); }
    }
    var st = paint();
    if (st) {
      if (ts - lastUi > 120 || !state.playing) {      // DOM updates ~8x a second is plenty
        lastUi = ts;
        renderBoard(st); renderTop(st); renderFeed();
        if (document.activeElement !== $('time')) { $('time').value = String(state.t); }
      }
    }
    window.requestAnimationFrame(frame);
  }

  function setStatus(m) { $('status').textContent = m || ''; $('status').hidden = !m; }

  // ---------------------------------------------------------------- boot
  function raceName() { return REF.race.replace(' · Sprint', ' Sprint'); }

  function describe() {
    var d = new Date(REF.date + 'T00:00:00');
    $('racetitle').textContent = REF.meeting || (REF.race + ' 2026');
    $('racesub').textContent = REF.location + ' · ' + d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' }) +
      ' · Race replay from lap and sector timing';
    $('note').textContent = 'Data: Natsoft lap and sector times for the ' + raceName() + ' (' + REF.refDriver + "'s lap " + REF.refLap +
      ' is the reference lap). Each car runs every sector in its real sector time. There is no public position telemetry for ' +
      'Supercars, so the track is the OpenStreetMap centre line and speed within each sector is modelled from the corners. ' +
      'Yellow timeline band = Safety Car (detected from the field\'s lap times). Grid: ' + (REF.gridNote || 'from qualifying') + '. ' +
      'Passes in the feed come from the order cars cross each timing line; pit-lane position changes are not counted as passes. ' +
      'Team colours are approximate.';
    if (typeof showLink === 'function') { showLink(); }
  }

  function start(rows) {
    buildModel(rows);
    state.periods = REF.periods || [];
    buildFeed();
    renderBands();
    setStatus('');
    if (!reduceMotion) { setPlaying(true); }
  }

  function reset() {
    setPlaying(false);
    state.cars = []; state.byNum = {}; state.feed = []; state.selected = null; state.hover = null; state.t = -5;
    rowEls = {}; $('board').textContent = ''; $('feed').textContent = ''; $('feed').dataset.key = '';
    $('bands').textContent = ''; $('lap').textContent = '–'; $('clock').textContent = '0:00'; $('vsc').className = 'vsc';
    showTip(null);
  }

  var ds = null;

  // A race name arriving from a calendar click (the sheet's Race filter).
  function pickRace(v) {
    if (!v) { return; }
    if (!RACES[v]) {
      setStatus(v + ' has no replay yet (it is upcoming or was cancelled). Showing ' + (state.race || 'the latest race') + '.');
      return;
    }
    if (v === state.race) { return; }
    $('race').value = v;
    try { window.localStorage.setItem('v8replay.race', v); } catch (e) { /* storage unavailable */ }
    loadRace(v);
  }

  // Calendar link status, shown at the end of the footnote so it's clear whether calendar clicks will arrive.
  var link = { filter: 'not checked', ready: false };
  function showLink() {
    var el = $('linkstatus');
    if (!el) { el = document.createElement('span'); el.id = 'linkstatus'; }
    $('note').appendChild(el);                       // describe() rewrites the note, so re-attach each time
    // Only speak up if calendar clicks can't reach this sheet.
    el.textContent = link.ready && !/^listening/.test(link.filter) ? ' Calendar clicks unavailable (' + link.filter + ').' : '';
  }

  // The calendar's "Open replay" action filters this sheet on Race; read it as a second route for calendar clicks.
  function raceFromFilters(filters) {
    var hit = null;
    (filters || []).forEach(function (f) {
      var name = String(f.fieldName || '') + ' ' + String(f.fieldId || '');
      if (/(^|\[|\()Race(\]|\)|\s|$)/.test(name) && f.appliedValues && f.appliedValues.length === 1) {
        hit = f.appliedValues[0].value != null ? String(f.appliedValues[0].value) : String(f.appliedValues[0].formattedValue);
      }
    });
    return hit;
  }

  // Race is on this sheet's Detail, so the sheet's summary data lists the races left after any filter.
  // A calendar click filters the sheet to one race: that's the race to show.
  function raceFromSummary(ws) {
    if (typeof ws.getSummaryDataAsync !== 'function') { return Promise.resolve(null); }
    return ws.getSummaryDataAsync({ ignoreSelection: true, maxRows: 100 }).then(function (dt) {
      var cols = (dt && dt.columns) || [], idx = -1;
      cols.forEach(function (c, i) { if (/(^|\()Race(\)|$)/.test(String(c.fieldName || ''))) { idx = i; } });
      if (idx < 0) { return null; }
      var seen = {};
      (dt.data || []).forEach(function (row) { var v = row[idx]; if (v) { seen[String(v.value != null ? v.value : v.formattedValue)] = true; } });
      var vals = Object.keys(seen);
      return vals.length === 1 ? vals[0] : null;                  // all races = no calendar pick
    }).catch(function () { return null; });
  }

  function connectFilter() {
    var ws = tableau.extensions.worksheetContent && tableau.extensions.worksheetContent.worksheet;
    if (!ws) { link.filter = 'unavailable'; return Promise.resolve(null); }
    var check = function () {
      raceFromSummary(ws).then(function (v) {
        if (v) { return v; }
        return typeof ws.getFiltersAsync === 'function' ? ws.getFiltersAsync().then(raceFromFilters) : null;
      }).then(function (v) { pickRace(v); }).catch(function () { /* ignore */ });
    };
    var hooked = [];
    ['SummaryDataChanged', 'FilterChanged'].forEach(function (evt) {
      try {
        if (tableau.TableauEventType[evt]) { ws.addEventListener(tableau.TableauEventType[evt], check); hooked.push(evt); }
      } catch (e) { /* event not supported here */ }
    });
    link.filter = hooked.length ? 'listening (' + hooked.join(', ') + ')' : 'unavailable';
    return raceFromSummary(ws).then(function (v) {
      if (v) { return v; }
      return typeof ws.getFiltersAsync === 'function' ? ws.getFiltersAsync().then(raceFromFilters) : null;
    }).catch(function () { return null; });
  }

  function loadRace(name) {
    var seq = ++state.loadSeq;
    reset();
    useRace(name);
    state.race = name;
    state.feedCorner = null;                                              // each circuit picks its own best corner
    describe();
    resize();
    if (window.__F1_TEST_ROWS) {                                         // offline preview hook
      start(window.__F1_TEST_ROWS.filter(function (r) { return r.Race === name; }));
      return;
    }
    if (!ds) { return; }
    setStatus('Loading ' + name + '…');
    ds.queryAsync(lapQuery(name)).then(function (res) {
      if (seq !== state.loadSeq) { return; }                             // a newer race was picked meanwhile
      var rows = res && Array.isArray(res.data) ? res.data : [];
      if (!rows.length) { throw new Error('No laps found for ' + name + '.'); }
      start(rows);
    }).catch(function (err) {
      if (seq === state.loadSeq) { setStatus('Could not load lap data: ' + ((err && (err.message || err.errorCode)) || String(err))); }
    });
  }

  function fillPicker() {
    var sel = $('race');
    RACE_NAMES.slice().reverse().forEach(function (n) {
      var o = document.createElement('option'), d = new Date(RACES[n].date + 'T00:00:00');
      o.value = n; o.textContent = n + ' · ' + d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
      sel.appendChild(o);
    });
    var saved = null;
    try { saved = window.localStorage.getItem('v8replay.race'); } catch (e) { /* storage unavailable */ }
    sel.value = saved && RACES[saved] ? saved : RACE_NAMES[RACE_NAMES.length - 1];
    sel.addEventListener('change', function () {
      try { window.localStorage.setItem('v8replay.race', sel.value); } catch (e) { /* storage unavailable */ }
      loadRace(sel.value);
    });
    return sel.value;
  }

  function getDataSources() {
    var wb = tableau.extensions.workbook;
    if (wb && typeof wb.getAllDataSourcesAsync === 'function') { return wb.getAllDataSourcesAsync(); }
    var wc = tableau.extensions.worksheetContent;
    if (wc && wc.worksheet && typeof wc.worksheet.getDataSourcesAsync === 'function') { return wc.worksheet.getDataSourcesAsync(); }
    return Promise.resolve([]);
  }

  function boot() {
    bind(); window.requestAnimationFrame(frame);
    if (!RACE_NAMES.length) { setStatus('No race reference data (vendor/tracks.js) found.'); return; }
    var first = fillPicker();
    if (window.__F1_TEST_ROWS) { loadRace(first); return; }
    useRace(first); describe(); resize();
    if (!window.tableau || !tableau.extensions) { setStatus('Extensions API not loaded'); return; }
    setStatus('Loading…');
    tableau.extensions.initializeAsync().then(getDataSources).then(function (list) {
      (list || []).forEach(function (d) { if (d && d.id === BOUND_DATASOURCE_ID) { ds = d; } });
      if (!ds) { throw new Error('Data source "' + BOUND_DATASOURCE_ID + '" is not in this workbook.'); }
      return connectFilter();
    }).then(function (initial) {
      if (!ds) { return; }
      link.ready = true; showLink();
      if (initial && RACES[initial]) { $('race').value = initial; }
      loadRace($('race').value);
      if (initial && !RACES[initial]) { pickRace(initial); }
    }).catch(function (err) {
      setStatus('Could not connect: ' + ((err && (err.message || err.errorCode)) || String(err)));
    });
  }

  boot();
})();
