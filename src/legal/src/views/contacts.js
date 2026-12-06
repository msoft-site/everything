/** Contacts list: people and companies, with import, export, tags, and bulk actions. */
import '../styles/contacts.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { pageHeader, segmented, searchBox, select, dataTable, emptyState, field, tagInput } from '../ui/components.js';
import { setQuery, navigate } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { moneyCell, rememberSort, saveSort } from './common.js';
import { contactAvatar, companyLabel, contactMatters, isMatterClient, hasMoneyRecords, clientMoney, allContactTags } from './contacts-shared.js';
import { contactName, contactSortName, primaryEmail, primaryPhone, telHref, matches, pluralize } from '../core/format.js';
import { formatDate, toISODate } from '../core/dates.js';
import { csvObjects, downloadCsv } from '../core/csv.js';
import { where } from '../core/derive.js';
import { contactsFromRows, contactsToRows, splitDuplicates, IMPORT_COLUMNS } from '../core/contacts-io.js';

export function render(ctx) {
  const store = app.store;
  const state = {
    type: ['person', 'company'].includes(ctx.query.type) ? ctx.query.type : 'all',
    q: ctx.query.q || '',
    tag: ctx.query.tag || '',
  };

  // Per-render memo of money and matter counts (cleared on every refresh).
  let memo = new Map();
  const statsOf = (c) => {
    let s = memo.get(c.id);
    if (!s) {
      const ms = contactMatters(c.id);
      s = { open: ms.filter((x) => x.matter.status !== 'closed').length, total: ms.length, ...clientMoney(c.id) };
      memo.set(c.id, s);
    }
    return s;
  };

  const fileInput = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) importCsv(f);
  });

  const newMenuBtn = h('button.btn.primary', { type: 'button', 'aria-label': '选择联系人类型' }, icon('chevron-down', 16));
  newMenuBtn.addEventListener('click', () =>
    openMenu(
      newMenuBtn,
      [
        { label: '个人', icon: 'user', run: () => navigate('/contacts/new?type=person') },
        { label: '公司', icon: 'building', run: () => navigate('/contacts/new?type=company') },
      ],
      { align: 'end', label: '新建联系人' },
    ),
  );

  const header = pageHeader({
    title: '联系人',
    actions: [
      h('button.btn', { type: 'button', 'aria-label': '利益冲突检索', onClick: () => import('./dialogs.js').then((m) => m.openConflictCheck()) }, icon('shield-check', 16), h('span.hide-sm', '利益冲突检索')),
      h('button.btn', { type: 'button', 'aria-label': '导入', onClick: () => fileInput.click() }, icon('upload', 16), h('span.hide-sm', '导入')),
      h('button.btn', { type: 'button', 'aria-label': '导出', onClick: () => exportCsv(table.rows) }, icon('download', 16), h('span.hide-sm', '导出')),
      h('div.btn-group', h('a.btn.primary', { href: `#/contacts/new${state.type === 'company' ? '?type=company' : ''}` }, icon('plus', 16), '新建联系人'), newMenuBtn),
      fileInput,
    ],
  });

  const typeWrap = h('div');
  const bulk = h('div.bulk-bar', { hidden: true });
  const tagWrap = h('div');

  const columns = [
    {
      id: 'name',
      label: '名称',
      fixed: true,
      width: '28%',
      render: (c) => {
        const sub = c.type === 'company' ? '公司' : [c.jobTitle, companyLabel(c)].filter(Boolean).join(' · ');
        return h('span.contact-cell', contactAvatar(c, 'sm'), h('span.contact-cell-text', h('span.contact-cell-name.truncate', contactName(c)), sub ? h('span.contact-cell-sub.truncate', sub) : null));
      },
      sort: (c) => contactSortName(c).toLowerCase(),
    },
    {
      id: 'email',
      label: '电子邮箱',
      render: (c) => {
        const e = primaryEmail(c);
        return e ? h('a', { href: `mailto:${e}` }, e) : h('span.subtle', '');
      },
      sort: (c) => primaryEmail(c),
    },
    {
      id: 'phone',
      label: '电话',
      render: (c) => {
        const p = primaryPhone(c);
        return p ? h('a.num', { href: telHref(p) }, p) : h('span.subtle', '');
      },
      sort: (c) => primaryPhone(c),
    },
    { id: 'matters', label: '在办案件', align: 'r', width: '120px', render: (c) => h(`span.num${statsOf(c).open ? '' : '.subtle'}`, String(statsOf(c).open)), sort: (c) => statsOf(c).open },
    { id: 'outstanding', label: '未结余额', align: 'r', render: (c) => moneyCell(statsOf(c).outstanding, { muted: true }), sort: (c) => statsOf(c).outstanding },
    { id: 'trust', label: '托管余额', align: 'r', render: (c) => moneyCell(statsOf(c).trust, { muted: true }), sort: (c) => statsOf(c).trust },
    {
      id: 'tags',
      label: '标签',
      render: (c) =>
        h(
          'span.tags',
          (c.tags || []).map((t) => h('span.tag.static', t)),
        ),
      sort: (c) => (c.tags || []).join(','),
    },
    { id: 'created', label: '创建时间', hidden: true, render: (c) => (c.createdAt ? formatDate(toISODate(new Date(c.createdAt))) : ''), sort: (c) => c.createdAt || '' },
  ];

  const table = dataTable({
    caption: '联系人',
    columns,
    columnsKey: 'contacts',
    sort: rememberSort('contacts', { id: 'name', dir: 'asc' }),
    onSort: (v) => saveSort('contacts', v),
    rowHref: (c) => `#/contacts/${c.id}`,
    rowHeight: 50,
    selectable: true,
    onSelectionChange: drawBulk,
    mobile: (c) =>
      h(
        'a.list-item',
        { href: `#/contacts/${c.id}` },
        contactAvatar(c, 'sm'),
        h(
          'span.grow',
          h('span.title.truncate', contactName(c)),
          h('span.sub.truncate', [c.type === 'company' ? '公司' : companyLabel(c), primaryEmail(c) || primaryPhone(c)].filter(Boolean).join(' · ')),
        ),
        statsOf(c).open ? h('span.pill.accent', `${statsOf(c).open} 个案件`) : null,
      ),
    empty: () =>
      store.all('contacts').length
        ? emptyState({ compact: true, icon: 'search', title: '没有匹配的联系人', text: '请尝试调整搜索词、类型或标签。', headingLevel: 3 })
        : emptyState({
            icon: 'contact',
            title: '暂无联系人',
            text: '添加委托人、对方当事人、对方律师、证人和专家证人。也可以导入 CSV 文件以批量导入现有名单。',
            actions: [
              h('a.btn.primary', { href: '#/contacts/new' }, icon('plus', 16), '新建联系人'),
              h('button.btn', { type: 'button', onClick: () => fileInput.click() }, icon('upload', 16), '导入 CSV'),
            ],
            headingLevel: 3,
          }),
    footer: (rows) => {
      let out = 0;
      let trust = 0;
      for (const c of rows) {
        const s = statsOf(c);
        out += s.outstanding;
        trust += s.trust;
      }
      return [
        h('span', '共 ', h('strong', String(rows.length)), ' 位联系人'),
        h('span', '未结余额 ', h('strong', moneyCell(out))),
        h('span', '托管余额 ', h('strong', moneyCell(trust))),
      ];
    },
  });

  function rows() {
    return store.all('contacts').filter((c) => {
      if (state.type !== 'all' && c.type !== state.type) return false;
      if (state.tag && !(c.tags || []).includes(state.tag)) return false;
      if (state.q) {
        const hay = [contactName(c), c.companyName, companyLabel(c), c.jobTitle, ...(c.emails || []).map((e) => e.address), ...(c.phones || []).map((p) => p.number), (c.tags || []).join(' ')].join(
          ' ',
        );
        if (!matches(hay, state.q)) return false;
      }
      return true;
    });
  }

  function drawType() {
    const all = store.all('contacts');
    const people = all.filter((c) => c.type !== 'company').length;
    typeWrap.replaceChildren(
      segmented({
        label: '联系人类型',
        value: state.type,
        items: [
          { value: 'all', label: '全部', count: all.length },
          { value: 'person', label: '个人', count: people },
          { value: 'company', label: '公司', count: all.length - people },
        ],
        onChange: (v) => {
          state.type = v;
          setQuery({ type: v === 'all' ? '' : v });
          table.clearSelection();
          showRows();
        },
      }),
    );
  }

  function drawTags() {
    const tags = allContactTags();
    if (state.tag && !tags.includes(state.tag)) tags.unshift(state.tag);
    const sel = select({ name: 'tag', value: state.tag, 'aria-label': '按标签筛选', options: [{ value: '', label: '全部标签' }, ...tags.map((t) => ({ value: t, label: t }))] });
    sel.addEventListener('change', () => {
      state.tag = sel.value;
      setQuery({ tag: state.tag });
      showRows();
    });
    tagWrap.replaceChildren(tags.length ? sel : '');
  }

  function drawBulk(sel) {
    bulk.hidden = !sel.size;
    if (!sel.size) return;
    const chosen = () => [...sel].map((id) => store.get('contacts', id)).filter(Boolean);
    // Redrawn on every refresh, so keep keyboard focus on the same button.
    const focused = bulk.contains(document.activeElement) ? document.activeElement.textContent : null;
    bulk.replaceChildren(
      h('span', `已选择 ${sel.size} 项`),
      h('div.spacer'),
      h('button.btn.sm', { type: 'button', onClick: () => addTag(chosen()) }, icon('tag', 15), '添加标签'),
      h('button.btn.sm', { type: 'button', onClick: () => exportCsv(chosen()) }, icon('download', 15), '导出'),
      h('button.btn.sm', { type: 'button', onClick: () => bulkDelete(chosen()) }, icon('trash', 15), '删除'),
      h('button.btn.sm.ghost', { type: 'button', onClick: () => table.clearSelection() }, '清除'),
    );
    if (focused !== null) ([...bulk.querySelectorAll('button')].find((x) => x.textContent === focused) || bulk.querySelector('button'))?.focus();
  }

  async function addTag(list) {
    const input = tagInput({ name: 'tags', suggestions: allContactTags(), placeholder: '输入标签后按回车键' });
    const ok = await formDialog({
      title: `为 ${list.length} 位联系人添加标签`,
      size: 'narrow',
      body: field('要添加的标签', input),
      submitLabel: '添加标签',
      onSubmit: () => {
        if (!input.tags.length) {
          input.querySelector('input')?.focus();
          return false;
        }
        return true;
      },
    });
    if (!ok) return;
    for (const c of list) {
      const next = [...new Set([...(c.tags || []), ...input.tags])];
      if (next.length !== (c.tags || []).length) store.patch('contacts', c.id, { tags: next });
    }
    toast(`已为 ${list.length} 位联系人添加标签`);
  }

  async function bulkDelete(list) {
    // Clients on matters, and anyone bills or money records point at, are kept.
    const keep = (c) => isMatterClient(c.id) || hasMoneyRecords(c.id);
    const clients = list.filter(keep);
    const deletable = list.filter((c) => !keep(c));
    if (!deletable.length) {
      toast(clients.length === 1 ? `${contactName(clients[0])} 是有关联案件或账单的委托人，无法删除。` : '这些联系人均是有关联案件或账单的委托人，无法删除。', {
        type: 'error',
        duration: 7000,
      });
      return;
    }
    // Related parties drop off their matters and out of future conflict checks.
    const parties = deletable.filter((c) => contactMatters(c.id).length);
    const partyMatters = new Set(parties.flatMap((c) => contactMatters(c.id).map((x) => x.matter.id))).size;
    // Notes filed only on these contacts would show nowhere once they are gone.
    const ownNotes = deletable.flatMap((c) => where(store, 'notes', 'contactId', c.id).filter((n) => !n.matterId));
    const msg = [
      `将删除 ${deletable.length} 位联系人。`,
      clients.length ? `其中 ${clients.length} 位是有关联案件或账单的委托人，将被保留。` : '',
      parties.length
        ? `其中 ${parties.length} 位是 ${partyMatters} 个案件的关联方。这些案件中将显示其为已删除，且利益冲突检索将不再包含他们。`
        : '',
      ownNotes.length ? `仅关联于这些联系人的 ${ownNotes.length} 条备注也将一并删除。` : '',
      clients.length ? '' : '沟通记录将保留但会失去关联。',
    ]
      .filter(Boolean)
      .join(' ');
    if (!(await confirmDialog({ title: '删除联系人？', message: msg, confirmLabel: '删除', danger: true }))) return;
    store.bulkRemove(
      'contacts',
      deletable.map((c) => c.id),
    );
    store.bulkRemove(
      'notes',
      ownNotes.map((n) => n.id),
    );
    table.clearSelection();
    const undo = () => (deletable.forEach((c) => store.restore('contacts', c)), ownNotes.forEach((n) => store.restore('notes', n)));
    toast(`已删除 ${deletable.length} 位联系人`, { action: { label: '撤销', run: undo } });
  }

  function exportCsv(list) {
    const companyOf = (id) => (id ? contactName(store.get('contacts', id)) : '');
    downloadCsv(`contacts-${app.today()}.csv`, contactsToRows(list, companyOf));
  }

  async function importCsv(file) {
    let parsed;
    try {
      parsed = contactsFromRows(csvObjects(await file.text()));
    } catch (err) {
      toast(`无法读取 ${file.name}。${err?.message || ''}`.trim(), { type: 'error' });
      return;
    }
    if (!parsed.length) {
      toast(`在 ${file.name} 中未找到联系人。首行应为表头，例如：${IMPORT_COLUMNS.slice(0, 5).join('、')}。`, { type: 'error', duration: 9000 });
      return;
    }
    const { fresh, dupes } = splitDuplicates(parsed, store.all('contacts'));
    if (!fresh.length) {
      toast(`${file.name} 中的所有 ${parsed.length} 位联系人均已存在。`, { type: 'info' });
      return;
    }
    const people = fresh.filter((c) => c.type === 'person').length;
    const ok = await confirmDialog({
      title: '导入联系人？',
      message: h(
        'div.stack-sm',
        h('p', `${file.name} 包含 ${fresh.length} 位新联系人：${people} 位个人和 ${fresh.length - people} 家公司。`),
        dupes.length ? h('p.subtle', `有 ${dupes.length} 行因姓名和邮箱与现有联系人重复而被跳过。`) : null,
      ),
      confirmLabel: `导入 ${fresh.length} 位`,
    });
    if (!ok) return;
    const saved = store.bulkPut('contacts', fresh);
    toast(`已导入 ${saved.length} 位联系人`, {
      action: {
        label: '撤销',
        run: () =>
          store.bulkRemove(
            'contacts',
            saved.map((c) => c.id),
          ),
      },
    });
  }

  const search = searchBox({
    value: state.q,
    placeholder: '按姓名、邮箱、电话搜索',
    label: '搜索联系人',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      showRows();
    },
  });

  // Rows that leave the list also leave the selection, so redraw the bulk bar.
  function showRows() {
    table.setRows(rows());
    drawBulk(table.selected);
  }

  function refresh() {
    memo = new Map();
    drawType();
    drawTags();
    showRows();
  }
  refresh();
  ctx.watch(['contacts', 'matters', 'bills', 'payments', 'transactions', 'activities'], refresh);

  return {
    title: '联系人',
    node: h(
      'div.page.fill',
      header,
      h('section.card.list-card', { 'aria-label': '联系人列表' }, h('div.toolbar', typeWrap, search, h('div.spacer'), tagWrap, table.columnsButton()), bulk, table.node),
    ),
  };
}
