/** Command palette: search records and jump anywhere. Opens with / or Ctrl+K. */
import { h, uniqueId, debounce } from './dom.js';
import { icon } from './icons.js';
import { openDialog } from './dialog.js';
import { app } from '../app.js';
import { createSearchIndex } from '../core/search.js';
import { normalize } from '../core/format.js';
import { navigate } from './router.js';
import { createActions } from '../views/create.js';

let index = null;

const JUMPS = [
  { label: '仪表盘', href: '#/', icon: 'dashboard' },
  { label: '日程安排', href: '#/calendar', icon: 'calendar' },
  { label: '任务待办', href: '#/tasks', icon: 'list-checks' },
  { label: '案件卷宗', href: '#/matters', icon: 'briefcase' },
  { label: '案件阶段看板', href: '#/matters/stages', icon: 'kanban' },
  { label: '联系人', href: '#/contacts', icon: 'contact' },
  { label: '工时与费用', href: '#/activities', icon: 'clock' },
  { label: '账单与收费', href: '#/billing', icon: 'receipt-text' },
  { label: '未结余额', href: '#/billing/outstanding', icon: 'coins' },
  { label: '账户与托管', href: '#/accounts', icon: 'landmark' },
  { label: '文档', href: '#/documents', icon: 'folder' },
  { label: '文档模板', href: '#/documents/templates', icon: 'wand' },
  { label: '沟通记录', href: '#/communications', icon: 'messages' },
  { label: '报表', href: '#/reports', icon: 'chart' },
  { label: '设置', href: '#/settings', icon: 'settings' },
  { label: '律所用户', href: '#/settings/users', icon: 'users' },
  { label: '业务领域与阶段', href: '#/settings/practice', icon: 'scale' },
  { label: '任务清单', href: '#/settings/tasks', icon: 'list-todo' },
];

export function openSearch(initial = '') {
  if (document.querySelector('dialog.palette')) return;
  index ??= createSearchIndex(app.store);
  const listId = uniqueId('results');
  const input = h('input.input', {
    type: 'search',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-controls': listId,
    'aria-autocomplete': 'list',
    'aria-label': '搜索',
    placeholder: '搜索案件、联系人、账单、文档，或跳转到页面',
    autocomplete: 'off',
    spellcheck: 'false',
    value: initial,
  });
  const results = h('div.palette-results', { id: listId, role: 'listbox', 'aria-label': '搜索结果' });
  const live = h('div.sr-only', { role: 'status', 'aria-live': 'polite' });
  let options = [];
  let active = 0;
  let renderedFor = null;

  const api = openDialog({
    label: '搜索',
    size: 'wide',
    cls: 'palette',
    body: () => h('div.palette-body', h('div.input-affix.palette-input', icon('search', 18), input, h('kbd.palette-esc', 'Esc')), results, live),
  });

  function option({ title, sub, href, ic, run }) {
    const id = uniqueId('opt');
    const node = h(
      'div.palette-option',
      { role: 'option', id, 'aria-selected': 'false' },
      h('span.palette-icon', icon(ic, 16)),
      h('span.grow.truncate', h('span.palette-title', title), sub ? h('span.palette-sub', sub) : null),
      icon('arrow-right', 15, 'palette-go'),
    );
    const activate = () => {
      api.close();
      if (run) run();
      else navigate(href.slice(1));
    };
    node.addEventListener('click', activate);
    node.addEventListener('mousemove', () => setActive(options.findIndex((o) => o.node === node)));
    options.push({ node, activate });
    return node;
  }

  function render() {
    renderedFor = input.value;
    const q = input.value.trim();
    options = [];
    results.replaceChildren();
    const groups = q ? index(q) : [];
    let count = 0;
    for (const g of groups) {
      results.append(h('div.palette-group', { role: 'presentation' }, g.label, g.total > g.items.length ? h('span.subtle', ` ${g.total}`) : null));
      for (const it of g.items) {
        results.append(option({ ...it, ic: g.icon }));
        count++;
      }
    }
    const nq = normalize(q);
    const creates = createActions().filter((a) => a.label && (!nq || normalize(`新建 ${a.label} create new`).includes(nq)));
    const jumps = JUMPS.filter((j) => !nq || normalize(j.label).includes(nq));
    if (creates.length && (q || !groups.length)) {
      results.append(h('div.palette-group', { role: 'presentation' }, '新建'));
      for (const a of creates.slice(0, q ? 4 : 6)) results.append(option({ title: `新建${a.label}`, ic: a.icon, run: a.run }));
    }
    if (jumps.length) {
      results.append(h('div.palette-group', { role: 'presentation' }, '跳转到'));
      for (const j of jumps.slice(0, q ? 5 : 18)) results.append(option({ title: j.label, href: j.href, ic: j.icon }));
    }
    if (!options.length) results.append(h('div.palette-empty', `未找到与“${q}”相关的结果`));
    live.textContent = q ? `找到 ${count} 条匹配记录` : '';
    setActive(0);
  }

  function setActive(i) {
    if (options[active]) options[active].node.setAttribute('aria-selected', 'false');
    active = Math.max(0, Math.min(options.length - 1, i));
    const o = options[active];
    if (o) {
      o.node.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', o.node.id);
      o.node.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  const rerender = debounce(render, 50);
  input.addEventListener('input', rerender);
  input.addEventListener('keydown', (e) => {
    // Keys pressed right after typing act on results for what was typed.
    if ((e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') && input.value !== renderedFor) {
      rerender.cancel();
      render();
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(active + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      options[active]?.activate();
    } else if (e.key === 'Escape') {
      // A search field would otherwise only clear itself on the first Escape.
      e.preventDefault();
      api.close();
    }
  });
  render();
  input.focus();
}
