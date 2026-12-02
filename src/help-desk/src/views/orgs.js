/**
 * Organizations: the companies your customers belong to. Customers whose
 * email domain matches an organization join it automatically.
 */
import { h, clear, uid, debounce, preserveFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { tagsInput, field, emptyState } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { relTime, fullDate, plural } from '../ui/format.js';
import { go } from '../ui/router.js';
import { bind } from '../ui/shortcuts.js';
import { normDomain } from '../shared/model.js';
import { app } from '../app.js';
import { ticketCounts, memberCounts } from './people-data.js';
import { dataTable, orgMark } from './people-ui.js';

export function mount(main, { route }) {
  let query = route.query.q || '';
  let counts = ticketCounts(app.replica.tickets.values());
  let members = memberCounts(app.replica.users.values());

  const searchId = uid('org-q');
  const search = h(`input#${searchId}.input`, { type: 'search', placeholder: '按名称、域名或标签搜索', value: query, autocomplete: 'off', 'aria-label': '搜索组织' });
  const titleSub = h('p.page-sub', { role: 'status', 'aria-live': 'polite' });
  const table = dataTable({
    label: '组织',
    href: (o) => `#/orgs/${o.id}`,
    onOpen: (o) => go(`/orgs/${o.id}`),
    sort: { id: 'name', dir: 'asc' },
    columns: [
      { id: 'name', label: '名称', sort: (o) => o.name, render: (o) => h('a.row-link.org-cell', { href: `#/orgs/${o.id}`, tabindex: '-1' }, orgMark(o.name, 'sm'), h('span.ellipsis.person-name', o.name)) },
      { id: 'domains', label: '域名', cls: 'hide-sm', width: 220, sort: (o) => (o.domains || [])[0] || '', render: (o) => ((o.domains || []).length ? h('span.ellipsis.mono-ish', o.domains.join('、')) : h('span.subtle', '-')) },
      { id: 'members', label: '客户数', numeric: true, width: 110, defaultDir: 'desc', sort: (o) => members.get(o.id) || 0, render: (o) => h('span', String(members.get(o.id) || 0)) },
      { id: 'open', label: '未解决工单', numeric: true, width: 120, defaultDir: 'desc', sort: (o) => counts.byOrg.get(o.id)?.open || 0, render: (o) => {
        const n = counts.byOrg.get(o.id)?.open || 0;
        return n ? h('span.open-count', String(n)) : h('span.subtle', '0');
      } },
      { id: 'updated', label: '更新时间', cls: 'hide-md', width: 130, defaultDir: 'desc', sort: (o) => o.updatedAt || 0, render: (o) => h('span', { title: fullDate(o.updatedAt) }, relTime(o.updatedAt)) },
    ],
  });
  const emptyEl = h('div.people-empty');
  main.append(h('div.page.people-page',
    h('div.people-main.people-wide',
      h('header.people-head',
        h('div.people-title', h('h1', '组织'), titleSub),
        h('div.people-actions',
          h('a.btn', { href: '#/customers' }, icon('users', { size: 15 }), h('span.btn-text', '客户')),
          h('button.btn.btn-primary', { type: 'button', onclick: () => newOrgDialog() }, icon('plus', { size: 15 }), h('span.btn-text', '添加组织')))),
      h('div.people-tools', h('div.search-input', icon('search', { size: 15 }), search)),
      table.el,
      emptyEl)));

  function list() {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return [...app.replica.orgs.values()].filter((o) => {
      if (!words.length) return true;
      const hay = `${o.name} ${(o.domains || []).join(' ')} ${(o.tags || []).join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }

  function refresh() {
    const rows = list();
    titleSub.textContent = query ? `共 ${plural(rows.length, '个组织')}匹配“${query}”` : plural(rows.length, '个组织');
    table.update(rows);
    table.el.hidden = !rows.length;
    clear(emptyEl);
    if (!rows.length) {
      emptyEl.append(query
        ? emptyState({ glyph: 'search', title: '未找到匹配的组织', action: h('button.btn', { type: 'button', onclick: () => { search.value = ''; query = ''; sync(); refresh(); search.focus(); } }, '清除搜索') })
        : emptyState({ glyph: 'building', title: '暂无组织', text: '按公司归类客户，便于集中查看同一企业的全部请求。添加邮箱域名后，新客户将自动加入对应组织。', action: h('button.btn.btn-primary', { type: 'button', onclick: () => newOrgDialog() }, icon('plus', { size: 14 }), '添加组织') }));
    }
  }

  function sync() {
    history.replaceState(null, '', `#/orgs${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  }

  const onSearch = debounce(() => {
    query = search.value.trim();
    sync();
    refresh();
  }, 120);
  search.addEventListener('input', onSearch);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      table.focusFirst();
    }
  });
  const onChange = (e) => {
    const k = e.detail?.kinds;
    if (!k || k.has('o') || k.has('u') || k.has('t')) {
      counts = ticketCounts(app.replica.tickets.values());
      members = memberCounts(app.replica.users.values());
      preserveFocus(main, () => refresh());
    }
  };
  app.replica.addEventListener('change', onChange);
  const unbind = bind('orgs', { '/': () => search.focus(), j: () => table.focusFirst() });
  refresh();
  document.title = '组织 - 客服工单系统';
  return () => {
    app.replica.removeEventListener('change', onChange);
    unbind();
    table.destroy();
    document.title = '客服工单系统';
  };
}

/** Add an organization. Resolves to the created organization or null. */
export function newOrgDialog({ navigate = true } = {}) {
  return new Promise((resolve) => {
    const ids = { name: uid('on'), domains: uid('od'), tags: uid('ot'), notes: uid('onotes') };
    const nameIn = h(`input#${ids.name}.input`, { maxlength: 120, autocomplete: 'organization', placeholder: '星云科技有限公司' });
    let domains = [];
    let tags = [];
    const domainsEl = tagsInput({ id: ids.domains, label: '邮箱域名', placeholder: 'example.com', normalize: normDomain, onChange: (v) => { domains = v; } });
    const tagsEl = tagsInput({ id: ids.tags, label: '标签', placeholder: '添加标签', onChange: (v) => { tags = v; } });
    const notesIn = h(`textarea#${ids.notes}.textarea`, { rows: 3, maxlength: 4000 });
    const nameErr = h('p.field-error', { role: 'alert' });
    const formId = uid('new-org');
    let created = null;
    let dlg = null;
    const form = h(`form#${formId}.stack`, {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const name = nameIn.value.trim();
        if (!name) {
          nameErr.textContent = '请填写组织名称';
          nameIn.setAttribute('aria-invalid', 'true');
          nameIn.focus();
          return;
        }
        const pending = domainsEl.querySelector('input').value.trim();
        if (pending && normDomain(pending) && !domains.includes(normDomain(pending))) domains.push(normDomain(pending));
        const btn = dlg.el.querySelector('.dialog-foot .btn-primary');
        btn.disabled = true;
        try {
          const res = await app.api.post('/orgs', { name, domains, tags, notes: notesIn.value });
          app.replica.upsert('o', res.org);
          created = res.org;
          dlg.close('created');
          toast(`已添加组织“${res.org.name}”。`, { kind: 'success' });
          if (navigate) go(`/orgs/${res.org.id}`);
        } catch (err) {
          nameErr.textContent = err.message;
          btn.disabled = false;
        }
      },
    },
    field('名称', nameIn, { id: ids.name, error: nameErr }),
    field('邮箱域名', domainsEl, { id: ids.domains, hint: '使用这些邮箱域名的客户将自动加入此组织。' }),
    field('标签', tagsEl, { id: ids.tags }),
    field('备注', notesIn, { id: ids.notes }));
    dlg = openDialog({
      title: '添加组织',
      body: form,
      actions: [{ label: '取消' }, { label: '添加组织', primary: true, submit: true, form: formId }],
      onClose: () => resolve(created),
      initialFocus: `#${ids.name}`,
    });
  });
}
