// Return only a canonical, version-free archive/number or YYMM.number.
// Slashes separate path segments on arXiv and in the paper API. Encode the
// entire ID only when it is a parameter in a ChatPD page or API query.
function chatpdPaperId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim().toLowerCase()
    .replace(/^arxiv:\s*/, '')
    .replace(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/([^?#]+)(?:[?#].*)?$/, '$1')
    .replace(/\.pdf$/, '').replace(/v[1-9]\d*$/, '');
  const modern = /^(\d{2}(?:0[1-9]|1[0-2]))\.(\d{4,5})$/.exec(id);
  if (modern) {
    const [, month, number] = modern;
    return month >= '0704' && number.length === (month < '1501' ? 4 : 5) && Number(number) ? id : '';
  }
  const legacy = /^([a-z]+(?:-[a-z]+)*)(?:\.[a-z-]+)?\/(\d{2}(?:0[1-9]|1[0-2]))(\d{3})$/.exec(id);
  if (!legacy) return '';
  const [, archive, month, number] = legacy;
  return (month >= '9108' || month <= '0703') && Number(number) ? archive + '/' + month + number : '';
}

function chatpdPaperYear(id) {
  const start = id.indexOf('/') + 1;
  const year = Number(id.slice(start, start + 2));
  return (start && year >= 91 ? 1900 : 2000) + year;
}

// Shared navigation and preference for all ChatPD views.
(() => {
  const tab = document.body.dataset.tab;
  const selected = {entity: 'catalog', paper: 'search'}[tab] || tab;
  const nav = [
    ['network', 'index.html', 'Network'],
    ['search', 'search.html', 'Search'],
    ['catalog', 'datasets.html', 'Datasets'],
  ];
  const header = document.querySelector('.site-header');
  header.insertAdjacentHTML('afterbegin', `
    <a class="site-brand" href="index.html" aria-label="ChatPD home"><img src="static/mark.svg" width="32" height="32" alt="">ChatPD</a>
    <nav class="site-nav" aria-label="Main navigation">${nav.map(([id, url, label]) =>
      `<a href="${url}" ${id === selected ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`);
  header.insertAdjacentHTML('beforeend', `
    <div class="site-actions">
      <a class="publication" href="https://doi.org/10.1145/3711896.3737202" target="_blank" rel="noopener">KDD 2025 paper
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg></a>
      <button type="button" id="theme"></button>
    </div>`);
  const toggle = document.getElementById('theme');
  const key = 'chatpd.atlas.theme';
  const initial = new URLSearchParams(location.hash.slice(1)).get('theme');
  const current = () => {
    try { return localStorage.getItem(key) === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  };
  function apply(theme) {
    const light = theme === 'light';
    document.documentElement.dataset.theme = theme;
    document.body.classList.toggle('light', light);
    toggle.title = 'Switch to ' + (light ? 'dark' : 'light') + ' mode';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (light
      ? '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>'
      : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>') + '</svg>';
    window.dispatchEvent(new Event('chatpd-theme'));
  }
  apply(['dark', 'light'].includes(initial) ? initial : current());
  toggle.onclick = () => {
    const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    if (initial) {
      const url = new URL(location.href);
      const hash = new URLSearchParams(url.hash.slice(1));
      hash.delete('theme');
      url.hash = hash.toString();
      try { history.replaceState(null, '', url); } catch {}
    }
    try { localStorage.setItem(key, theme); } catch {}
    apply(theme);
  };
  window.addEventListener('storage', e => { if (e.key === key) apply(current()); });
  window.addEventListener('pageshow', e => {
    if (e.persisted && !location.hash.includes('theme=')) apply(current());
  });
})();

// Optional production counters. Send fixed event names and public node IDs only.
(() => {
  const opt = 'chatpd.noCounts', dayKey = 'chatpd.lastDay', idle = 'chatpd.idle';
  const blocked = () => navigator.globalPrivacyControl || navigator.doNotTrack === '1' ||
    window.doNotTrack === '1' || navigator.webdriver || /bot|spider|crawl|preview/i.test(navigator.userAgent);
  let queue = [], timer = 0;
  function enabled() {
    try { return !blocked() && localStorage.getItem(opt) !== '1'; }
    catch { return false; }
  }
  function sync() {
    if (!enabled()) {
      queue = [];
      try { localStorage.removeItem(dayKey); sessionStorage.removeItem(idle); } catch {}
    }
    document.querySelectorAll('[data-count-setting]').forEach(button => {
      button.disabled = !!blocked();
      button.textContent = blocked() ? 'Anonymous counts disabled by browser' :
        enabled() ? 'Turn off anonymous counts' : 'Enable counts on next page';
      button.onclick = () => {
        try { localStorage.setItem(opt, enabled() ? '1' : '0'); sync(); }
        catch { button.textContent = 'Counts off · storage unavailable'; }
      };
    });
  }
  document.addEventListener('DOMContentLoaded', sync);
  window.addEventListener('storage', e => { if (e.key === opt) sync(); });
  if (location.origin !== 'https://chatpd-web.github.io' ||
      !location.pathname.startsWith('/chatpd-web/') || !enabled()) return;
  function source() {
    let h = '';
    try { h = new URL(document.referrer).hostname; } catch {}
    if (!h || h === location.hostname) return 'direct';
    if (/(^|\.)(arxiv\.org|acm\.org|semanticscholar\.org|doi\.org|openreview\.net)$/.test(h) ||
        h.startsWith('scholar.google.')) return 'academic';
    if (/(^|\.)github\.com$/.test(h)) return 'github';
    if (/(^|\.)(google\.[a-z.]+|bing\.com|baidu\.com|duckduckgo\.com)$/.test(h)) return 'search';
    return 'other';
  }
  function flush() {
    clearTimeout(timer); timer = 0;
    const body = queue.join(',');
    queue = [];
    if (!body || !enabled()) return;
    try {
      fetch('https://testweb.241814.xyz/chatpd/api/count', {
        method: 'POST', body, credentials: 'omit', referrerPolicy: 'no-referrer',
        keepalive: true, cache: 'no-store', redirect: 'error', priority: 'low',
      }).catch(() => {});
    } catch {}
  }
  function count(...events) {
    if (!enabled()) return;
    try {
      const now = Date.now(), day = Math.floor((now + 28800000) / 86400000);
      const last = Number(localStorage.getItem(dayKey)), at = Number(sessionStorage.getItem(idle));
      if (last !== day) {
        events.push('browser');
        if (last > 0 && day > last && day - last <= 30) events.push('returning');
        localStorage.setItem(dayKey, String(day));
      }
      if (!at || now - at >= 1800000) events.push('visit', 'ref_' + source());
      sessionStorage.setItem(idle, String(now));
      if (queue.length + events.length > 16) flush();
      queue.push(...events);
      if (!timer) timer = setTimeout(flush, 1800);
    } catch {}
  }
  window.chatpdCount = count;
  function view() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', view);
    count('view_' + document.body.dataset.tab);
  }
  document.addEventListener('visibilitychange', view);
  view();
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush);
  function outbound(e) {
    if (!e.isTrusted || (e.type === 'auxclick' && e.button !== 1)) return;
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    if (a.hasAttribute('data-source')) count('source');
    else if (a.hostname === 'arxiv.org') count('arxiv');
  }
  document.addEventListener('click', outbound, true);
  document.addEventListener('auxclick', outbound, true);
})();
