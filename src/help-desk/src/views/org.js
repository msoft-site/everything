/**
 * Organization profile: its details (saved as you edit), its customers and
 * all of their requests.
 */
import { h, clear, uid, preserveFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openMenu } from '../ui/popover.js';
import { confirmDialog } from '../ui/dialog.js';
import { statusBadge, tagsInput, field, emptyState, spinner } from '../ui/components.js';
import { toast, toastError } from '../ui/toast.js';
import { relTime, fullDate, shortDate, plural } from '../ui/format.js';
import { go } from '../ui/router.js';
import { isUnsolved, normDomain, STATUS_LABEL } from '../shared/model.js';
import { app } from '../app.js';
import { satisfaction } from './people-data.js';
import { dataTable, saveStatus, orgMark, personCell, segmented } from './people-ui.js';
import { newCustomerDialog } from './customers.js';

export function mount(main, { id }) {
  const page = h('div.page.profile-page');
  main.append(page);
  let tab = 'tickets';
  let table = null;
  let lastPaint = null;
  let shown = new Set();
  let shownPeople = new Set();
  let head = null;

  const org = () => app.replica.orgs.get(id) || null;
  const people = () => [...app.replica.users.values()].filter((u) => u.org === id);
  const tickets = () => app.replica.ticketsFor((t) => t.org === id && !t.deleted && !t.spam).sort((a, b) => b.updatedAt - a.updatedAt);

  function paint() {
    const o = org();
    clear(page);
    table?.destroy();
    table = null;
    if (!o && app.replica.status !== 'live') {
      page.append(h('div.page-inner.profile-loading', spinner('正在加载组织')));
      return;
    }
    if (!o) {
      page.append(h('div.page-inner', emptyState({
        glyph: 'building', title: '未找到该组织',
        text: '它可能已被删除，或链接有误。',
        action: h('a.btn', { href: '#/orgs' }, icon('arrow-left', { size: 14 }), '全部组织'),
      })));
      return;
    }
    document.title = `${o.name} - 客服工单系统`;
    lastPaint = JSON.stringify(o);
    const status = saveStatus();
    const members = people();
    shownPeople = new Set(members.map((u) => u.id));
    const list = tickets();
    shown = new Set(list.map((t) => t.id));
    const open = list.filter((t) => isUnsolved(t.status)).length;
    const csat = satisfaction(list);

    const header = profileHead(o, status, members.length);

    const stats = h('div.profile-stats', { role: 'list', 'aria-label': '统计概览' },
      stat('未解决工单', open),
      stat('全部工单', list.length),
      stat('客户数', members.length),
      stat('满意度', csat.percent === null ? '-' : `${csat.percent}%`, csat.rated ? plural(csat.rated, '条评价') : '暂无评价'));

    const body = h('div.profile-tab');
    const seg = segmented({
      label: '组织分区',
      value: tab,
      items: [{ value: 'tickets', label: `工单（${list.length}）` }, { value: 'people', label: `客户（${members.length}）` }],
      onChange: (v) => {
        tab = v;
        paintTab();
      },
    });
    function paintTab() {
      clear(body);
      table?.destroy();
      table = null;
      if (tab === 'tickets') {
        if (!list.length) {
          body.append(emptyState({ glyph: 'inbox', title: '暂无工单', text: '该组织下客户提交的请求将显示在这里。' }));
          return;
        }
        table = dataTable({
          label: '工单',
          href: (t) => `#/tickets/${t.id}`,
          onOpen: (t) => go(`/tickets/${t.id}`),
          sort: { id: 'updated', dir: 'desc' },
          columns: [
            { id: 'status', label: '状态', width: 92, sort: (t) => Object.keys(STATUS_LABEL).indexOf(t.status), render: (t) => statusBadge(t.status) },
            { id: 'subject', label: '主题', sort: (t) => t.subject, render: (t) => h('a.row-link.subject-link', { href: `#/tickets/${t.id}`, tabindex: '-1' }, h('span.ellipsis', t.subject), h('span.subtle.mono', ` #${t.id}`)) },
            { id: 'requester', label: '请求人', cls: 'hide-sm', width: 170, sort: (t) => app.userName(t.requester), render: (t) => h('span.ellipsis', app.userName(t.requester)) },
            { id: 'updated', label: '更新时间', cls: 'hide-sm', width: 120, defaultDir: 'desc', sort: (t) => t.updatedAt, render: (t) => h('span', { title: fullDate(t.updatedAt) }, relTime(t.updatedAt)) },
          ],
        });
        body.append(table.el);
        table.update(list);
      } else {
        if (!members.length) {
          body.append(emptyState({ glyph: 'users', title: '暂无客户', text: (o.domains || []).length ? `使用 ${o.domains.join(' 或 ')} 邮箱的客户会自动加入此组织。` : '添加邮箱域名可让客户自动加入，您也可以手动添加客户。', action: h('button.btn', { type: 'button', onclick: () => newCustomerDialog({ org: id, navigate: false }) }, icon('user-plus', { size: 14 }), '添加客户') }));
          return;
        }
        // Counted once: per row (and per sort comparison) it scanned every ticket.
        const openBy = new Map();
        for (const t of list) if (isUnsolved(t.status)) openBy.set(t.requester, (openBy.get(t.requester) || 0) + 1);
        table = dataTable({
          label: '客户',
          href: (u) => `#/customers/${u.id}`,
          onOpen: (u) => go(`/customers/${u.id}`),
          sort: { id: 'name', dir: 'asc' },
          columns: [
            { id: 'name', label: '姓名', sort: (u) => u.name, render: (u) => h('a.row-link', { href: `#/customers/${u.id}`, tabindex: '-1' }, personCell(u.name, u.email || '')) },
            { id: 'email', label: '电子邮箱', cls: 'hide-md', width: 240, sort: (u) => u.email || '', render: (u) => h('span.ellipsis', u.email || '-') },
            { id: 'open', label: '未解决工单', numeric: true, width: 120, defaultDir: 'desc', sort: (u) => openBy.get(u.id) || 0, render: (u) => h('span', String(openBy.get(u.id) || 0)) },
          ],
        });
        body.append(table.el);
        table.update(members);
      }
    }
    paintTab();

    page.append(h('div.profile-inner', header, h('div.profile-grid',
      h('section.profile-main', { 'aria-label': '工单与客户' }, stats, h('div.profile-tabs', seg), body),
      detailsPanel(o, status))));
  }

  /** The header: name, domains and actions. Repainted on its own after a save. */
  function profileHead(o, status, memberCount) {
    const moreBtn = app.isAdmin
      ? h('button.btn.icon-only', { type: 'button', 'aria-label': '更多操作', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openMenu(moreBtn, [
          { label: '删除组织', icon: 'trash', danger: true, run: remove },
        ], { align: 'end' }) }, icon('ellipsis', { size: 18 }))
      : null;
    head = h('header.profile-head',
      h('a.back-link', { href: '#/orgs' }, icon('arrow-left', { size: 15 }), '组织'),
      h('div.profile-id',
        orgMark(o.name, 'xl'),
        h('div.profile-name',
          h('h1', o.name),
          h('div.profile-sub',
            (o.domains || []).length ? h('span', icon('globe', { size: 14 }), o.domains.join('、')) : h('span.subtle', '无邮箱域名'),
            h('span', icon('users', { size: 14 }), plural(memberCount, '位客户')))),
        h('div.profile-actions',
          status,
          h('button.btn', { type: 'button', onclick: () => newCustomerDialog({ org: id, navigate: false }) }, icon('user-plus', { size: 15 }), h('span.btn-text', '添加客户')),
          moreBtn)));
    return head;
  }

  function stat(label, value, sub = '') {
    return h('div.pstat', { role: 'listitem' }, h('div.pstat-value', String(value)), h('div.pstat-label', label), sub ? h('div.pstat-sub', sub) : null);
  }

  async function save(patch, status) {
    status.set('saving');
    try {
      const res = await app.api.post(`/orgs/${id}`, patch);
      lastPaint = JSON.stringify(res.org);
      app.replica.upsert('o', res.org);
      status.set('saved');
      // The rest of the page is left alone while it is being edited, but the
      // header and title follow the saved name and domains at once.
      if (head?.isConnected) {
        document.title = `${res.org.name} - 客服工单系统`;
        const old = head;
        preserveFocus(old.parentNode, () => old.replaceWith(profileHead(res.org, status, people().length)));
      }
      return res.org;
    } catch (e) {
      status.set('error', e.message);
      throw e;
    }
  }

  function detailsPanel(o, status) {
    const ids = { name: uid('n'), domains: uid('d'), tags: uid('t'), notes: uid('notes') };
    const nameErr = h('p.field-error', { role: 'alert' });
    const nameIn = h(`input#${ids.name}.input`, { value: o.name, maxlength: 120, autocomplete: 'off' });
    nameIn.addEventListener('change', async () => {
      const v = nameIn.value.trim();
      if (!v) {
        nameErr.textContent = '组织名称不能为空';
        nameIn.value = org()?.name ?? o.name;
        return;
      }
      nameErr.textContent = '';
      if (v !== (org()?.name ?? o.name)) await save({ name: v }, status).catch((e) => { nameErr.textContent = e.message; });
    });
    const domains = tagsInput({ id: ids.domains, value: o.domains || [], label: '邮箱域名', placeholder: 'example.com', normalize: normDomain, onChange: (v) => save({ domains: v }, status).catch(() => domains.setValue(org()?.domains || [])) });
    const tags = tagsInput({ id: ids.tags, value: o.tags || [], label: '标签', placeholder: '添加标签', onChange: (v) => save({ tags: v }, status).catch(() => {}) });
    const notes = h(`textarea#${ids.notes}.textarea`, { rows: 5, maxlength: 4000, placeholder: '合同详情、关键联系人或团队需要了解的其他信息' }, o.notes || '');
    notes.addEventListener('change', () => save({ notes: notes.value }, status).catch(() => {}));
    return h('aside.profile-details', { 'aria-label': '组织详情' },
      h('div.card',
        h('div.card-head', h('h2', '详细信息')),
        h('div.card-body.stack',
          field('名称', nameIn, { id: ids.name, error: nameErr }),
          field('邮箱域名', domains, { id: ids.domains, hint: '使用这些邮箱域名的新客户将自动加入此组织。' }),
          field('标签', tags, { id: ids.tags }),
          field('备注', notes, { id: ids.notes }),
          h('p.field-hint', `添加于 ${shortDate(o.createdAt)}，修改会自动保存。`))));
  }

  async function remove() {
    const o = org();
    const n = people().length;
    const ok = await confirmDialog({
      title: `删除“${o.name}”？`,
      message: n ? `该组织下的 ${plural(n, '位客户')}及其工单将被保留，但他们将不再归属于此组织。此操作无法撤销。` : '此操作无法撤销。',
      confirmLabel: '删除组织',
      danger: true,
    });
    if (!ok) return;
    try {
      await app.api.del(`/orgs/${id}`);
      app.replica.drop('o', id);
      toast(`已删除组织“${o.name}”。`, { kind: 'success' });
      go('/orgs');
    } catch (e) {
      toastError(e);
    }
  }

  const onChange = (e) => {
    const k = e.detail?.kinds;
    if (k && !k.has('o') && !k.has('u') && !k.has('t')) return;
    const focused = document.activeElement;
    if (focused && page.contains(focused) && /INPUT|TEXTAREA/.test(focused.tagName)) return;
    const o = org();
    if (k?.has('o') && !k.has('u') && !k.has('t') && o && JSON.stringify(o) === lastPaint) return;
    // Only this organization, its customers and its tickets matter here.
    const ids = e.detail?.ids;
    if (ids && !ids.o?.has(id)
      && ![...(ids.u || [])].some((uid2) => shownPeople.has(uid2) || app.replica.users.get(uid2)?.org === id)
      && ![...(ids.t || [])].some((tid) => shown.has(tid) || app.replica.tickets.get(tid)?.org === id)) return;
    preserveFocus(page, paint);
  };
  app.replica.addEventListener('change', onChange);
  paint();
  return () => {
    app.replica.removeEventListener('change', onChange);
    table?.destroy();
    document.title = '客服工单系统';
  };
}
