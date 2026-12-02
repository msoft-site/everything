/**
 * Customers: everyone who has asked for help. A filterable, sortable list
 * with search, CSV export and (for administrators) CSV import, plus the
 * "Add customer" dialog used across the app.
 */
import { h, clear, uid, debounce, announce, preserveFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { selectField, tagsInput, field, emptyState } from '../ui/components.js';
import { toast, toastError } from '../ui/toast.js';
import { relTime, fullDate, plural, localDay } from '../ui/format.js';
import { go } from '../ui/router.js';
import { bind } from '../ui/shortcuts.js';
import { app } from '../app.js';
import { ticketCounts, customersToCsv, parseCsv, decodeCsv, guessMapping, buildImportRows, orgKey, IMPORT_FIELDS, collator } from './people-data.js';
import { dataTable, downloadText, orgOptions, personCell, segmented } from './people-ui.js';

const FILTERS = {
  all: { label: '全部客户', short: '全部', icon: 'users', test: (u) => !u.suspended },
  open: { label: '有未解决工单', short: '待处理', icon: 'inbox', test: (u, c) => !u.suspended && (c.byUser.get(u.id)?.open || 0) > 0 },
  recent: { label: '近 30 天新增', short: '新增', icon: 'user-plus', test: (u) => !u.suspended && Date.now() - (u.createdAt || 0) < 30 * 86400000 },
  suspended: { label: '已停用', short: '已停用', icon: 'ban', test: (u) => !!u.suspended },
};

function matches(u, words, orgs) {
  if (!words.length) return true;
  const org = u.org ? orgs.get(u.org)?.name || '' : '';
  const hay = `${u.name} ${u.email || ''} ${u.phone || ''} ${(u.tags || []).join(' ')} ${org}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function mount(main, { route }) {
  let filter = FILTERS[route.query.filter] ? route.query.filter : 'all';
  let query = route.query.q || '';
  let counts = ticketCounts(app.replica.tickets.values());

  const side = h('nav.side-nav', { 'aria-label': '客户列表' });
  const titleEl = h('h1#people-title');
  const subEl = h('p.page-sub', { role: 'status', 'aria-live': 'polite' });
  const searchId = uid('cust-q');
  const search = h(`input#${searchId}.input`, { type: 'search', placeholder: '按姓名、邮箱、电话或标签搜索', value: query, autocomplete: 'off', 'aria-label': '搜索客户' });
  const exportBtn = h('button.btn', { type: 'button', onclick: exportCsv, title: '将当前列表中的客户导出为 CSV 文件' }, icon('download', { size: 15 }), h('span.btn-text', '导出'));
  const importBtn = app.isAdmin ? h('button.btn', { type: 'button', onclick: () => importDialog() }, icon('upload', { size: 15 }), h('span.btn-text', '导入')) : null;
  const addBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => newCustomerDialog() }, icon('user-plus', { size: 15 }), h('span.btn-text', '添加客户'));
  const seg = segmented({
    label: '客户列表',
    value: filter,
    items: Object.entries(FILTERS).map(([k, f]) => ({ value: k, label: f.short })),
    onChange: (v) => setFilter(v),
  });
  const table = dataTable({
    label: '客户',
    href: (u) => `#/customers/${u.id}`,
    onOpen: (u) => go(`/customers/${u.id}`),
    sort: { id: 'name', dir: 'asc' },
    columns: [
      { id: 'name', label: '姓名', sort: (u) => u.name, render: (u) => h('a.row-link', { href: `#/customers/${u.id}`, tabindex: '-1' }, personCell(u.name, u.email || '')) },
      { id: 'email', label: '电子邮箱', cls: 'hide-md', width: 230, sort: (u) => u.email || '', render: (u) => (u.email ? h('span.ellipsis', u.email) : h('span.subtle', '-')) },
      { id: 'org', label: '组织', cls: 'hide-sm', width: 180, sort: (u) => (u.org ? app.replica.orgs.get(u.org)?.name || '' : ''), render: (u) => {
        const o = u.org ? app.replica.orgs.get(u.org) : null;
        return o ? h('span.ellipsis', o.name) : h('span.subtle', '-');
      } },
      { id: 'tags', label: '标签', cls: 'hide-md', width: 170, render: (u) => h('div.chips.chips-nowrap', (u.tags || []).slice(0, 3).map((t) => h('span.chip.static', t)), (u.tags || []).length > 3 ? h('span.subtle', `+${u.tags.length - 3}`) : null) },
      { id: 'open', label: '未解决工单', numeric: true, width: 120, defaultDir: 'desc', sort: (u) => counts.byUser.get(u.id)?.open || 0, render: (u) => {
        const n = counts.byUser.get(u.id)?.open || 0;
        return n ? h('span.open-count', String(n)) : h('span.subtle', '0');
      } },
      { id: 'updated', label: '更新时间', cls: 'hide-sm', width: 130, defaultDir: 'desc', sort: (u) => u.updatedAt || 0, render: (u) => h('span', { title: fullDate(u.updatedAt) }, relTime(u.updatedAt)) },
    ],
  });
  const emptyEl = h('div.people-empty');
  const content = h('section.people-main', { 'aria-labelledby': 'people-title' },
    h('header.people-head',
      h('div.people-title', titleEl, subEl),
      h('div.people-actions', exportBtn, importBtn, addBtn)),
    h('div.people-tools', h('div.search-input', icon('search', { size: 15 }), search), seg),
    table.el,
    emptyEl);
  main.append(h('div.split-page', side, content));

  function list() {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const test = FILTERS[filter].test;
    const out = [];
    for (const u of app.replica.users.values()) if (test(u, counts) && matches(u, words, app.replica.orgs)) out.push(u);
    return out;
  }

  function paintSide() {
    clear(side);
    const n = Object.fromEntries(Object.keys(FILTERS).map((k) => [k, 0]));
    for (const u of app.replica.users.values()) for (const [k, f] of Object.entries(FILTERS)) if (f.test(u, counts)) n[k]++;
    side.append(h('div.side-nav-head', h('h2', '客户'), h('button.icon-btn', { type: 'button', 'aria-label': '添加客户', title: '添加客户', onclick: () => newCustomerDialog() }, icon('plus', { size: 16 }))));
    for (const [k, f] of Object.entries(FILTERS)) {
      if (k === 'suspended') side.append(h('div.side-sep'));
      side.append(h('a.side-link', {
        href: `#/customers?filter=${k}`,
        'aria-current': filter === k ? 'page' : undefined,
        onclick: (e) => {
          e.preventDefault();
          setFilter(k);
        },
      }, icon(f.icon, { size: 16 }), h('span.ellipsis', f.label), h('span.count', String(n[k]))));
    }
    side.append(h('div.side-sep'), h('a.side-link', { href: '#/orgs' }, icon('building', { size: 16 }), h('span.ellipsis', '组织'), h('span.count', String(app.replica.orgs.size))));
    seg.setCounts?.(n);
  }

  function setFilter(k) {
    filter = k;
    syncUrl();
    paintSide();
    for (const b of seg.querySelectorAll('.seg')) {
      const on = b.textContent.startsWith(FILTERS[k].short);
      b.setAttribute('aria-checked', String(on));
      // Tab reaches the checked choice of a radio group.
      b.tabIndex = on ? 0 : -1;
    }
    refresh();
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (query) params.set('q', query);
    const qs = params.toString();
    history.replaceState(null, '', `#/customers${qs ? `?${qs}` : ''}`);
  }

  function refresh() {
    const rows = list();
    titleEl.textContent = FILTERS[filter].label;
    subEl.textContent = query ? `共 ${plural(rows.length, '位客户')}匹配“${query}”` : plural(rows.length, '位客户');
    table.update(rows);
    table.el.hidden = rows.length === 0;
    clear(emptyEl);
    if (!rows.length) {
      emptyEl.append(query
        ? emptyState({ glyph: 'search', title: '未找到匹配的客户', text: '请尝试更换姓名、电子邮箱或标签。', action: h('button.btn', { type: 'button', onclick: () => { search.value = ''; query = ''; syncUrl(); refresh(); search.focus(); } }, '清除搜索') })
        : filter === 'all'
          ? emptyState({ glyph: 'users', title: '暂无客户', text: '客户提交请求后会自动创建档案，您也可以手动添加或导入名单。', action: h('div.row', importBtn ? h('button.btn', { type: 'button', onclick: () => importDialog() }, icon('upload', { size: 14 }), '导入 CSV') : null, h('button.btn.btn-primary', { type: 'button', onclick: () => newCustomerDialog() }, icon('user-plus', { size: 14 }), '添加客户')) })
          : emptyState({ glyph: FILTERS[filter].icon, title: `“${FILTERS[filter].label}”中暂无客户` }));
    }
  }

  function exportCsv() {
    const rows = list().sort((a, b) => collator.compare(a.name, b.name));
    if (!rows.length) {
      toast('当前列表中没有可导出的客户。');
      return;
    }
    const name = `${(app.replica.meta?.name || 'help-desk').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-customers-${localDay()}.csv`;
    downloadText(name, customersToCsv(rows, app.replica.orgs));
    toast(`已导出 ${plural(rows.length, '位客户')}。`, { kind: 'success' });
  }

  const onSearch = debounce(() => {
    query = search.value.trim();
    syncUrl();
    refresh();
  }, 120);
  search.addEventListener('input', onSearch);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      table.focusFirst();
    } else if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      onSearch();
    }
  });

  const onChange = (e) => {
    const k = e.detail?.kinds;
    if (!k || k.has('u') || k.has('o') || k.has('t')) {
      counts = ticketCounts(app.replica.tickets.values());
      preserveFocus(main, () => {
        paintSide();
        refresh();
      });
    }
  };
  app.replica.addEventListener('change', onChange);
  const unbind = bind('customers', {
    '/': () => search.focus(),
    j: () => table.focusFirst(),
  });
  paintSide();
  refresh();
  document.title = '客户 - 客服工单系统';
  return () => {
    app.replica.removeEventListener('change', onChange);
    unbind();
    table.destroy();
    document.title = '客服工单系统';
  };
}

/**
 * Add a customer. Resolves to the created customer (or null). An email that
 * already belongs to someone offers to open that customer instead.
 */
export function newCustomerDialog({ org = null, name = '', email = '', navigate = true } = {}) {
  return new Promise((resolve) => {
    const ids = { name: uid('cn'), email: uid('ce'), phone: uid('cp'), org: uid('co'), tags: uid('ct'), notes: uid('cnotes') };
    const nameIn = h(`input#${ids.name}.input`, { value: name, maxlength: 120, autocomplete: 'off', required: true });
    const emailIn = h(`input#${ids.email}.input`, { type: 'email', value: email, maxlength: 254, autocomplete: 'off' });
    const phoneIn = h(`input#${ids.phone}.input`, { type: 'tel', maxlength: 40, autocomplete: 'off' });
    let orgValue = org;
    const orgSel = selectField({ id: ids.org, value: orgValue, options: orgOptions, label: '组织', placeholder: '无组织', onChange: (v) => { orgValue = v; orgTouched = true; } });
    let orgTouched = !!org;
    let tags = [];
    const tagsEl = tagsInput({ id: ids.tags, label: '标签', placeholder: 'vip, 内测', onChange: (v) => { tags = v; }, suggestions: () => [...new Set([...app.replica.users.values()].flatMap((u) => u.tags || []))].sort() });
    const notesIn = h(`textarea#${ids.notes}.textarea`, { rows: 3, maxlength: 4000, placeholder: '需要团队成员了解的备注信息' });
    const nameErr = h('p.field-error', { role: 'alert' });
    const emailErr = h('p.field-error', { role: 'alert' });
    const formErr = h('p.field-error', { role: 'alert' });
    // Suggest the organization from the email domain while the user types.
    emailIn.addEventListener('input', () => {
      emailIn.removeAttribute('aria-invalid');
      emailErr.textContent = '';
      if (orgTouched) return;
      const domain = emailIn.value.split('@')[1]?.toLowerCase().trim();
      const match = domain ? [...app.replica.orgs.values()].find((o) => (o.domains || []).includes(domain)) : null;
      orgValue = match ? match.id : null;
      orgSel.setValue(orgValue);
    });
    let created = null;
    const formId = uid('new-cust');
    const form = h(`form#${formId}.form-grid.people-form`, { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
      h('div.span-2', field('姓名', nameIn, { id: ids.name, error: nameErr })),
      field('电子邮箱', emailIn, { id: ids.email, error: emailErr }),
      field('电话', phoneIn, { id: ids.phone }),
      h('div.span-2', field('组织', orgSel, { id: ids.org, hint: '当邮箱域名与已有组织匹配时会自动填充。' })),
      h('div.span-2', field('标签', tagsEl, { id: ids.tags })),
      h('div.span-2', field('备注', notesIn, { id: ids.notes })),
      formErr);
    let dlg = null;
    let busy = false;

    async function save() {
      if (busy) return;
      nameErr.textContent = '';
      emailErr.textContent = '';
      formErr.textContent = '';
      const n = nameIn.value.trim();
      const em = emailIn.value.trim();
      if (!n && !em) {
        nameErr.textContent = '请输入姓名或电子邮箱地址';
        nameIn.setAttribute('aria-invalid', 'true');
        nameIn.focus();
        return;
      }
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) {
        emailErr.textContent = '电子邮箱地址格式不正确';
        emailIn.setAttribute('aria-invalid', 'true');
        emailIn.focus();
        return;
      }
      busy = true;
      const submit = dlg.el.querySelector('.dialog-foot .btn-primary');
      if (submit) submit.disabled = true;
      try {
        const res = await app.api.post('/users', { name: n, email: em, phone: phoneIn.value.trim(), org: orgValue, tags, notes: notesIn.value });
        app.replica.upsert('u', res.user);
        created = res.user;
        dlg.close('created');
        toast(`已添加客户 ${res.user.name}。`, { kind: 'success', action: navigate ? null : { label: '打开', run: () => go(`/customers/${res.user.id}`) } });
        if (navigate) go(`/customers/${res.user.id}`);
      } catch (e) {
        if (e.code === 'exists' && e.current) {
          app.replica.upsert('u', e.current);
          clear(emailErr);
          emailErr.append(`${e.current.name} 已使用此电子邮箱地址。`, h('a', { href: `#/customers/${e.current.id}`, onclick: () => dlg.close(null) }, '查看其资料'));
          emailIn.setAttribute('aria-invalid', 'true');
          emailIn.focus();
        } else if (e.field === 'email') {
          emailErr.textContent = e.message;
          emailIn.setAttribute('aria-invalid', 'true');
          emailIn.focus();
        } else if (e.field === 'name') {
          nameErr.textContent = e.message;
          nameIn.focus();
        } else formErr.textContent = e.message || '无法添加客户';
      } finally {
        busy = false;
        if (submit) submit.disabled = false;
      }
    }

    dlg = openDialog({
      title: '添加客户',
      description: '客户即向您的团队寻求支持的联系人。',
      body: form,
      actions: [{ label: '取消' }, { label: '添加客户', primary: true, submit: true, form: formId }],
      onClose: () => resolve(created),
      initialFocus: `#${name ? ids.email : ids.name}`,
    });
  });
}

/* ------------------------------------------------------------- import */

function importDialog() {
  const fileId = uid('csv');
  const fileIn = h(`input#${fileId}.sr-only`, { type: 'file', accept: '.csv,text/csv,text/plain' });
  const drop = h('label.drop-zone', { for: fileId },
    icon('upload', { size: 22 }),
    h('strong', '选择 CSV 文件'),
    h('span.muted', '或将文件拖拽至此处。第一行应为列名，例如：姓名、电子邮箱、电话、组织、标签。'));
  const body = h('div.import-body', fileIn, drop);
  let parsed = null;
  let mapping = null;
  let createOrgs = true;
  let stage = 'pick';
  let dlg = null;

  const readFile = async (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toastError({ message: '文件超过 5 MB，请拆分为较小的文件后重试。' });
      return;
    }
    const text = decodeCsv(await file.arrayBuffer());
    const rows = parseCsv(text);
    if (rows.length < 2) {
      toastError({ message: '该文件不包含数据行，请确保第一行为表头列名。' });
      return;
    }
    parsed = { name: file.name, header: rows[0], data: rows.slice(1) };
    mapping = guessMapping(parsed.header);
    stage = 'map';
    paint();
  };
  fileIn.addEventListener('change', () => readFile(fileIn.files[0]));
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    readFile(e.dataTransfer.files[0]);
  });

  function orgIndex() {
    const map = new Map();
    for (const o of app.replica.orgs.values()) map.set(orgKey(o.name), o.id);
    return map;
  }

  function paint() {
    clear(body);
    if (stage === 'pick') {
      // Back to choosing a file: nothing to import yet, and the same file
      // can be chosen again.
      fileIn.value = '';
      body.append(fileIn, drop);
      const btn = dlg?.el.querySelector('.dialog-foot .btn-primary');
      if (btn) {
        btn.textContent = '导入';
        btn.disabled = true;
      }
      return;
    }
    if (stage === 'map') {
      const plan = buildImportRows(parsed.data, mapping, orgIndex());
      const colOptions = () => [{ value: -1, label: '不导入' }, ...parsed.header.map((name, i) => ({ value: i, label: name || `第 ${i + 1} 列` }))];
      const grid = h('div.map-grid');
      for (const f of IMPORT_FIELDS) {
        const id = uid(`map-${f.id}`);
        grid.append(h('label.field-label', { for: id }, f.label), selectField({ id, value: mapping[f.id], options: colOptions, label: f.label, onChange: (v) => { mapping[f.id] = v; paint(); } }));
      }
      const preview = h('div.preview-wrap', h('table.table.preview', { 'aria-label': '前几行预览' },
        h('thead', h('tr', ['姓名', '电子邮箱', '组织', '标签'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', plan.rows.slice(0, 5).map((r) => h('tr', h('td', r.name), h('td', r.email || ''), h('td', r.orgName || app.replica.orgs.get(r.org)?.name || ''), h('td', (r.tags || []).join('、')))))));
      const orgCheck = plan.orgNames.length
        ? h('label.checkbox', h('input', { type: 'checkbox', checked: createOrgs, onchange: (e) => { createOrgs = e.target.checked; } }), plan.orgNames.length === 1 ? `同时创建组织“${plan.orgNames[0]}”` : `同时创建 ${plan.orgNames.length} 个尚不存在的组织（${plan.orgNames.slice(0, 3).join('、')}${plan.orgNames.length > 3 ? '等' : ''}）`)
        : null;
      body.append(
        h('p.import-file', icon('file-text', { size: 15 }), h('strong', parsed.name), h('span.muted', ` · ${plural(parsed.data.length, '行')}`), h('button.link-btn', { type: 'button', onclick: () => { stage = 'pick'; parsed = null; paint(); } }, '重新选择文件')),
        h('h3.import-h', '匹配列字段'),
        grid,
        h('h3.import-h', '数据预览'),
        plan.rows.length ? preview : h('p.muted', '按当前列映射，没有包含有效姓名或电子邮箱的数据行。'),
        h('p.import-summary', { role: 'status' },
          `将导入 ${plural(plan.rows.length, '位客户')}`,
          plan.skipped ? `，跳过 ${plural(plan.skipped, '行')}（缺少姓名或邮箱格式有误）` : '',
          '。电子邮箱已存在的客户将被自动跳过。'),
        orgCheck,
      );
      const btn = dlg?.el.querySelector('.dialog-foot .btn-primary');
      if (btn) {
        btn.textContent = `导入 ${plural(plan.rows.length, '位客户')}`;
        btn.disabled = !plan.rows.length;
      }
      return;
    }
    if (stage === 'running' || stage === 'done') body.append(progressEl);
  }

  const progress = h('progress.import-progress', { max: 100, value: 0, 'aria-label': '导入进度' });
  const progressText = h('p', { role: 'status', 'aria-live': 'polite' }, '正在开始');
  const progressEl = h('div.import-run', progress, progressText);

  async function run() {
    if (!parsed) return false;
    const plan = buildImportRows(parsed.data, mapping, orgIndex());
    if (!plan.rows.length) return false;
    stage = 'running';
    paint();
    const foot = dlg.el.querySelector('.dialog-foot');
    foot.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let created = 0;
    let skipped = plan.skipped;
    try {
      if (createOrgs && plan.orgNames.length) {
        progressText.textContent = `正在创建 ${plural(plan.orgNames.length, '个组织')}`;
        for (const name of plan.orgNames) {
          const res = await app.api.post('/orgs', { name });
          app.replica.upsert('o', res.org);
        }
      }
      const idx = orgIndex();
      const rows = plan.rows.map(({ orgName, ...r }) => (orgName && idx.get(orgKey(orgName)) ? { ...r, org: idx.get(orgKey(orgName)) } : r));
      for (let i = 0; i < rows.length; i += 200) {
        const res = await app.api.post('/users-import', { rows: rows.slice(i, i + 200) });
        // One update per batch: one per customer redrew the list each time.
        app.replica.upsertMany('u', res.created);
        created += (res.created || []).length;
        skipped += res.skipped || 0;
        progress.value = Math.round(((i + 200) / rows.length) * 100);
        progressText.textContent = `已导入 ${created.toLocaleString()} / ${rows.length.toLocaleString()}`;
      }
      progress.value = 100;
      stage = 'done';
      progressText.textContent = `导入完成：新增 ${plural(created, '位客户')}${skipped ? `，跳过 ${plural(skipped, '行')}` : ''}。`;
      announce(progressText.textContent);
      toast(progressText.textContent, { kind: 'success' });
    } catch (e) {
      progressText.textContent = `导入中断（已导入 ${plural(created, '位客户')}）：${e.message}`;
      toastError(e);
    }
    clear(foot);
    foot.append(h('button.btn.btn-primary', { type: 'button', onclick: () => dlg.close(true) }, '完成'));
    foot.querySelector('button').focus();
    return false;
  }

  dlg = openDialog({
    title: '导入客户',
    description: '通过 CSV 电子表格批量导入客户名单。',
    size: 'lg',
    body,
    actions: [{ label: '取消' }, { label: '导入', primary: true, disabled: true, run }],
  });
  dlg.el.querySelector('.dialog-foot .btn-primary').disabled = true;
}
