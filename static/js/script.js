'use strict';
const main = document.getElementById('main');
const root = document.querySelector('[name=chatpd-api-base]').content + '/api/';
const tab = document.body.dataset.tab;
const params = new URLSearchParams(location.search);
const value = (key) => params.get(key) || '';
const page = Math.min(9999999, Math.max(1, parseInt(value('page'), 10) || 1));
const fmt = (n) => Number(n).toLocaleString('en-US');
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const enc = encodeURIComponent;
const nameLink = (n) => 'dataset.html?name=' + enc(n);
const isValid = (v) =>
  v && !['none', 'n/a', 'null', 'unknown'].includes(String(v).trim().toLowerCase());
const link = (url, text) =>
  /^https?:\/\/[^\s]+$/i.test(url || '')
    ? `<a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(text)} ↗</a>`
    : '';
const icon =
  '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';

async function api(path, options = {}) {
  const url = new URL(path, root);
  for (const [k, v] of Object.entries(options)) if (v !== '') url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(28000) });
  if (!res.ok)
    throw Error(
      res.status === 400
        ? 'Check the search terms and date range.'
        : res.status === 404
          ? 'This dataset could not be found.'
          : 'The search service is unavailable.',
    );
  return res.json();
}

function errorBox(e) {
  return (
    '<p class="empty" role="alert">' +
    esc(e.message) +
    ' <button onclick="location.reload()">Retry</button> <a href="./">Reset search</a></p>'
  );
}
function route(changes) {
  const p = new URLSearchParams(params);
  Object.entries(changes).forEach(([key, v]) => (v ? p.set(key, v) : p.delete(key)));
  return '?' + esc(p.toString());
}
function pagination(total) {
  if (!total)
    return (
      '<div class="empty">No results. Try a broader search or <a href="' +
      (tab === 'catalog' ? 'datasets.html' : './') +
      '">clear filters</a>.</div>'
    );
  const href = (n) => route({ page: n }) + '#results';
  return `<nav class="pages" aria-label="Results pages">${page > 1 ? '<a href="' + href(page - 1) + '">← Previous</a>' : '<span></span>'}
      <span>Page ${fmt(page)} of ${fmt(total)}</span>${page < total ? '<a href="' + href(page + 1) + '">Next →</a>' : '<span></span>'}</nav>`;
}
function select(key, label, choices, current = value(key)) {
  return (
    '<label>' +
    label +
    '<select name="' +
    key +
    '">' +
    choices
      .map(
        ([id, text]) =>
          '<option value="' +
          esc(id) +
          '" ' +
          (current === id ? 'selected' : '') +
          '>' +
          esc(text) +
          '</option>',
      )
      .join('') +
    '</select></label>'
  );
}
function bar(placeholder) {
  return `<div class="searchbar">${icon}<input aria-label="Search" type="search" name="q" placeholder="${placeholder}" value="${esc(value('q'))}" maxlength="512"><button class="primary">Search</button></div>`;
}
function metrics(items) {
  return (
    '<div class="metrics">' +
    items
      .map(
        ([label, n, desc]) => `<div title="${esc(desc)}"><b>${fmt(n)}</b><span>${label}</span></div>`,
      )
      .join('') +
    '</div>'
  );
}
function counts(m) {
  return metrics([
    ['Papers', m.total_papers, 'Distinct arXiv IDs'],
    ['Descriptions', m.total_records, 'All extracted records'],
    ['Matched datasets', m.total_datasets, 'Distinct resolved entities'],
    [
      'Paper–dataset pairs',
      m.paper_dataset_pairs,
      'Distinct links, including mentions and unknown relations',
    ],
  ]);
}
function row(r) {
  const name = r.dataset_entity;
  const id = r.arxiv_id;
  const relation = r.dataset_relation || 'unknown';
  const title = r.title || 'arXiv:' + id;
  const pill = relation === 'unknown' ? 'Unclassified' : relation;
  const fields = [
    ['Original name', r.dataset_name],
    ['Entity match', r.dataset_source || r.match_status],
    ['Task', r.task],
    ['Data type', r.data_type],
    ['Provider', r.dataset_provider],
    ['Scale', r.scale],
    ['Location', r.location],
    ['Citation', r.dataset_citation],
    ['Notes', r.other_info],
  ];
  return `<article class="record">
      <div class="meta"><span class="tag ${relation === 'used' ? 'used' : ''}">${esc(pill)}</span>
      ${name ? '<a class="entity" href="' + nameLink(name) + '">' + esc(name) + '</a>' : '<b>' + esc(r.dataset_name) + '</b><span>Unresolved</span>'}
      <a class="id" href="paper.html?id=${enc(id)}">arXiv:${esc(id)}</a></div>
      ${tab === 'paper' ? '' : '<h3><a href="paper.html?id=' + enc(id) + '">' + esc(title) + '</a></h3>'}
      ${tab !== 'paper' && name && name !== r.dataset_name ? '<div class="original">Reported as ' + esc(r.dataset_name) + '</div>' : ''}
      ${isValid(r.dataset_summary) ? '<p>' + esc(r.dataset_summary) + '</p>' : ''}
      <details><summary>Record details</summary>
      <dl>${fields
        .filter(([, v]) => isValid(v))
        .map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>')
        .join('')}</dl>
      ${link(r.dataset_url || r.homepage, 'Dataset source')} ${link('https://arxiv.org/abs/' + enc(id), 'arXiv')} <a href="${root}paper/${enc(id)}">Paper JSON ↗</a></details>
    </article>`;
}
function savePage(data) {
  const button = document.getElementById('save');
  if (!button) return;
  button.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    a.download = tab === 'paper' ? 'chatpd-' + value('id') + '.json' : 'chatpd-page-' + page + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
function list(d) {
  return (
    `<div class="row"><h2>${fmt(d.results_count)} descriptions</h2>
        ${d.results.length ? '<button id="save">↓ Page JSON</button>' : ''}</div>` +
    d.results.map(row).join('') +
    pagination(d.total_pages)
  );
}
function art() {
  // Two overlapping constellations echo the paper–dataset graph.
  let edges = '',
    nodes = '';
  const centers = [
    [110, 111],
    [269, 93],
    [206, 175],
  ];
  centers.forEach(([x, y], j) => {
    for (let i = 0; i < 24; i++) {
      const a = i * 2.4 + j,
        d = 17 + Math.sqrt(i) * 16;
      const u = (x + Math.cos(a) * d * 1.17).toFixed(1),
        v = (y + Math.sin(a) * d * 0.88).toFixed(1);
      edges += `<path d="M${u} ${v}L${x} ${y}"/>`;
      if (i % 4 === 0) edges += `<path d="M${u} ${v}L${centers[(j + 1) % 3].join(' ')}"/>`;
      nodes += `<circle cx="${u}" cy="${v}" r="${i % 7 === 2 ? 4.5 : 2.1}" fill="${j === 2 ? '#119484' : '#3657d5'}"/>`;
    }
    nodes += `<circle cx="${x}" cy="${y}" r="11" stroke="white" stroke-width="3" fill="${j === 2 ? '#119484' : '#2649d9'}"/>`;
  });
  return `<svg class="graph" aria-hidden="true" viewBox="0 0 390 260"><g stroke="#4965bc" stroke-width=".85" opacity=".3">${edges}</g>${nodes}</svg>`;
}

const relations = [
  ['', 'All relations'],
  ['used', 'Used'],
  ['introduced', 'Introduced'],
  ['mentioned', 'Mentioned'],
  ['unknown', 'Unclassified'],
];
const sort = [
  ['latest', 'Newest first'],
  ['earliest', 'Oldest first'],
];
function validMonth(k) {
  const raw = value(k);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw.slice(2).replace('-', '') : '';
}
function filters() {
  return `<aside id="filterbox"><div class="row"><h2>Filters</h2><button type="button" id="toggle" aria-expanded="false">Show filters</button><a href="./">Reset</a></div>
      ${select('relation', 'Relation', relations)}
      ${select('status', 'Entity match', [
        ['', 'All descriptions'],
        ['matched', 'Matched'],
        ['unmatched', 'Unmatched'],
        ['ambiguous', 'Ambiguous'],
        ['conflict', 'Conflicting'],
      ])}
      <div id="types"></div>
      <label>From<input name="from" type="month" min="2007-04" max="2099-12" value="${esc(value('from'))}"></label>
      <label>Through<input name="to" type="month" min="2007-04" max="2099-12" value="${esc(value('to'))}"></label>
      <button class="apply">Apply filters</button>
      <p class="note">Relations come from paper extracts. Unclassified records have no relation label. An entity match links a name to the catalog.</p>
    </aside>`;
}
function controls() {
  document.querySelectorAll('form').forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const p = new URLSearchParams();
      for (const [k, v] of new FormData(form)) if (v.trim()) p.set(k, v.trim());
      location.assign(location.pathname + '?' + p.toString() + '#results');
    };
    form
      .querySelectorAll('select[name=sort]')
      .forEach((s) => (s.onchange = () => form.requestSubmit()));
  });
}
function fieldOptions(filters) {
  document.getElementById('types').innerHTML = ['data_type', 'task']
    .map((k) => {
      const entries = filters['top_' + k + 's'].map((x) => [x[k], x[k]]);
      if (value(k) && !entries.some((e) => e[0] === value(k))) entries.unshift([value(k), value(k)]);
      return select(k, k === 'task' ? 'Task' : 'Data type', [['', 'All'], ...entries]);
    })
    .join('');
}
async function search() {
  const q = value('q').trim(),
    field = value('field');
  main.innerHTML = `<form><section class="hero">
      <div><span class="kicker">Paper–dataset network</span>
      <h1>Find the data <em>behind papers.</em></h1>
      ${bar('Paper, dataset or arXiv ID')}
      <div class="examples">Try <a href="?q=ImageNet#results">ImageNet</a><a href="?q=Gaia+DR3#results">Gaia DR3</a><a href="?q=GIFT-Eval#results">GIFT-Eval</a></div></div>${art()}</section>
      <div id="stats" aria-live="polite"></div>
      <div class="layout" id="results">${filters()}<section>
      <div class="toolbar">${select('field', 'Search in', [
        ['', 'All fields'],
        ['title', 'Paper title'],
        ['dataset_name', 'Dataset name'],
        ['dataset_entity', 'Matched dataset'],
        ['arxiv_id', 'arXiv ID'],
      ])}
      ${select('sort', 'Order', sort)}</div>
      <div id="hits" aria-live="polite">Loading records…</div></section></div></form>`;
  controls();
  const toggle = document.getElementById('toggle');
  toggle.onclick = () => {
    const open = document.getElementById('filterbox').classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Hide filters' : 'Show filters';
  };
  if (['relation', 'status', 'from', 'to', 'task', 'data_type'].some(value)) toggle.click();
  api('data-status')
    .then((m) => {
      document.getElementById('stats').innerHTML =
        counts(m) +
        `<div class="note">Snapshot ${esc(m.release)} · ${fmt(m.linked_papers)} papers linked to the catalog · ${fmt(m.used_pairs)} pairs labeled “used” · <a href="api.html#counts">How counts work</a></div>`;
    })
    .catch(() => {});
  api('filters')
    .then(fieldOptions)
    .catch(() => {});
  const id = q.replace(/^arxiv:\s*/i, '').replace(/v\d+$/, '');
  const byId = !field && /^\d{4}\.\d{4,5}$/.test(id);
  const conditions = ['data_type', 'task']
    .filter((k) => value(k))
    .map((k) => ({ field: k, value: value(k), match_mode: 'exact' }));
  const d = await api('query', {
    q: byId ? id : q,
    field: byId ? 'arxiv_id' : field || 'all',
    match_mode: byId ? 'exact' : field ? 'contains' : 'words',
    dataset_relation: value('relation'),
    match_status: value('status'),
    include_stats: false,
    page,
    per_page: 12,
    arxiv_from: validMonth('from'),
    arxiv_to: validMonth('to'),
    sort_by: value('sort') || 'latest',
    conditions: conditions.length ? JSON.stringify(conditions) : '',
  });
  document.getElementById('hits').innerHTML = list(d);
  savePage(d.results);
  if (location.hash === '#results')
    (document.getElementById('hits') || document.getElementById('results'))?.scrollIntoView();
}
async function catalog() {
  main.innerHTML = `<section class="sub"><span class="kicker">Entity index</span><h1>Datasets</h1>
      <form class="catalog">${bar('Find a dataset by name')}${select('sort', 'Sort by', [
        ['papers', 'Most papers'],
        ['used', 'Most used'],
        ['latest', 'Recently linked'],
        ['records', 'Most descriptions'],
      ])}</form></section>
      <div id="results" aria-live="polite">Loading datasets…</div>`;
  controls();
  const d = await api('datasets', {
    page,
    per_page: 24,
    search: value('q'),
    sort: value('sort') || 'papers',
  });
  document.getElementById('results').innerHTML =
    `<h2>${fmt(d.total_count)} matched datasets</h2>
      <div class="grid">${d.datasets
        .map(
          (r) => `<a class="card" href="${nameLink(r.dataset_entity)}">
        <strong>${esc(r.dataset_entity)} ↗</strong>
        <div>${fmt(r.paper_count)} papers <span>·</span> ${fmt(r.used_count)} labeled used</div></a>`,
        )
        .join('')}</div>` + pagination(d.total_pages);
  if (location.hash === '#results')
    (document.getElementById('hits') || document.getElementById('results'))?.scrollIntoView();
}
async function entity() {
  const name = value('name');
  if (!name) return location.replace('datasets.html');
  document.title = name + ' · ChatPD';
  main.innerHTML = `<section class="sub"><a href="datasets.html">← Dataset catalog</a>
      <h1>${esc(name)}</h1><div id="trend"></div><div id="related"></div></section>
      <form class="toolbar"><input type="hidden" name="name" value="${esc(name)}">
      ${select('relation', 'Relation', relations)}${select('sort', 'Order', sort)}<button class="apply">Apply</button></form>
      <div id="results" aria-live="polite">Loading records…</div>`;
  controls();
  const path = 'dataset/' + enc(name);
  api(path + '/trends')
    .then((d) => {
      const years = d.yearly_summary;
      const max = Math.max(...years.map((y) => y.paper_count));
      document.getElementById('trend').innerHTML =
        `<h2>Linked papers by year</h2><div class="bars">${years
          .map(
            (y) =>
              `<div><b>${fmt(y.paper_count)}</b><i style="height:${Math.max(2, (90 * y.paper_count) / max)}px"></i>${y.year}</div>`,
          )
          .join('')}</div>`;
    })
    .catch(() => {});
  api(path + '/related', { top_n: 6 })
    .then((d) => {
      if (d.related.length)
        document.getElementById('related').innerHTML =
          '<h2>In the same papers</h2><div class="examples">' +
          d.related
            .map(
              (r) => `<a href="${nameLink(r.entity)}">${esc(r.entity)} · ${fmt(r.co_usage_count)}</a>`,
            )
            .join('') +
          '</div>';
    })
    .catch(() => {});
  const d = await api('query', {
    field: 'dataset_entity',
    match_mode: 'exact',
    q: name,
    include_stats: false,
    sort_by: value('sort') || 'latest',
    dataset_relation: value('relation'),
    page,
    per_page: 12,
  });
  document.getElementById('results').innerHTML = list(d);
  savePage(d.results);
  if (location.hash === '#results')
    (document.getElementById('hits') || document.getElementById('results'))?.scrollIntoView();
}
async function paper() {
  const id = value('id');
  if (!/^\d{4}\.\d{4,5}$/.test(id)) throw Error('Enter an arXiv ID in Search.');
  const d = await api('paper/' + enc(id));
  if (!d.count) throw Error('No descriptions for this paper.');
  document.title = d.paper_title + ' · ChatPD';
  const names = d.summary.datasets;
  main.innerHTML =
    `<section class="sub">
      <a href="./">← Paper search</a>
      <h1 class="paperTitle">${esc(d.paper_title)}</h1>
      <div class="meta">${link('https://arxiv.org/abs/' + enc(id), 'arXiv:' + id)} <span>${fmt(names.length)} matched datasets</span></div>
      <div class="examples">${names.map((n) => '<a href="' + nameLink(n) + '">' + esc(n) + '</a>').join('')}</div>
      </section><div class="row"><h2>${fmt(d.count)} descriptions</h2><button id="save">↓ Paper JSON</button></div>` +
    d.records.map(row).join('');
  savePage(d);
}
function docs() {
  const endpoints = [
    [
      'Search descriptions',
      'query?match_mode=words&q=image+classification&include_stats=false',
      'All words must occur. For field-specific queries use contains, prefix or exact. Add arxiv_from and arxiv_to in YYMM format.',
    ],
    [
      'Filter relations',
      'query?q=Gaia+DR3&field=dataset_entity&match_mode=exact&dataset_relation=used',
      'Filter by dataset_relation (used, introduced, mentioned, unknown) or match_status (matched, unmatched, ambiguous, conflict).',
    ],
    [
      'Browse datasets',
      'datasets?sort=papers&per_page=20',
      'Sort by papers, used, records or latest. Filter names with search.',
    ],
    [
      'Explore a dataset',
      'dataset/SIMBAD/trends',
      'Use /related for co-occurring datasets. URL-encode entity names.',
    ],
    ['Look up a paper', 'paper/2301.12345', 'Supply a full arXiv ID without a version suffix.'],
    ['Check the snapshot', 'data-status', 'View counts, release date and covered months.'],
  ];
  main.innerHTML = `<section class="sub docs"><span class="kicker">Developer reference</span>
      <h1>ChatPD API</h1><p>Use HTTPS GET requests. Responses are JSON. Pages start at 1. The page size limit is 50 for records and 100 for datasets.</p>
      <a href="api-config.json">API schema ↗</a> · <a href="llms.txt">Agent guide ↗</a>
      ${endpoints
        .map(
          ([title, path, desc]) => `<article><h2>${title}</h2><p>${desc}</p>
      <a class="code" href="${esc(root + path)}">GET ${esc(root + path)} ↗</a></article>`,
        )
        .join('')}
      <article id="counts"><h2>How counts work</h2>
      <p>Each description records an extraction from a paper. Different names, links or relations may yield several descriptions. Papers count distinct arXiv IDs. Matched datasets count distinct catalog entities.</p>
      <p>Each paper–dataset pair counts once, including mentions and unclassified relations. A used pair has at least one extraction labeled used. These labels are model outputs and may contain errors. Verify claims against the original paper.</p>
      <p>Coverage varies by month and research area. Trends show linked papers in this snapshot and can include partial years.</p></article></section>`;
}
Promise.resolve()
  .then({ search, catalog, entity, paper, api: docs }[tab])
  .catch((e) => {
    (document.getElementById('hits') || document.getElementById('results') || main).innerHTML =
      errorBox(e);
  });
