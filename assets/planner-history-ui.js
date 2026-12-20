'use strict';
function initHistory() {
  const dialog = $('historyDialog'), files = $('historyFiles'), status = $('historyStatus');
  const sport = $('historySport'), period = $('historyPeriod'), mode = $('historyMode');
  const mapNode = $('historyMap'), legend = $('historyLegend'), list = $('historyList');
  const importSport = $('historyImportSport'), more = $('historyMore');
  const types = { bike: 'Rower', walk: 'Spacer', unknown: 'Bez kategorii' };
  const lineColors = { bike: '#1556aa', walk: '#11694c', unknown: '#704587' };
  const heatColors = ['#237cb2', '#139c84', '#f38724', '#d83c68'];
  const countFormat = new Intl.NumberFormat('pl-PL');
  const kmFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 });
  const dates = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium' });
  const months = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric' });
  const scriptURL = new URL(document.currentScript.src);
  const workerURL = new URL('planner-history-worker.js' + scriptURL.search, scriptURL);
  let database, historyMap, lines, canvas, worker, workerUnavailable = false;
  let activities = [], filtered = [], revision = 0, pending = false, frame = 0, moving = false;
  let listLimit = 25, importing = false, fitOnOpen = true, workerDirty = true;

  function openDatabase() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('planer-historia-gpx', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('activities', { keyPath: 'id' });
          request.result.createObjectStore('files');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      }).catch(error => { database = null; throw error; });
    }
    return database;
  }

  async function transaction(stores, mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = action(tx);
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error || Error('Zapis został przerwany.'));
    });
  }

  function readActivities() {
    return transaction(['activities'], 'readonly', tx => tx.objectStore('activities').getAll());
  }

  function dateKey(value) {
    if (value === null) return '';
    const date = new Date(value);
    return String(date.getFullYear()) + '-' + String(date.getMonth() + 1).padStart(2, '0');
  }

  function syncPeriods() {
    const selected = period.value;
    period.replaceChildren(new Option('Cała historia', ''));
    const keys = [...new Set(activities.map(item => dateKey(item.startedAt)).filter(Boolean))].sort().reverse();
    let year;
    for (const key of keys) {
      if (key.slice(0, 4) !== year) {
        year = key.slice(0, 4);
        period.add(new Option('Rok ' + year, year));
      }
      period.add(new Option(months.format(new Date(Number(year), Number(key.slice(5)) - 1, 15)), key));
    }
    if (activities.some(item => item.startedAt === null)) period.add(new Option('Brak daty w GPX', 'undated'));
    period.value = [...period.options].some(option => option.value === selected) ? selected : '';
  }

  function fit() {
    if (!filtered.length) return;
    const bounds = L.latLngBounds([]);
    for (const activity of filtered) bounds.extend(activity.bounds);
    historyMap.fitBounds(bounds, { padding: [25, 25], maxZoom: 16 });
  }

  function ensureMap() {
    if (historyMap) return;
    historyMap = L.map(mapNode, { preferCanvas: true }).setView(map.getCenter(), map.getZoom());
    const { url, attribution } = styleDefinitions.normal[0];
    L.tileLayer(url, { attribution, maxNativeZoom: 19, maxZoom: 21, noWrap: true }).addTo(historyMap);
    lines = L.featureGroup().addTo(historyMap);
    canvas = document.createElement('canvas');
    canvas.className = 'history-density-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    mapNode.append(canvas);
    historyMap.on('movestart zoomstart', () => { moving = true; canvas.hidden = true; revision++; });
    historyMap.on('moveend zoomend', () => { moving = false; scheduleDensity(); });
    historyMap.on('resize', scheduleDensity);
  }

  function paint(view, cells) {
    const { x, y } = historyMap.getSize();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = x * ratio;
    canvas.height = y * ratio;
    canvas.style.width = x + 'px';
    canvas.style.height = y + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    for (const [column, row, count] of cells) {
      ctx.fillStyle = heatColors[count === 1 ? 0 : count === 2 ? 1 : count < 5 ? 2 : 3];
      ctx.globalAlpha = count === 1 ? 0.67 : 0.86;
      ctx.fillRect(column * view.size - view.left, row * view.size - view.top, view.size - 0.5, view.size - 0.5);
    }
    canvas.hidden = false;
  }

  function scheduleDensity() {
    revision++;
    cancelAnimationFrame(frame);
    if (!dialog.open || mode.value !== 'density' || moving || !filtered.length || pending) return;
    frame = requestAnimationFrame(() => {
      const id = revision;
      const bounds = historyMap.getPixelBounds();
      const view = { left: bounds.min.x, top: bounds.min.y, right: bounds.max.x, bottom: bounds.max.y, scale: historyMap.getZoomScale(historyMap.getZoom(), 0), size: 12 };
      if (!worker && !workerUnavailable) {
        try {
          worker = new Worker(workerURL);
          worker.onerror = event => {
            event.preventDefault();
            worker.terminate();
            worker = null;
            workerUnavailable = true;
            pending = false;
            scheduleDensity();
          };
        } catch { workerUnavailable = true; }
      }
      if (!worker) { paint(view, PlannerHistory.density(filtered, view)); return; }
      pending = true;
      worker.onmessage = ({ data }) => {
        pending = false;
        if (dialog.open && revision === data.id) paint(view, data.cells);
        else scheduleDensity();
      };
      worker.postMessage(workerDirty ? { id, view, activities: filtered.map(({ geometry }) => ({ geometry })) } : { id, view });
      workerDirty = false;
    });
  }

  function renderMap() {
    lines.clearLayers();
    canvas.hidden = true;
    legend.hidden = false;
    $('historyHeatKey').hidden = mode.value !== 'density';
    $('historyLineKey').hidden = mode.value !== 'lines';
    workerDirty = true;
    if (mode.value === 'lines') {
      for (const activity of filtered) {
        const coords = activity.geometry.map(segment => segment.map(([x, y]) => historyMap.unproject([x, y], 0)));
        const name = document.createElement('span');
        name.textContent = activity.name;
        L.polyline(coords, { color: lineColors[activity.sport], weight: 4, opacity: 0.75 }).bindPopup(name).addTo(lines);
      }
    }
    scheduleDensity();
  }

  function button(label, action) {
    const control = document.createElement('button');
    control.textContent = label;
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function renderList() {
    list.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('li');
      empty.textContent = activities.length ? 'Brak śladów pasujących do filtrów.' : 'Wgraj pliki GPX z zegarka, aby zobaczyć swoje ślady.';
      list.append(empty);
    }
    for (const item of filtered.slice(0, listLimit)) {
      const row = document.createElement('li'), info = document.createElement('div'), actions = document.createElement('div');
      const name = document.createElement('strong'), detail = document.createElement('small'), type = document.createElement('select');
      name.textContent = item.name;
      const when = item.startedAt === null ? 'Brak daty w GPX' : dates.format(item.startedAt);
      detail.textContent = when + ' · ' + kmFormat.format(item.meters / 1000) + ' km';
      type.setAttribute('aria-label', 'Rodzaj aktywności – ' + item.name);
      for (const [value, label] of Object.entries(types)) type.add(new Option(label, value));
      type.value = item.sport;
      type.onchange = () => updateItem(item, type.value);
      info.append(name, detail);
      actions.className = 'history-row-actions';
      actions.append(type, button('Pobierz GPX', () => exportItem(item)), button('Usuń', () => removeItem(item)));
      row.append(info, actions);
      list.append(row);
    }
    more.hidden = filtered.length <= listLimit;
  }

  function render() {
    filtered = activities.filter(item => {
      const key = dateKey(item.startedAt), term = period.value;
      return (!sport.value || sport.value === item.sport) && (!term || (term === 'undated' ? !key : key.startsWith(term)));
    }).sort((a, b) => (b.startedAt ?? -Infinity) - (a.startedAt ?? -Infinity) || b.addedAt - a.addedAt);
    $('historyCount').textContent = countFormat.format(filtered.length);
    $('historyDistance').textContent = kmFormat.format(filtered.reduce((sum, item) => sum + item.meters, 0) / 1000) + ' km';
    $('historyFit').disabled = !filtered.length;
    renderList();
    renderMap();
  }

  async function updateItem(item, value) {
    try {
      await transaction(['activities'], 'readwrite', tx => {
        const store = tx.objectStore('activities'), current = store.get(item.id);
        current.onsuccess = () => {
          if (current.result) store.put({ ...current.result, sport: value });
        };
      });
      activities = await readActivities();
      render();
    } catch { status.textContent = 'Nie udało się zmienić rodzaju aktywności.'; renderList(); }
  }

  async function exportItem(item) {
    try {
      const original = await transaction(['files'], 'readonly', tx => tx.objectStore('files').get(item.id));
      if (!original) throw Error();
      download(original, item.filename, 'application/gpx+xml');
    } catch { status.textContent = 'Nie udało się pobrać oryginału GPX.'; }
  }

  async function removeItem(item) {
    if (!confirm('Usunąć z historii ślad „' + item.name + '”?')) return;
    try {
      await transaction(['activities', 'files'], 'readwrite', tx => {
        tx.objectStore('activities').delete(item.id);
        tx.objectStore('files').delete(item.id);
      });
      activities = activities.filter(activity => activity.id !== item.id);
      syncPeriods();
      render();
      status.textContent = 'Usunięto ślad z historii.';
    } catch { status.textContent = 'Nie udało się usunąć śladu.'; }
  }

  async function addFile(file, type) {
    if (file.size > 32 * 1024 * 1024) throw Error('Plik przekracza 32 MB.');
    const bytes = await file.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const id = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    const { name, sport, startedAt, meters, segments } = PlannerHistory.read(doc, file.name, type);
    const bounds = L.latLngBounds([]);
    const geometry = segments.map(segment => {
      const projected = segment.map(([lon, lat]) => {
        bounds.extend([lat, lon]);
        return L.point(PlannerHistory.project([lon, lat]));
      });
      return L.LineUtil.simplify(projected, 0.00002).map(({ x, y }) => [x, y]);
    });
    const record = { id, name, sport, startedAt, meters, geometry, filename: file.name, addedAt: Date.now(),
      bounds: [[bounds.getSouth(), bounds.getWest()], [bounds.getNorth(), bounds.getEast()]] };
    await transaction(['activities', 'files'], 'readwrite', tx => {
      tx.objectStore('activities').add(record);
      tx.objectStore('files').add(file, id);
    });
  }

  files.onchange = async () => {
    if (importing || !files.files.length) return;
    importing = files.disabled = true;
    const batch = [...files.files], type = importSport.value;
    const errors = [];
    let imported = 0, duplicates = 0;
    try {
      for (const [index, file] of batch.entries()) {
        status.textContent = 'Wczytywanie ' + (index + 1) + ' z ' + batch.length + '…';
        try { await addFile(file, type); imported++; }
        catch (error) {
          if (error.name === 'ConstraintError') duplicates++;
          else errors.push(file.name + ' — ' + (error.name === 'QuotaExceededError' ? 'Brak miejsca w przeglądarce.' : error.message));
        }
      }
      activities = await readActivities();
      syncPeriods();
      if (imported) { sport.value = ''; period.value = ''; listLimit = 25; }
      render();
      if (imported && dialog.open) fit();
      else if (imported) fitOnOpen = true;
      const summary = ['Dodano ' + imported, duplicates && 'duplikaty: ' + duplicates, errors.length && 'błędy: ' + errors.length].filter(Boolean).join(' · ');
      status.textContent = summary + (errors.length ? '. ' + errors.slice(0, 3).join(' ') : '');
    } catch { status.textContent = 'Nie udało się odczytać historii z pamięci przeglądarki.'; }
    finally { importing = files.disabled = false; files.value = ''; }
  };

  $('historyOpen').onclick = async () => {
    dialog.showModal();
    ensureMap();
    requestAnimationFrame(() => { if (dialog.open) historyMap.invalidateSize({ pan: false }); });
    if (importing) return;
    try {
      activities = await readActivities();
      if (!dialog.open) return;
      syncPeriods();
      render();
      if (fitOnOpen && filtered.length) { fit(); fitOnOpen = false; }
    } catch { status.textContent = 'Pamięć historii jest niedostępna w tej przeglądarce.'; }
  };
  $('historyClose').onclick = () => dialog.close();
  $('historyFit').onclick = fit;
  dialog.addEventListener('close', () => { revision++; cancelAnimationFrame(frame); });
  for (const control of [sport, period]) control.onchange = () => { listLimit = 25; render(); if (filtered.length) fit(); };
  mode.onchange = renderMap;
  more.onclick = () => { listLimit += 25; renderList(); };
}
