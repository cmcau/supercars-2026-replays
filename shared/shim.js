/* Stand-in for the Tableau Extensions API so the data apps run as plain web pages (Tableau Public Web Page objects).
   It implements only what the apps call: initializeAsync, one data source whose queryAsync reads the JSON files in
   ./data/, and a do-nothing worksheet. Config comes from window.WEB_DATA = { id, perRace }. */
(function () {
  'use strict';
  var cfg = window.WEB_DATA || {};
  var cache = {};

  function getJSON(file) {
    if (!cache[file]) {
      cache[file] = fetch('data/' + file).then(function (r) {
        if (!r.ok) { throw new Error('Could not load ' + file + ' (' + r.status + ')'); }
        return r.json();
      });
    }
    return cache[file];
  }
  function rows(t) {
    return t.r.map(function (a) { var o = {}; for (var i = 0; i < t.c.length; i++) { o[t.c[i]] = a[i]; } return o; });
  }
  function raceFilter(q) {
    var f = (q && q.filters || [])[0];
    return f && f.values && f.values.length ? String(f.values[0]) : null;
  }

  var dataSource = {
    id: cfg.id,
    name: 'web data',
    queryAsync: function (q) {
      if (!cfg.perRace) { return getJSON('all.json').then(function (t) { return { data: rows(t) }; }); }
      return getJSON('index.json').then(function (ix) {
        var race = raceFilter(q);
        if (!race) { return { data: ix.races.map(function (n) { return { Race: n }; }) }; }   // race list
        if (!ix.files[race]) { return { data: [] }; }
        return getJSON(ix.files[race]).then(function (t) { return { data: rows(t) }; });
      });
    }
  };
  var worksheet = {
    name: 'web',
    addEventListener: function () { return function () {}; },
    getSummaryDataAsync: function () { return Promise.resolve({ columns: [], data: [] }); },
    getFiltersAsync: function () { return Promise.resolve([]); },
    getDataSourcesAsync: function () { return Promise.resolve([dataSource]); }
  };

  window.tableau = {
    TableauEventType: { SummaryDataChanged: 'summary-data-changed', FilterChanged: 'filter-changed' },
    extensions: {
      initializeAsync: function () { return Promise.resolve(); },
      workbook: { getAllDataSourcesAsync: function () { return Promise.resolve([dataSource]); } },
      worksheetContent: { worksheet: worksheet }
    }
  };
})();
