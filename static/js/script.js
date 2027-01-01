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
// The live 511 service only serves description results. Keep grouped views
// available for the 514 service without issuing unsupported queries on 511.
const legacy = document.body.dataset.apiVersion === '511';
const nameLink = (n) => 'dataset.html?name=' + enc(n);
const isValid = (v) =>
  v && !['none', 'n/a', 'null', 'unknown'].includes(String(v).trim().toLowerCase());
const link = (url, text) =>
  /^https?:\/\/[^\s]+$/i.test(url || '')
    ? `<a target="_blank" rel="noopener noreferrer" ${text === 'Dataset source' ? 'data-source' : ''} href="${esc(url)}">${esc(text)} ↗</a>`
    : '';
const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  papers: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 12h8m-8 4h6"/>',
  datasets: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0"/>',
  descriptions: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 12h10M7 15h6"/>',
  links: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2"/>',
  stack: '<path d="m2 7 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5"/>',
  right: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6l-3 3m0-6v6h6"/>',
  chart: '<path d="M3 3v18h18M7 16l5-6 3 2 6-8"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  nodes: '<circle cx="12" cy="5" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="19" cy="18" r="3"/><path d="M10 8l-4 7m8-7 4 7M8 18h8"/>',
};
function glyph(key) {
  return `<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24">${paths[key]}</svg>`;
}
function badge() {
  return `<span class="symbol dataset-symbol">${glyph('stack')}</span>`;
}

async function api(path, options = {}) {
  const url = new URL(path, root);
  for (const [k, v] of Object.entries(options)) if (v !== '') url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(28000) });
  if (res.status === 429) throw Error('Please retry in ' + (Number(res.headers.get('Retry-After')) || 4) + ' seconds.');
  if (!res.ok)
    throw Error(
      res.status === 400
        ? 'Check the search terms and date range.'
        : res.status === 404
          ? (tab === 'paper' ? 'This paper could not be found.' : 'This dataset could not be found.')
          : 'The search service is unavailable.',
    );
  if (options.display) {
    if (!res.headers.get('content-type')?.startsWith('text/html'))
      throw Error('This view requires the updated search service.');
    return res.text();
  }
  return res.json();
}

function errorBox(e) {
  return (
    '<p class="empty" role="alert">' +
    esc(e.message) +
    ' <button onclick="location.reload()">Retry</button> <a href="search.html">Reset search</a></p>'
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
      (tab === 'catalog' ? 'datasets.html' : tab === 'entity' ? nameLink(value('name')) : 'search.html') +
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
function bar(placeholder, scope = '') {
  return `<div class="searchbar">${glyph('search')}<input aria-label="Search" type="search" name="q"
    placeholder="${placeholder}" value="${esc(value('q'))}" maxlength="512">${scope}
    <button class="primary" aria-label="Search"><span>Search</span>${glyph('right')}</button></div>`;
}
function metrics(items) {
  const icons = ['papers', 'descriptions', 'datasets', 'links'];
  return '<div class="metrics">' + items.map(([label, n, desc], i) =>
    `<div title="${esc(desc)}"><span class="symbol hue-${i}">${glyph(icons[i])}</span>
      <div><b>${fmt(n)}</b><span>${label}</span></div></div>`).join('') + '</div>';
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
  const id = chatpdPaperId(r.arxiv_id);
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
      ${name && name !== r.dataset_name && isValid(r.dataset_name) ? '<div class="original">Reported as ' + esc(r.dataset_name) + '</div>' : ''}
      ${isValid(r.dataset_summary) ? '<p>' + esc(r.dataset_summary) + '</p>' : ''}
      ${[r.task, r.data_type].some(isValid) ? `<div class="fact-line">${[r.task, r.data_type]
        .filter(isValid).map(t => '<span>' + esc(t) + '</span>').join('')}</div>` : ''}
      <details><summary>Record details</summary>
      <dl>${fields
        .filter(([, v]) => isValid(v))
        .map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>')
        .join('')}</dl>
      ${link(r.dataset_url || r.homepage, 'Dataset source')} ${link('https://arxiv.org/abs/' + id, 'arXiv')}</details>
    </article>`;
}
const views = legacy ? [['descriptions', 'Descriptions']] : [
  ['datasets', 'Datasets'],
  ['papers', 'Papers'],
  ['descriptions', 'Descriptions'],
];
const ranking = [
  ['papers', 'Most papers'],
  ['used', 'Most used'],
  ['latest', 'Recently linked'],
];

function viewPicker(active, choices) {
  return `<nav class="view-picker" aria-label="Result view">${choices.map(([key, text]) =>
    `<a href="${route({view: key, page: '', sort: ''})}#results" ${key === active ? 'aria-current="page"' : ''}>${glyph(key)}${text}</a>`
  ).join('')}</nav><input type="hidden" name="view" value="${active}">`;
}

function countResults(total) {
  if ((tab === 'search' || tab === 'catalog') && page === 1 && value('q').trim()) {
    if (Number(total) === 0) window.chatpdCount?.('search', 'empty');
    else if (Number(total) > 0) window.chatpdCount?.('search');
  }
}
async function results(view, options) {
  const hits = document.getElementById('hits');
  if (view === 'descriptions') {
    const d = await api('query', options);
    countResults(d.results_count);
    hits.innerHTML = `<h2>${fmt(d.results_count)} description${d.results_count === 1 ? '' : 's'}</h2>` +
      d.results.map(row).join('') + pagination(Math.min(d.total_pages, tab === 'entity' ? 2000 : 100)) +
      (tab !== 'entity' && d.total_pages > 100 ? '<p>Showing the first 100 pages. Refine your search to see more.</p>' : '');
  } else {
    const html = await api('query', {
      ...options, display: view, ranking: options.sort_by, sort_by: 'latest',
    });
    hits.innerHTML = html;
    hits.querySelectorAll('.dataset-row').forEach((row) => {
      const focus = row.querySelector('strong').textContent;
      row.firstElementChild.insertAdjacentHTML('afterbegin', badge());
      row.lastElementChild.insertAdjacentHTML('afterbegin', glyph('calendar'));
      for (const a of row.querySelectorAll('.paper-count, .usage')) {
        if (a.textContent.trim().startsWith('0 ')) continue;
        const url = new URL(location.href);
        url.searchParams.delete('sort');
        url.searchParams.delete('page');
        url.searchParams.set('view', 'papers');
        url.searchParams.set('focus', focus);
        if (a.classList.contains('usage')) url.searchParams.set('relation', 'used');
        url.hash = 'results';
        a.href = url;
      }
    });
    const pages = Number(hits.querySelector('[data-pages]').dataset.pages);
    countResults(pages);
    hits.insertAdjacentHTML('beforeend', pagination(pages));
  }
  if (location.hash === '#results') document.getElementById('results').scrollIntoView();
}

const networkPins = [{"name":"GSM8K","x":55.83,"y":54.5,"color":"#008d78"},{"name":"MS COCO","x":26.58,"y":43.88,"color":"#276ad7"},{"name":"KITTI","x":81,"y":33.13,"color":"#cb6922"},{"name":"LibriSpeech","x":29.08,"y":80.5,"color":"#8651c4"},{"name":"CIFAR-10","x":14.75,"y":30.13,"color":"#d6386f"},{"name":"SST-2","x":73.33,"y":74.88,"color":"#007da7"}];
function art() {
  return `<div class="network-intro">
    <div class="network-mini">
      <a class="preview-map" href="index.html" aria-label="Open the dataset network"><img src="static/network.svg?v=531" width="1200" height="800" alt=""></a>
      ${networkPins.map(({name,x,y,color})=>`<a class="pin" style="left:${x}%;top:${y}%;--pin:${color}" href="index.html#dataset=${enc(name)}" title="See datasets appearing with ${esc(name)}"><i></i>${esc(name)}</a>`).join('')}
    </div>
    <a href="index.html" class="network-link">${glyph('nodes')} <span>Explore <span class="qualifier">dataset </span>network</span> ${glyph('right')}</a>
  </div>`;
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
const filterKeys = ['relation', 'status', 'data_type', 'task', 'from', 'to'];
const filterIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 6h4m5 0h9M3 12h10m5 0h3M3 18h4m5 0h9"/>
  <circle cx="9.5" cy="6" r="2.4"/><circle cx="15.5" cy="12" r="2.4"/><circle cx="9.5" cy="18" r="2.4"/></svg>`;

function monthField(key, label) {
  return `<label class="month-field">
    <input aria-label="${label} month" name="${key}" type="month" min="2005-01" max="2099-12"
      pattern="20[0-9]{2}-(0[1-9]|1[0-2])" placeholder="YYYY-MM" value="${esc(value(key))}">
    <span aria-hidden="true"></span></label>`;
}

function filters() {
  const chips = filterKeys.filter(k => value(k) && k !== 'from' && k !== 'to').map(k =>
    [value(k), { [k]: '', page: '' }]);
  if (value('from') || value('to'))
    chips.push([(value('from') || 'Start') + ' – ' + (value('to') || 'End'), {from: '', to: '', page: ''}]);
  const active = chips.length;
  const reset = route(Object.fromEntries([...filterKeys, 'page'].map(k => [k, ''])));
  return `<aside id="filterbox" aria-label="Search filters">
    <div class="filter-header">
      <h2>${filterIcon} Filters${active ? `<span class="filter-count">${active}</span>` : ''}</h2>
      <button type="button" id="toggle" aria-controls="filter-fields" aria-expanded="false">Show filters</button>
      <a href="${reset}#results" aria-label="Reset filters">${glyph("reset")}Reset</a>
    </div>
    ${active ? `<div class="filter-chips">${chips.map(([label, changes]) =>
      `<a aria-label="Remove ${esc(label)} filter" href="${route(changes)}#results">${esc(label)} ×</a>`
    ).join('')}</div>` : ''}
    <div id="filter-fields">
      ${select('relation', 'Relation', relations)}
      ${select('status', 'Entity match', [
        ['', 'Any status'], ['matched', 'Matched'], ['unmatched', 'Unmatched'],
        ['ambiguous', 'Ambiguous'], ['conflict', 'Conflicting'],
      ])}
      <div id="types"></div>
      <fieldset class="month-group">
        <legend>arXiv date</legend>
        <div class="month-pair">${monthField('from', 'From')}<span aria-hidden="true">–</span>${monthField('to', 'Through')}</div>
        <div id="periods" hidden>${[1, 3, 5].map(y =>
          `<button type="button" data-years="${y}" aria-pressed="false">${y} year${y > 1 ? 's' : ''}</button>`
        ).join('')}</div>
        <div id="coverage"></div>
      </fieldset>
      <button class="apply primary">Apply filters</button>
      <details class="filter-help"><summary>About these filters</summary>
        Relations are model labels. Entity match tells you whether a name links to the catalog.
        Date ranges include both months. Shortcuts end at the last month in the snapshot.
      </details>
    </div>
  </aside>`;
}

function setupFilters() {
  const panel = document.getElementById('filterbox');
  const toggle = document.getElementById('toggle');
  toggle.onclick = () => {
    const open = panel.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Hide filters' : 'Show filters';
  };
  const {from, to} = panel.closest('form').elements;
  const presets = [...panel.querySelectorAll('[data-years]')];
  function refresh() {
    for (const el of [from, to]) {
      el.nextElementSibling.textContent = el.value || (el === from ? 'From' : 'To');
    }
    to.setCustomValidity(from.value && to.value && from.value > to.value
      ? 'Choose an end month on or after the start month.' : '');
    presets.forEach(b => b.setAttribute('aria-pressed', from.value === b.dataset.start && to.value === to.max));
    panel.querySelectorAll('select, .month-field input').forEach(el =>
      el.classList.toggle('chosen', Boolean(el.value)));
  }
  for (const el of [from, to]) {
    if (el.type !== 'month') el.parentElement.classList.add('text-month');
    el.addEventListener('click', () => {
      if (el.type === 'month' && el.showPicker) {
        try { el.showPicker(); } catch { /* Native controls still work. */ }
      }
    });
  }
  panel.addEventListener('invalid', () => {
    if (!panel.classList.contains('open')) toggle.click();
  }, true);
  panel.addEventListener('input', refresh);
  refresh();
  function setCoverage(range) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isInteger)) return;
    const month = n => `${2000 + Math.floor(n / 100)}-${String(n % 100).padStart(2, '0')}`;
    const [first, last] = range.map(month);
    for (const el of [from, to]) {
      el.min = first;
      el.max = last;
    }
    document.getElementById('coverage').textContent = `Coverage · ${first} – ${last}`;
    const periods = document.getElementById('periods');
    for (const button of presets) {
      const start = new Date(last + '-01T00:00:00Z');
      start.setUTCMonth(start.getUTCMonth() - 12 * Number(button.dataset.years) + 1);
      button.dataset.start = start.toISOString().slice(0, 7);
      button.hidden = button.dataset.start < first;
      button.onclick = () => {
        const clear = button.getAttribute('aria-pressed') === 'true';
        from.value = clear ? '' : button.dataset.start;
        to.value = clear ? '' : last;
        refresh();
      };
    }
    periods.hidden = presets.every(b => b.hidden);
    refresh();
  }
  return { setCoverage, refresh };
}
function controls() {
  document.querySelectorAll('form').forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const p = new URLSearchParams();
      for (const [k, v] of new FormData(form)) if (v.trim()) p.set(k, v.trim());
      if (p.get('view') === 'datasets' && p.get('status') && p.get('status') !== 'matched') {
        p.set('view', 'descriptions');
        p.delete('sort');
      }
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
      const label = k === 'task' ? 'Task' : 'Data type';
      return select(k, label, [['', 'All ' + label.toLowerCase() + 's'], ...entries]);
    })
    .join('');
}
async function search() {
  const q = value('q').trim(), field = value('field');
  const id = chatpdPaperId(q);
  const byId = id && (!field || field === 'arxiv_id');
  const unresolved = value('status') && value('status') !== 'matched';
  const selected = views.find(([k]) => k === value('view'));
  const view = selected ? selected[0] : unresolved || legacy || byId ? 'descriptions' : 'datasets';
  const orders = view === 'datasets' ? ranking : sort;
  const order = orders.find(([k]) => k === value('sort'))?.[0] || orders[0][0];
  const scope = select('field', 'Search in', [
    ['', 'All fields'], ['title', 'Paper title'], ['dataset_name', 'Dataset name'],
    ['dataset_entity', 'Matched dataset'], ['arxiv_id', 'arXiv ID'],
  ]);
  main.innerHTML = `<form><section class="hero">
      <div class="hero-content"><span class="kicker">${glyph('nodes')} Paper–dataset network</span>
      <h1>Find the data <em>behind papers.</em></h1>
      ${bar('Paper, dataset or arXiv ID', scope)}
      <div class="examples">Try <a href="?q=ImageNet#results">ImageNet</a><a href="?q=Gaia+DR3#results">Gaia DR3</a><a href="?q=GIFT-Eval#results">GIFT-Eval</a></div></div>${art()}</section>
      <div id="stats" aria-live="polite"></div>
      <div class="layout" id="results">${filters()}<section class="results-pane">
      <div class="result-head">${viewPicker(view, views)}
        <div class="toolbar">${select('sort', 'Sort by', orders, order)}</div>
      </div>
      ${value('focus') ? `<input type="hidden" name="focus" value="${esc(value('focus'))}">
        <p class="task-filter">Dataset · <a href="${nameLink(value('focus'))}">${esc(value('focus'))}</a>
        <a href="${route({focus:'', page:''})}#results">Clear dataset ×</a></p>` : ''}
      <div id="hits" aria-live="polite">Loading records…</div></section></div></form>`;
  controls();
  fieldOptions({top_tasks: [], top_data_types: []});
  const panel = setupFilters();
  const narrow = matchMedia('(max-width: 410px)');
  const searchBox = document.querySelector('.hero input[name=q]');
  const setHint = () => { searchBox.placeholder = narrow.matches ? 'Paper or dataset' : 'Paper, dataset or arXiv ID'; };
  setHint();
  narrow.addEventListener('change', setHint);
  document.querySelector('select[name=field]').addEventListener('change', e => {
    if (q) e.target.form.requestSubmit();
  });
  api('data-status')
    .then((m) => {
      panel.setCoverage(m.month_range);
      document.getElementById('stats').innerHTML =
        counts(m) +
        `<details id="counts"><summary>Snapshot ${esc(m.release)} · About these counts</summary>
          ${fmt(m.linked_papers)} papers link to catalog datasets. Of all paper–dataset pairs, ${fmt(m.used_pairs)} are labeled used.
          Papers count distinct arXiv IDs. Pairs include mentions. Check model labels against the original paper.</details>`;
    })
    .catch(() => {});
  api('filters')
    .then((data) => {
      fieldOptions(data);
      panel.refresh();
    })
    .catch(() => {});
  const conditions = ['data_type', 'task']
    .filter((k) => value(k))
    .map((k) => ({ field: k, value: value(k), match_mode: 'exact' }));
  if (value('focus'))
    conditions.push({field: 'dataset_entity', value: value('focus'), match_mode: 'exact'});
  await results(view, {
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
    sort_by: order,
    conditions: conditions.length ? JSON.stringify(conditions) : '',
  });
}
async function catalog() {
  main.innerHTML = `<section class="sub catalog-hero"><div><span class="kicker">${glyph('stack')} Dataset catalog</span>
      <h1>Explore <em>datasets.</em></h1>
      <form class="catalog">${bar('Dataset name')}${select('sort', 'Sort by', [
        ['papers', 'Most papers'],
        ['used', 'Most used'],
        ['latest', 'Recently linked'],
        ['records', 'Most descriptions'],
      ])}</form></div>${art()}</section>
      <div id="results" aria-live="polite">Loading datasets…</div>`;
  controls();
  const d = await api('datasets', {
    page,
    per_page: 24,
    search: value('q'),
    sort: value('sort') || 'papers',
  });
  countResults(d.total_count);
  document.getElementById('results').innerHTML =
    `<h2>${fmt(d.total_count)} matched dataset${d.total_count === 1 ? '' : 's'}</h2>
      <div class="grid">${d.datasets
        .map(
          (r) => `<a class="card" href="${nameLink(r.dataset_entity)}">
        <div class="card-head">${badge()}<strong>${esc(r.dataset_entity)}</strong>${glyph('right')}</div>
        <div class="card-data"><span><b>${fmt(r.paper_count)}</b> ${r.paper_count === 1 ? 'paper' : 'papers'}</span>
        <span><b>${fmt(r.used_count)}</b> labeled used</span></div></a>`,
        )
        .join('')}</div>` + pagination(d.total_pages);
  if (location.hash === '#results')
    (document.getElementById('hits') || document.getElementById('results'))?.scrollIntoView();
}
// The 511 API returns the two overview panels separately as JSON.
async function datasetOverview(name) {
  const path = 'dataset/' + enc(name);
  if (!legacy) return api(path, {display: 'profile'});
  const [trend, related] = await Promise.allSettled([
    api(path + '/trends'), api(path + '/related', {top_n: 8}),
  ]);
  const years = trend.value?.yearly_summary || [];
  const others = related.value?.related || [];
  const max = Math.max(1, ...years.map(y => y.paper_count));
  const chart = years.length ? `<section class="timeline"><h2>Linked papers by year</h2><div class="bars">${years.map(y =>
    `<div><b>${fmt(y.paper_count)}</b><i style="height:${Math.max(2, 90*y.paper_count/max)}px"></i>${esc(y.year)}</div>`
  ).join('')}</div></section>` : '';
  const peers = others.length ? `<section class="summary"><h2>In the same papers</h2><div class="examples">${others.map(r =>
    `<a href="${nameLink(r.entity)}">${esc(r.entity)} · ${fmt(r.co_usage_count)}</a>`
  ).join('')}</div></section>` : '';
  return chart || peers ? `<div class="profile">${chart}${peers}</div>` : '';
}
async function entity() {
  const name = value('name');
  if (!name) return location.replace('datasets.html');
  document.title = name + ' · ChatPD';
  const view = legacy || value('view') === 'descriptions' ? 'descriptions' : 'papers';
  const task = value('task');
  const relation = value('relation');
  const order = value('sort') === 'earliest' ? 'earliest' : 'latest';
  main.innerHTML = `<section class="sub"><div class="profile-links"><a href="datasets.html">← Dataset catalog</a>
      <a href="index.html#dataset=${enc(name)}">${glyph('nodes')} View in Network</a></div>
      <h1 class="entity-title">${badge()}<span>${esc(name)}</span></h1><div id="profile" aria-live="polite">Loading dataset overview…</div></section>
      <form id="results">
        <input type="hidden" name="name" value="${esc(name)}">
        <div id="evidence" class="evidence">
          ${viewPicker(view, legacy ? views : views.slice(1))}
          <div class="toolbar">${select('relation', 'Relation', relations)}
          ${select('sort', 'Order', sort, order)}<button class="apply">Apply</button></div>
        </div>
        ${task ? `<input type="hidden" name="task" value="${esc(task)}">
          <p class="task-filter">Task · ${esc(task)} <a href="${route({task:'',page:''})}#results">Clear task ×</a></p>` : ''}
        <div id="hits" aria-live="polite">Loading results…</div>
      </form>`;
  controls();
  const profile = document.getElementById('profile');
  const overview = datasetOverview(name)
    .then((html) => {
      profile.innerHTML = html;
      profile.querySelectorAll('h2').forEach((h,i) =>
        h.insertAdjacentHTML('afterbegin', glyph((legacy ? ['chart','links'] : ['chart','descriptions','links'])[i])));
      const bars = profile.querySelector('.bars');
      if (bars) {
        const alignYears = () => {
          const visible = Math.max(1, Math.floor((bars.clientWidth + 8) / 44));
          bars.style.setProperty('--year-width', ((bars.clientWidth + 8) / visible - 8) + 'px');
          bars.scrollLeft = bars.scrollWidth;
        };
        alignYears();
        new ResizeObserver(alignYears).observe(bars);
      }
      profile.querySelectorAll('[data-relation]').forEach((a) => {
        if (a.dataset.relation === relation && !task) a.setAttribute('aria-current', 'true');
      });
    })
    .catch((e) => { profile.innerHTML = errorBox(e); });
  await Promise.all([overview, results(view, {
    field: 'dataset_entity', match_mode: 'exact', q: name, include_stats: false,
    sort_by: order, dataset_relation: relation, page, per_page: 12,
    conditions: task ? JSON.stringify([{field:'task', value:task, match_mode:'exact'}]) : '',
  })]);
  if (['#results', '#evidence'].includes(location.hash))
    document.getElementById('results').scrollIntoView();
}
async function paper() {
  const id = chatpdPaperId(value('id'));
  if (!id) throw Error('Enter an arXiv ID in Search.');
  const d = await api('paper/' + id);
  if (!d.count) throw Error('No descriptions for this paper.');
  document.title = d.paper_title + ' · ChatPD';
  const names = d.summary.datasets;
  main.innerHTML =
    `<section class="sub paper-hero">
      <a href="search.html">← Paper search</a>
      <h1 class="paperTitle">${esc(d.paper_title)}</h1>
      <div class="meta">${link('https://arxiv.org/abs/' + id, 'arXiv:' + id)} <span>${fmt(names.length)} matched dataset${names.length === 1 ? '' : 's'}</span></div>
      <div class="examples">${names.map((n) => '<a href="' + nameLink(n) + '">' + esc(n) + '</a>').join('')}</div>
      </section><div class="row"><h2>${fmt(d.count)} description${d.count === 1 ? '' : 's'}</h2></div>` +
    '<div class="paper-list">' + d.records.map(row).join('') + '</div>';
}
Promise.resolve()
  .then({ search, catalog, entity, paper }[tab])
  .catch((e) => {
    (document.getElementById('hits') || document.getElementById('results') || main).innerHTML =
      errorBox(e);
  });
