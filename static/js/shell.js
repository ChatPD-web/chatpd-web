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
