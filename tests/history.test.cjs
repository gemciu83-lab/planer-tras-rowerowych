'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const context = vm.createContext({});
for (const name of ['planner-trip', 'planner-gpx', 'planner-history']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'assets', name + '.js'), 'utf8'), context);
}
const history = vm.runInContext('PlannerHistory', context);

function documentWithSegments(segments, type = 'cycling') {
  const tracks = [{ children: [{ localName: 'name', textContent: 'Majowy przejazd' }, { localName: 'type', textContent: type }] }];
  const fakeSegments = segments.map(segment => ({
    getElementsByTagNameNS: () => segment.map(([lon, lat, time]) => ({
      getAttribute: name => name === 'lat' ? String(lat) : String(lon),
      getElementsByTagNameNS: (_ns, name) => name === 'time' && time ? [{ textContent: time }] : []
    }))
  }));
  return {
    documentElement: { localName: 'gpx' },
    getElementsByTagNameNS: (_ns, name) => name === 'trk' ? tracks : name === 'trkseg' ? fakeSegments : []
  };
}

test('multi-segment GPX retains breaks, uses actual GPS date, and supports type overrides', () => {
  const doc = documentWithSegments([
    [[19, 51, '2026-05-03T08:00:00Z'], [19.01, 51, '2026-05-03T08:03:00Z']],
    [[21, 51, '2026-05-03T08:30:00Z'], [21.01, 51]]
  ]);
  const result = history.read(doc, 'test.gpx', 'auto');
  assert.equal(result.name, 'Majowy przejazd');
  assert.equal(result.sport, 'bike');
  assert.equal(result.startedAt, Date.parse('2026-05-03T08:00:00Z'));
  assert.equal(result.segments.length, 2);
  assert(result.meters > 1300 && result.meters < 1500);
  assert.equal(history.read(doc, 'test.gpx', 'walk').sport, 'walk');
  const undated = history.read(documentWithSegments([[[19, 51], [20, 51]]], ''), 'test.gpx', 'auto');
  assert.equal(undated.startedAt, null);
  assert.equal(undated.sport, 'unknown');
  assert.throws(() => history.read(documentWithSegments([[[19, 51]]]), 'test.gpx', 'auto'), /co najmniej dwoma/);
});

test('density counts an activity once per cell and preserves gaps between segments', () => {
  const repeated = { geometry: [[[1, 2], [8, 2], [1, 2], [8, 2]], [[51, 2], [56, 2]]] };
  const additional = { geometry: [[[0, 2], [9, 2]]] };
  const cells = history.density([repeated, additional], { left: 0, top: 0, right: 60, bottom: 20, scale: 1, size: 10 });
  assert.equal(cells.length, 2);
  assert.equal(cells.find(([column]) => column === 0)[2], 2);
  assert.equal(cells.find(([column]) => column === 5)[2], 1);
});

test('density marks sparse sections at high zoom without walking a line outside the viewport', () => {
  const cells = history.density([{ geometry: [[[80, 120], [150, 120]]] }],
    { left: 100000000, top: 120000000, right: 100000099, bottom: 120000099, scale: 1000000, size: 10 });
  assert.equal(cells.length, 12);
  assert(cells.every(([, row, count]) => row === 12000000 && count === 1));
});
