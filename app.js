(function () {
  'use strict';

  const DATA_URL = 'data/repos.json';

  const els = {
    orgLink: document.getElementById('org-link'),
    generated: document.getElementById('generated'),
    summary: document.getElementById('summary'),
    statRepos: document.getElementById('stat-repos'),
    statIssues: document.getElementById('stat-issues'),
    statPrs: document.getElementById('stat-prs'),
    toolbar: document.getElementById('toolbar'),
    filter: document.getElementById('filter'),
    count: document.getElementById('count'),
    grid: document.getElementById('cards'),
    sortButtons: Array.from(document.querySelectorAll('.sort button[data-key]')),
    message: document.getElementById('message'),
  };

  const state = {
    repos: [],
    sortKey: 'openIssuesUnlinked',
    sortDir: 'desc',
    filter: '',
    generatedAt: null,
  };

  const numberFmt = new Intl.NumberFormat();
  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const dateTimeFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const relativeFmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

  // Age past which the snapshot is flagged as lagging behind GitHub.
  const STALE_AFTER_MS = 6 * 60 * 60 * 1000;
  const AGE_RECHECK_MS = 60 * 1000;

  const AGE_UNITS = [['second', 1000], ['minute', 60000], ['hour', 3600000], ['day', 86400000]];

  function relativeAge(date) {
    const delta = date.getTime() - Date.now();
    const magnitude = Math.abs(delta);
    let unit = 'second';
    let size = 1000;
    for (const [u, s] of AGE_UNITS) if (magnitude >= s) { unit = u; size = s; }
    return relativeFmt.format(Math.round(delta / size), unit);
  }

  function showMessage(html, isError) {
    els.message.innerHTML = html;
    els.message.classList.toggle('error', Boolean(isError));
    els.message.hidden = false;
    if (isError) els.message.setAttribute('role', 'alert');
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'text') node.textContent = v;
        else if (k === 'class') node.className = v;
        else node.setAttribute(k, v);
      }
    }
    if (children) for (const c of children) if (c) node.append(c);
    return node;
  }

  function compare(a, b, key) {
    const av = a[key];
    const bv = b[key];
    if (typeof av === 'number' && typeof bv === 'number') return av - bv;
    return String(av).localeCompare(String(bv), undefined, { sensitivity: 'base' });
  }

  function visibleRepos() {
    const q = state.filter.trim().toLowerCase();
    const list = q ? state.repos.filter((r) => r.name.toLowerCase().includes(q)) : state.repos.slice();
    const dir = state.sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const primary = compare(a, b, state.sortKey) * dir;
      return primary !== 0 ? primary : compare(a, b, 'name');
    });
    return list;
  }

  function metric(key, label, value, opts) {
    const o = opts || {};
    const text = numberFmt.format(value);
    const content = o.href ? el('a', { href: o.href, rel: 'noopener', 'aria-label': o.ariaLabel }, [text]) : text;
    return el('div', { class: 'metric' + (state.sortKey === key ? ' active' : '') }, [
      el('dt', { text: label, title: o.labelTitle }),
      el('dd', { class: value === 0 ? 'zero' : null, title: o.title }, [content]),
    ]);
  }

  // Bot authors excluded from the issue and pull-request counts, mirroring
  // EXCLUDED_BOT_AUTHORS in scripts/fetch-repos.sh.
  const EXCLUDED_BOT_AUTHORS = ['app/renovate', 'app/dependabot'];

  const WITHOUT_BOTS = EXCLUDED_BOT_AUTHORS.map((a) => `-author:${a}`);

  // GitHub issue search showing only open issues with no linked pull request.
  const UNLINKED_ISSUES_QUERY = encodeURIComponent(
    ['is:issue', 'is:open', '-linked:pr', ...WITHOUT_BOTS].join(' ')
  );

  // GitHub pull-request search showing only open pull requests from humans.
  const OPEN_PRS_QUERY = encodeURIComponent(['is:pr', 'is:open', ...WITHOUT_BOTS].join(' '));

  function renderCard(repo) {
    const pushed = repo.pushedAt ? new Date(repo.pushedAt) : null;

    return el('li', { class: 'card' }, [
      el('h2', { class: 'card-title' }, [
        el('a', { href: repo.url, rel: 'noopener', text: repo.name }),
        repo.isArchived && el('span', { class: 'badge', text: 'archived' }),
        repo.isFork && el('span', { class: 'badge', text: 'fork' }),
      ]),
      repo.description && el('p', { class: 'desc', text: repo.description, title: repo.description }),
      el('dl', { class: 'metrics' }, [
        metric('openIssuesUnlinked', 'Issues', repo.openIssuesUnlinked, {
          href: `${repo.url}/issues?q=${UNLINKED_ISSUES_QUERY}`,
          ariaLabel: `${repo.openIssuesUnlinked} open issues without a linked pull request in ${repo.name}`,
          title: `${repo.openIssuesUnlinked} of ${repo.openIssues} open issues have no linked pull request and no bot author`,
          labelTitle: 'Open issues without a linked pull request, bot-authored ones aside',
        }),
        metric('openPullRequestsNonBot', 'Open PRs', repo.openPullRequestsNonBot, {
          href: `${repo.url}/pulls?q=${OPEN_PRS_QUERY}`,
          ariaLabel: `${repo.openPullRequestsNonBot} open pull requests without a bot author in ${repo.name}`,
          title: `${repo.openPullRequestsNonBot} of ${repo.openPullRequests} open pull requests have no bot author`,
          labelTitle: 'Open pull requests, bot-authored ones aside',
        }),
        metric('stars', 'Stars', repo.stars),
      ]),
      el('p', { class: 'card-foot' + (state.sortKey === 'pushedAt' ? ' active' : '') }, [
        'Last push ',
        pushed ? el('time', { datetime: repo.pushedAt, title: dateTimeFmt.format(pushed), text: dateFmt.format(pushed) }) : '–',
      ]),
    ]);
  }

  function render() {
    const list = visibleRepos();
    els.grid.replaceChildren(...list.map(renderCard));

    for (const btn of els.sortButtons) {
      const active = btn.dataset.key === state.sortKey;
      btn.setAttribute('aria-pressed', String(active));
      if (active) btn.dataset.dir = state.sortDir;
      else delete btn.dataset.dir;
    }

    const total = state.repos.length;
    els.count.textContent = list.length === total
      ? `${total} repositories`
      : `${list.length} of ${total} repositories`;

    if (list.length === 0) {
      showMessage(`No repository matches “${escapeHtml(state.filter.trim())}”.`, false);
    } else {
      els.message.hidden = true;
    }
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderSummary(data) {
    const totalIssues = data.repos.reduce((n, r) => n + r.openIssuesUnlinked, 0);
    const totalPrs = data.repos.reduce((n, r) => n + r.openPullRequestsNonBot, 0);
    els.statRepos.textContent = numberFmt.format(data.repos.length);
    els.statIssues.textContent = numberFmt.format(totalIssues);
    els.statPrs.textContent = numberFmt.format(totalPrs);
  }

  function renderGenerated() {
    const generated = state.generatedAt;
    if (!generated) {
      els.generated.textContent = '';
      return;
    }
    const stale = Date.now() - generated.getTime() > STALE_AFTER_MS;
    const text = `Updated ${relativeAge(generated)}` + (stale ? ' · may lag GitHub' : '');
    if (els.generated.textContent !== text) els.generated.textContent = text;
    els.generated.title = `Snapshot taken ${dateTimeFmt.format(generated)}`
      + (stale ? '. The refresh job has not run since, so the counts below can differ from GitHub.' : '');
    els.generated.classList.toggle('stale', stale);
  }

  function renderHeader(data) {
    els.orgLink.textContent = data.org;
    els.orgLink.href = `https://github.com/${encodeURIComponent(data.org)}`;
    document.title = `${data.org} org dashboard`;
    state.generatedAt = data.generatedAt ? new Date(data.generatedAt) : null;
    renderGenerated();
  }

  function bindEvents() {
    for (const btn of els.sortButtons) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.key;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = key === 'name' ? 'asc' : 'desc';
        }
        render();
      });
    }
    els.filter.addEventListener('input', () => {
      state.filter = els.filter.value;
      render();
    });
  }

  function validate(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.repos)) {
      throw new Error('Unexpected JSON shape: missing "repos" array.');
    }
    // Data files generated before the linked-PR and bot filters existed lack
    // these fields; fall back to the plain counts so the page still renders.
    for (const repo of data.repos) {
      if (typeof repo.openIssuesUnlinked !== 'number') repo.openIssuesUnlinked = repo.openIssues;
      if (typeof repo.openPullRequestsNonBot !== 'number') repo.openPullRequestsNonBot = repo.openPullRequests;
    }
    return data;
  }

  async function load() {
    let data;
    try {
      const res = await fetch(DATA_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${DATA_URL}`);
      data = validate(await res.json());
    } catch (err) {
      const isFile = location.protocol === 'file:';
      showMessage(
        `<p><strong>Could not load <code>${DATA_URL}</code>.</strong> ${escapeHtml(err.message)}</p>` +
        (isFile
          ? '<p>Browsers block <code>fetch</code> on <code>file://</code> pages. Serve this folder over HTTP instead:</p>'
          : '<p>Generate the data and make sure the folder is served over HTTP:</p>') +
        '<pre>./scripts/fetch-repos.sh\npython3 -m http.server 8080</pre>' +
        '<p>Then open <a href="http://localhost:8080">http://localhost:8080</a>.</p>',
        true
      );
      return;
    }

    state.repos = data.repos;
    renderHeader(data);
    setInterval(renderGenerated, AGE_RECHECK_MS);
    renderSummary(data);
    els.summary.hidden = false;
    els.toolbar.hidden = false;
    els.grid.hidden = false;
    render();
  }

  bindEvents();
  load();
})();
