'use strict';
const PlannerHistory = (() => {
  function read(doc, filename, selectedType) {
    if (doc.getElementsByTagNameNS('*', 'parsererror').length || doc.documentElement?.localName !== 'gpx') throw Error('Nieprawidłowy plik GPX.');
    const tracks = [...doc.getElementsByTagNameNS('*', 'trk')];
    const segments = [];
    let points = 0, meters = 0, startedAt = null;
    for (const segment of doc.getElementsByTagNameNS('*', 'trkseg')) {
      const nodes = [...segment.getElementsByTagNameNS('*', 'trkpt')];
      points += nodes.length;
      if (points > 150000) throw Error('Plik zawiera więcej niż 150 000 punktów.');
      if (nodes.length < 2) continue;
      const coordinates = nodes.map(PlannerGPX.readPoint);
      for (let i = 0; i < coordinates.length; i++) {
        const time = PlannerGPX.readTime(nodes[i]);
        if (time !== null && (startedAt === null || time < startedAt)) startedAt = time;
        if (i) meters += PlannerTrip.haversine(coordinates[i - 1], coordinates[i]) * 1000;
      }
      segments.push(coordinates);
    }
    if (!segments.length) throw Error('GPX nie zawiera śladu z co najmniej dwoma punktami.');
    const direct = (node, name) => [...(node?.children || [])].find(child => child.localName === name)?.textContent.trim();
    const types = new Set(tracks.map(track => direct(track, 'type')?.toLowerCase()).map(type => {
      if (['cycling','biking','bike','ride','road biking','mountain biking','rower','jazda na rowerze'].includes(type)) return 'bike';
      if (['hiking','walking','walk','hike','spacer','marsz'].includes(type)) return 'walk';
      return 'unknown';
    }));
    let sport = ['bike', 'walk'].includes(selectedType) ? selectedType : 'unknown';
    if (selectedType === 'auto' && types.size === 1) sport = [...types][0];
    return { name: (direct(tracks[0], 'name') || filename.replace(/\.gpx$/i, '') || 'Ślad GPS').slice(0, 120), sport, startedAt, meters, segments };
  }

  function project([lon, lat]) {
    const sine = Math.sin(Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180);
    return [(lon + 180) * 256 / 360, (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * 256];
  }

  function density(activities, view) {
    const { left, top, right, bottom, scale, size } = view;
    const west = Math.floor(left / size) - 1, east = Math.floor(right / size) + 1;
    const north = Math.floor(top / size) - 1, south = Math.floor(bottom / size) + 1;
    const width = east - west + 1, hits = new Map();
    for (const activity of activities) {
      const visited = new Set();
      for (const line of activity.geometry) {
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1], b = line[i];
          const x = a[0] * scale / size, y = a[1] * scale / size;
          const dx = (b[0] - a[0]) * scale / size, dy = (b[1] - a[1]) * scale / size;
          if (Math.abs(b[0] - a[0]) > 128) continue;
          let start = 0, end = 1;
          for (const [origin, delta, min, max] of [[x, dx, west, east + 1], [y, dy, north, south + 1]]) {
            if (!delta) { if (origin < min || origin > max) end = -1; continue; }
            const first = (min - origin) / delta, last = (max - origin) / delta;
            start = Math.max(start, Math.min(first, last)); end = Math.min(end, Math.max(first, last));
          }
          if (start > end) continue;
          const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * (end - start) * 2));
          for (let step = 0; step <= steps; step++) {
            const at = start + (end - start) * step / steps;
            const column = Math.floor(x + dx * at), row = Math.floor(y + dy * at);
            if (column >= west && column <= east && row >= north && row <= south) visited.add((row - north) * width + column - west);
          }
        }
      }
      for (const cell of visited) hits.set(cell, (hits.get(cell) || 0) + 1);
    }
    return [...hits].map(([cell, count]) => [west + cell % width, north + Math.floor(cell / width), count]);
  }
  return { read, project, density };
})();
