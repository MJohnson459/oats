// OATS run viewer: lists the runs in the artifact store and compares two of
// them side by side. Everything shown comes from index.json and each run's
// run_manifest.json and files.json.

const STORE = 'https://oats-store.opendronemap.org';

// ODM draws these previews for its report. Each links to the full raster.
const PREVIEWS = [
  { label: 'Orthophoto', png: 'opensfm/stats/ortho.png', tif: 'odm_orthophoto/odm_orthophoto.tif' },
  { label: 'DSM', png: 'opensfm/stats/dsm.png', tif: 'odm_dem/dsm.tif' },
  { label: 'DTM', png: 'opensfm/stats/dtm.png', tif: 'odm_dem/dtm.tif' },
];

const params = new URLSearchParams(location.search);

// The runs picked in the run list.
const picked = { a: params.get('a'), b: params.get('b') };
let allRuns = [];

main();

async function main() {
  document.getElementById('compare').addEventListener('click', compareSelected);
  document.getElementById('swap').addEventListener('click', swapPicked);

  let index;
  try {
    index = await fetchJson('index.json');
  } catch (err) {
    showStatus('Could not load the run list. ' + err.message);
    return;
  }

  allRuns = index.runs;
  showRunList();

  if (picked.a && picked.b) {
    await showComparison(picked.a, picked.b);
  }
}

// path is relative to the store root, e.g. '<run key>/run_manifest.json'.
function storePath(path) {
  return STORE + '/' + encodeURI(path);
}

// The run's files.json as a map from path to size in bytes, or null when the
// run has none, as for runs published before file lists existed.
async function fetchFileList(key) {
  try {
    const list = await fetchJson(key + '/files.json');
    return new Map(list.map(function (file) { return [file.path, file.size]; }));
  } catch (err) {
    return null;
  }
}

async function fetchJson(path) {
  const url = storePath(path);
  let response;
  try {
    response = await fetch(url, { cache: 'no-cache' });
  } catch (err) {
    throw new Error('Could not reach ' + url);
  }
  if (!response.ok) {
    throw new Error(url + ' returned HTTP ' + response.status);
  }
  return response.json();
}

function showStatus(message) {
  document.getElementById('status').textContent = message;
}

// --- Run list ---------------------------------------------------------------

function showRunList() {
  document.getElementById('run-count').textContent = allRuns.length +
    ' runs. Click two runs: the first becomes baseline A, the second candidate B.';
  const tbody = document.querySelector('#runs tbody');
  for (const run of allRuns) {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.textContent = formatTime(run.timestamp);
    const first = document.createElement('td');
    first.append(pick);

    const failed = textElement('td', run.failed, 'number');
    failed.classList.add(run.failed > 0 ? 'fail' : 'missing');
    const row = document.createElement('tr');
    row.dataset.key = run.key;
    row.append(
      first,
      textElement('td', run.image, 'mono'),
      textElement('td', shortRevision(run.odm_git_revision), 'mono'),
      textElement('td', run.group),
      textElement('td', run.datasets_total, 'number'),
      failed,
    );
    row.addEventListener('click', function () { pickRun(run.key); });
    tbody.append(row);
  }
  updatePicker();
}

// Clicking a picked run clears it. Any other run fills A if it is empty,
// otherwise B.
function pickRun(key) {
  if (key === picked.a) {
    picked.a = null;
  } else if (key === picked.b) {
    picked.b = null;
  } else if (!picked.a) {
    picked.a = key;
  } else {
    picked.b = key;
  }
  updatePicker();
}

function swapPicked() {
  [picked.a, picked.b] = [picked.b, picked.a];
  updatePicker();
}

function updatePicker() {
  const runA = allRuns.find(function (run) { return run.key === picked.a; });
  const runB = allRuns.find(function (run) { return run.key === picked.b; });

  for (const row of document.querySelectorAll('#runs tbody tr')) {
    row.classList.toggle('picked-a', row.dataset.key === picked.a);
    row.classList.toggle('picked-b', row.dataset.key === picked.b);
  }
  fillSlot('a', runA);
  fillSlot('b', runB);
  document.getElementById('compare').disabled = !runA || !runB;
}

function fillSlot(side, run) {
  const slot = document.getElementById('slot-' + side);

  const text = document.createElement('div');
  if (run) {
    const result = run.failed > 0
      ? textElement('span', run.failed + ' of ' + run.datasets_total + ' failed', 'fail')
      : textElement('span', 'All ' + run.datasets_total + ' passed', 'pass');
    text.append(
      textElement('span', run.image, 'image mono'),
      textElement('span', formatTime(run.timestamp) + ' · odm ' + shortRevision(run.odm_git_revision) +
        ' · ' + run.group + ' · ' + run.datasets_total + ' datasets', 'missing'),
      result,
    );
  } else {
    text.append(textElement('span', 'Not picked', 'image missing'));
  }
  slot.replaceChildren(textElement('span', side.toUpperCase(), 'badge side-' + side), text);
}

// Puts the picked keys in the address and reloads, so the comparison can be
// bookmarked and survives a reload.
function compareSelected() {
  params.set('a', picked.a);
  params.set('b', picked.b);
  location.search = params.toString();
}

// --- Comparison -------------------------------------------------------------

async function showComparison(keyA, keyB) {
  const fileLists = Promise.all([fetchFileList(keyA), fetchFileList(keyB)]);
  let manifests;
  try {
    manifests = await Promise.all([
      fetchJson(keyA + '/run_manifest.json'),
      fetchJson(keyB + '/run_manifest.json'),
    ]);
  } catch (err) {
    showStatus('Could not load a run manifest. ' + err.message);
    return;
  }
  const files = await fileLists;
  document.getElementById('run-list').hidden = true;
  document.getElementById('back').hidden = false;
  const runA = { key: keyA, manifest: manifests[0], files: files[0] };
  const runB = { key: keyB, manifest: manifests[1], files: files[1] };

  const main = document.getElementById('comparison');
  main.append(runCards(runA, runB));
  for (const dataset of datasetNames(runA, runB)) {
    main.append(datasetSection(dataset, runA, runB));
  }

  // The sections did not exist when the page loaded, so the browser could not
  // scroll to the test named in the address.
  const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (target) {
    target.scrollIntoView();
  }
}

function runCards(runA, runB) {
  const section = document.createElement('section');
  section.className = 'run-cards';
  section.append(runCard('A', 'Baseline', runA), runCard('B', 'Candidate', runB));
  return section;
}

function runCard(side, role, run) {
  const m = run.manifest;
  const top = document.createElement('div');
  top.className = 'run-card-top';
  top.append(
    textElement('span', side, 'badge side-' + side.toLowerCase()),
    textElement('span', role, 'role'),
    textElement('span', formatTime(m.timestamp), 'time'),
  );
  const facts = document.createElement('div');
  facts.className = 'run-facts';
  facts.append(
    fact('ODM revision', shortRevision(m.odm_git_revision), 'mono'),
    fact('Image digest', shortDigest(m.image_digest), 'mono'),
    fact('Group', m.group),
    fact('Files stored', storedSummary(run)),
  );
  const card = document.createElement('div');
  card.className = 'run-card';
  card.append(top, textElement('div', m.image, 'image mono'), facts);
  return card;
}

function fact(label, value, className) {
  const div = document.createElement('div');
  div.append(textElement('span', label, 'label'), textElement('span', value, className));
  return div;
}

function storedSummary(run) {
  if (!run.files) {
    return 'no file list';
  }
  let bytes = 0;
  for (const size of run.files.values()) {
    bytes += size;
  }
  return run.files.size + ' files, ' + formatBytes(bytes);
}

// Every dataset in either run, in the order the runs list them.
function datasetNames(runA, runB) {
  const names = [];
  for (const run of [runA, runB]) {
    for (const item of run.manifest.datasets.concat(run.manifest.tests)) {
      if (!names.includes(item.dataset)) {
        names.push(item.dataset);
      }
    }
  }
  return names;
}

// Every test of the dataset in either run, in the order the runs list them.
function testNames(dataset, runA, runB) {
  const names = [];
  for (const run of [runA, runB]) {
    for (const test of run.manifest.tests) {
      if (test.dataset === dataset && !names.includes(test.test)) {
        names.push(test.test);
      }
    }
  }
  return names;
}

const LINK_ICON = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" ' +
  'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M7 9a2.5 2.5 0 0 0 3.5 0l2.5-2.5a2.5 2.5 0 0 0-3.5-3.5L8.5 4"/>' +
  '<path d="M9 7a2.5 2.5 0 0 0-3.5 0L3 9.5a2.5 2.5 0 0 0 3.5 3.5l1-1"/></svg>';
const CHECK_ICON = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" ' +
  'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="m3 8.5 3 3 7-7"/></svg>';

// Copies the address of this comparison with the test's id as its fragment.
function copyLinkButton(id) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy-link';
  button.title = 'Copy a link to this test';
  button.innerHTML = LINK_ICON + 'Copy link';
  button.addEventListener('click', async function () {
    const url = location.origin + location.pathname + location.search + '#' + id;
    history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      button.innerHTML = CHECK_ICON + 'Link copied';
      button.classList.add('copied');
    } catch (err) {
      button.innerHTML = LINK_ICON + 'Copy the address bar';
    }
    setTimeout(function () {
      button.innerHTML = LINK_ICON + 'Copy link';
      button.classList.remove('copied');
    }, 2000);
  });
  return button;
}

// "brighton" and "Default options" become "brighton-default-options".
function testId(dataset, name) {
  return (dataset + ' ' + name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function findTest(run, dataset, name) {
  return run.manifest.tests.find(function (test) {
    return test.dataset === dataset && test.test === name;
  });
}

function datasetSection(dataset, runA, runB) {
  const section = document.createElement('section');
  section.className = 'dataset';
  section.append(textElement('h2', dataset));
  for (const name of testNames(dataset, runA, runB)) {
    section.append(testSection(dataset, name, runA, runB));
  }
  return section;
}

function testSection(dataset, name, runA, runB) {
  const testA = findTest(runA, dataset, name);
  const testB = findTest(runB, dataset, name);

  const section = document.createElement('section');
  section.className = 'test';
  section.id = testId(dataset, name);

  const head = document.createElement('div');
  head.className = 'test-head';
  head.append(textElement('h3', name));
  if (testA && testB && testA.passed && !testB.passed) {
    head.append(textElement('span', 'pass → fail', 'mark now-failing'));
  }
  if (testA && testB && !testA.passed && testB.passed) {
    head.append(textElement('span', 'fail → pass', 'mark now-passing'));
  }
  const actions = document.createElement('div');
  actions.className = 'test-actions';
  actions.append(copyLinkButton(section.id));
  if (testB && (!runB.files || runB.files.has(testB.output_dir + 'task_output.txt'))) {
    const log = document.createElement('a');
    log.href = storePath(runB.key + '/' + testB.output_dir + 'task_output.txt');
    log.textContent = 'Full log';
    actions.append(log);
  }
  head.append(actions);
  section.append(head, resultTable(testA, testB));
  section.append(...outputs(runA, testA, runB, testB));
  section.append(...previews(runA, testA, runB, testB));
  return section;
}

function resultTable(testA, testB) {
  const table = document.createElement('table');
  table.className = 'results';
  table.append(
    row('th', ['', 'A', 'B', 'Change']),
    resultRow(testA, testB),
    numberRow('Wall time', testA, testB, 'wall_time_s', formatDuration),
    numberRow('Output size', testA, testB, 'result_dir_bytes', formatBytes),
  );
  return table;
}

function resultRow(testA, testB) {
  const tr = document.createElement('tr');
  tr.append(textElement('td', 'Result'), resultCell(testA), resultCell(testB), resultChange(testA, testB));
  return tr;
}

function resultChange(testA, testB) {
  if (testA && testB && testA.passed && !testB.passed) {
    return textElement('td', 'regressed', 'fail');
  }
  if (testA && testB && !testA.passed && testB.passed) {
    return textElement('td', 'fixed', 'pass');
  }
  return textElement('td', '');
}

function resultCell(test) {
  if (!test) {
    return textElement('td', 'not in this run', 'missing');
  }
  return test.passed ? textElement('td', 'passed', 'pass') : textElement('td', 'failed', 'fail');
}

function numberRow(label, testA, testB, field, format) {
  const tr = document.createElement('tr');
  tr.append(
    textElement('td', label),
    testA ? textElement('td', format(testA[field])) : textElement('td', 'not in this run', 'missing'),
    testB ? textElement('td', format(testB[field])) : textElement('td', 'not in this run', 'missing'),
    textElement('td', testA && testB ? change(testA[field], testB[field], format) : ''),
  );
  return tr;
}

// B relative to A, e.g. "+1m 05s (+12.3%)".
function change(a, b, format) {
  const diff = b - a;
  if (diff === 0) {
    return 'no change';
  }
  const sign = diff > 0 ? '+' : '-';
  let text = sign + format(Math.abs(diff));
  if (a !== 0) {
    const percent = Math.abs(diff / a * 100);
    text += percent < 0.1 ? ' (<0.1%)' : ' (' + sign + percent.toFixed(1) + '%)';
  }
  return text;
}

// --- Outputs ----------------------------------------------------------------

// The files each test must produce, from its publish lines, then the other
// files stored for it. Paths are relative to the test's output directory; one
// ending in / is a directory.
function outputs(runA, testA, runB, testB) {
  const required = union(requiredPaths(testA), requiredPaths(testB));
  const others = union(otherPaths(runA, testA, required), otherPaths(runB, testB, required)).sort();
  const elements = [];

  if (required.length > 0) {
    elements.push(fileTable('Required output', required, runA, testA, runB, testB));
  }
  if (others.length > 0) {
    const details = document.createElement('details');
    details.append(
      textElement('summary', 'Other stored files (' + others.length + ')'),
      fileTable('File', others, runA, testA, runB, testB),
    );
    elements.push(details);
  }
  return elements;
}

function requiredPaths(test) {
  return test && test.files ? test.files : [];
}

// The test's stored files outside its required outputs.
function otherPaths(run, test, required) {
  if (!test || !run.files) {
    return [];
  }
  const paths = [];
  for (const path of run.files.keys()) {
    if (!path.startsWith(test.output_dir)) {
      continue;
    }
    const relative = path.slice(test.output_dir.length);
    const isRequired = required.some(function (entry) {
      return entry === relative || (entry.endsWith('/') && relative.startsWith(entry));
    });
    if (!isRequired) {
      paths.push(relative);
    }
  }
  return paths;
}

function fileTable(label, paths, runA, testA, runB, testB) {
  const table = document.createElement('table');
  table.className = 'files';
  table.append(row('th', [label, '', '', '']));
  for (const path of paths) {
    const a = testA && stored(runA, testA, path);
    const b = testB && stored(runB, testB, path);
    const tr = document.createElement('tr');
    tr.append(
      textElement('td', path, 'path'),
      storedCell(runA, testA, path, a),
      storedCell(runB, testB, path, b),
      textElement('td', a && b ? change(a.bytes, b.bytes, formatBytes) : ''),
    );
    table.append(tr);
  }
  return table;
}

// What the store holds at a path in the test's output directory, as
// { count, bytes }, or null when nothing is stored there or the run has no
// file list.
function stored(run, test, path) {
  if (!run.files) {
    return null;
  }
  const full = test.output_dir + path;
  if (!path.endsWith('/')) {
    return run.files.has(full) ? { count: 1, bytes: run.files.get(full) } : null;
  }
  let count = 0;
  let bytes = 0;
  for (const [file, size] of run.files) {
    if (file.startsWith(full)) {
      count += 1;
      bytes += size;
    }
  }
  return count > 0 ? { count: count, bytes: bytes } : null;
}

function storedCell(run, test, path, entry) {
  if (!test) {
    return textElement('td', 'not in this run', 'missing');
  }
  if (!run.files) {
    return textElement('td', 'no file list', 'missing');
  }
  if (!entry) {
    return requiredPaths(test).includes(path)
      ? textElement('td', 'missing', 'fail')
      : textElement('td', 'not stored', 'missing');
  }
  if (path.endsWith('/')) {
    return textElement('td', entry.count + ' files, ' + formatBytes(entry.bytes));
  }
  const link = document.createElement('a');
  link.href = storePath(run.key + '/' + test.output_dir + path);
  link.textContent = formatBytes(entry.bytes);
  const td = document.createElement('td');
  td.append(link);
  return td;
}

// --- Previews ---------------------------------------------------------------

// Previews that neither run stores are left out, and with them the whole
// block when none remain. A run without a file list may still lack a preview:
// its row is removed once both images fail to load.
function previews(runA, testA, runB, testB) {
  const shown = PREVIEWS.filter(function (preview) {
    return mayHavePreview(runA, testA, preview) || mayHavePreview(runB, testB, preview);
  });
  if (shown.length === 0) {
    return [];
  }
  const div = document.createElement('div');
  div.className = 'previews';
  for (const preview of shown) {
    const row = document.createElement('div');
    row.className = 'preview-row';
    row.append(
      textElement('h4', preview.label),
      previewFigure('A', runA, testA, preview),
      previewFigure('B', runB, testB, preview),
    );
    div.append(row);
  }
  return [div];
}

// Without a file list a preview may exist, so it is requested.
function mayHavePreview(run, test, preview) {
  return Boolean(test) && (!run.files || run.files.has(test.output_dir + preview.png));
}

function previewFigure(side, run, test, preview) {
  const figure = document.createElement('figure');
  if (!test) {
    figure.append(textElement('div', 'Not in run ' + side, 'placeholder'));
    return figure;
  }
  // output_dir is relative to the run key and ends with a slash.
  const dir = run.key + '/' + test.output_dir;

  // Without a file list the preview is requested anyway and replaced if
  // missing; with one, only listed files are requested or linked.
  if (run.files && !run.files.has(test.output_dir + preview.png)) {
    figure.append(textElement('div', 'No preview from ' + side, 'placeholder'));
    return figure;
  }
  const tifStored = !run.files || run.files.has(test.output_dir + preview.tif);

  const link = document.createElement('a');
  link.href = storePath(dir + (tifStored ? preview.tif : preview.png));
  const img = document.createElement('img');
  img.alt = preview.label + ' preview';
  img.loading = 'lazy';
  img.addEventListener('error', function () {
    link.replaceWith(textElement('div', 'No preview from ' + side, 'placeholder'));
    removeEmptyRow(figure);
  });
  img.src = storePath(dir + preview.png);
  link.append(img);

  figure.append(link);
  return figure;
}

function removeEmptyRow(figure) {
  const row = figure.parentElement;
  if (!row || row.querySelector('img')) {
    return;
  }
  const block = row.parentElement;
  row.remove();
  if (block && !block.querySelector('.preview-row')) {
    block.remove();
  }
}

// --- Small helpers ----------------------------------------------------------

// An element holding text. Manifest values go through here as plain text,
// never as HTML.
function textElement(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text === null || text === undefined ? '' : String(text);
  if (className) {
    element.className = className;
  }
  return element;
}

// The items of both lists, each once, in first-seen order.
function union(listA, listB) {
  return Array.from(new Set(listA.concat(listB)));
}

function row(tag, texts) {
  const tr = document.createElement('tr');
  for (const text of texts) {
    tr.append(textElement(tag, text));
  }
  return tr;
}

function shortRevision(revision) {
  return revision ? revision.slice(0, 12) : '';
}

// "opendronemap/odm@sha256:0802ebef33b0…" becomes "sha256:0802ebef33b0".
function shortDigest(digest) {
  const match = /sha256:[0-9a-f]{12}/.exec(digest || '');
  return match ? match[0] : '';
}

// "2026-12-10T11:03:40Z" becomes "2026-12-10 11:03:40 UTC".
function formatTime(timestamp) {
  if (!timestamp) {
    return '';
  }
  return timestamp.replace('T', ' ').replace('Z', ' UTC');
}

// Seconds as "45s", "2m 05s" or "1h 02m 05s".
function formatDuration(seconds) {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = function (n) { return String(n).padStart(2, '0'); };
  if (h > 0) {
    return h + 'h ' + pad(m) + 'm ' + pad(s) + 's';
  }
  if (m > 0) {
    return m + 'm ' + pad(s) + 's';
  }
  return s + 's';
}

// Bytes in decimal units: "992.2 MB".
function formatBytes(bytes) {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value = value / 1000;
    unit += 1;
  }
  return (unit === 0 ? value : value.toFixed(1)) + ' ' + units[unit];
}
