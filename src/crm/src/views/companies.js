import { el, clear, append, keepingFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { fuzzyIncludes, timeAgo, formatDate, todayISO } from '../lib/util.js';
import {
  pageHead, emptyState, avatar, searchBox, stageBadge,
  activityRow, moneyText, section, deletedToast,
} from '../ui/bits.js';
import { openCompanyForm, openContactForm, openDealForm, openActivityForm } from '../ui/forms.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { isOpen, pipelineValue } from '../lib/forecast.js';
import { rateText } from '../lib/recurring.js';
import { hasTag } from '../lib/tags.js';
import { tagFilterControl, tagVocabulary } from '../ui/tag-input.js';
import { customFilterControls, customFieldRows, fieldFilterLabel } from '../ui/custom-fields.js';
import { matchesCustomFilters, activeFieldFilters, fieldSignature } from '../lib/fields.js';
import { viewChips, startingFilters } from '../ui/views.js';
import {
  rowSelection, selectBox, selectableRow, bulkBar, openBulkTagSheet, confirmBulkDelete, bulkToast,
} from '../ui/bulk.js';
import { attachmentsSection } from '../ui/attachments.js';
import { exportRecords } from '../lib/csv.js';
import { exportContext } from '../ui/csv.js';
import { downloadFile } from '../ui/download.js';

export function companiesView({ params }) {
  const id = params.get('id');
  if (id) return companyDetail(id);
  return companiesList(params);
}

/* ---------- list ---------- */

function companiesList(params) {
  const root = el('div.view');
  const listWrap = el('div');
  const bulkWrap = el('div');
  const filters = el('div.filter-row');
  const viewRow = el('div');
  let query = '';
  let tagsFilter = [];
  /* Choice and yes/no custom fields narrow this list too. */
  let fieldFilters = {};

  const search = searchBox({
    placeholder: '搜索企业名称或行业…',
    oninput: (e) => { query = e.target.value.trim(); renderList(); },
  });

  /* The filter set a saved view stores and restores. */
  const currentFilters = () => ({ query, tags: tagsFilter, fields: fieldFilters });
  function adoptFilters(f) {
    query = f.query;
    tagsFilter = f.tags;
    fieldFilters = f.fields;
    search.querySelector('input').value = query;
    renderFilters();
    renderList();
  }
  const start = startingFilters('companies', params);

  function renderViews() {
    clear(viewRow);
    append(viewRow, [viewChips({
      kind: 'companies',
      filters: currentFilters(),
      onApply: adoptFilters,
      onChanged: renderViews,
    })]);
  }

  /* A search box over "No companies yet" is a control with nothing to
     control. Held with the tag filter so an empty list can put both away,
     the way Leads and the board do. */
  const controls = el('div', {}, viewRow, search, filters);

  function clearFilters() {
    query = '';
    tagsFilter = [];
    fieldFilters = {};
    search.querySelector('input').value = '';
    renderFilters();
    renderList();
  }

  const selection = rowSelection(() => renderList());

  function bulkActions() {
    const ids = () => selection.ids();
    const fail = () => toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    return [
      {
        icon: 'tag', label: '打标签',
        onClick: () => openBulkTagSheet(async (tag) => {
          try {
            const n = await store.bulkTag('companies', ids(), tag);
            selection.clear();
            bulkToast(n, `添加标签“${tag}”`, 'tag');
          } catch { fail(); }
        }),
      },
      {
        icon: 'fileDown', label: '导出',
        onClick: () => {
          const records = store.companies.filter((c) => selection.has(c.id));
          downloadFile(`crm-companies-selection-${todayISO()}.csv`,
            `﻿${exportRecords('companies', records, exportContext())}`, 'text/csv');
          toast(`已导出 ${records.length} 家企业客户`, { icon: 'fileDown' });
        },
      },
      {
        icon: 'trash', label: '删除', danger: true,
        onClick: async () => {
          if (!await confirmBulkDelete(selection.size, '家企业客户')) return;
          try {
            const entries = await store.bulkDelete('companies', ids());
            selection.clear();
            toast(`已删除 ${entries.length} 家企业客户`, { icon: 'trash' });
          } catch { fail(); }
        },
      },
    ];
  }

  // Rebuilding the filter row drops the control the keyboard was on; hand
  // it back the way a store-driven render does.
  const refreshFilters = (apply) => keepingFocus((...args) => {
    apply(...args);
    renderFilters();
    renderList();
  });

  function renderFilters() {
    clear(filters);
    append(filters, [tagFilterControl(tagsFilter, refreshFilters((next) => {
      tagsFilter = next;
    }), 'companies')]);
    append(filters, customFilterControls('companies', fieldFilters, refreshFilters((next) => {
      fieldFilters = next;
    })));
    /* Unlike Leads and the board, this row has no chips of its own - both
       controls in it are optional, and an account with no company tags and
       no company fields has neither. The row still carries its padding and
       its margin, so it left a strip of nothing under the search box on
       the default setup. */
    filters.hidden = !filters.children.length;
  }

  function renderList() {
    clear(listWrap);
    clear(bulkWrap);
    renderViews();
    controls.hidden = !store.companies.length;
    if (!store.companies.length) {
      listWrap.append(emptyState({
        icon: 'company',
        title: '暂无企业客户',
        message: '将您的线索和商机按所属企业归类，方便在同一页面全面掌握客户动态。',
        action: el('button.btn.btn-primary', { onclick: () => openCompanyForm() }, '添加第一家企业客户'),
      }));
      return;
    }

    const fields = store.customFields('companies');
    const rows = [...store.companies]
      .filter((c) => !query || fuzzyIncludes(c.name, query) || fuzzyIncludes(c.industry, query))
      .filter((c) => tagsFilter.every((t) => hasTag(c.tags, t)))
      .filter((c) => matchesCustomFilters(c, fields, fieldFilters))
      .sort((a, b) => a.name.localeCompare(b.name));
    const activeFields = activeFieldFilters(fields, fieldFilters);

    selection.prune(store.companies.map((c) => c.id));
    const order = rows.map((c) => c.id);
    append(bulkWrap, [bulkBar(selection, { total: order.length, order, actions: bulkActions() })]);

    if (!rows.length) {
      // A tag filter empties this list as readily as the search box does,
      // and blaming a search the user hasn't typed sends them looking in
      // the wrong place. Name both, and offer the way out.
      listWrap.append(emptyState({
        icon: 'search',
        title: '无匹配企业',
        message: activeFields.length
          ? `没有符合 ${activeFields.map((f) => fieldFilterLabel(f.field, f.value)).join('、')}${query || tagsFilter.length ? ' 及其他筛选条件' : ''}的企业客户。`
          : tagsFilter.length && query
            ? '在所选标签下没有匹配该搜索词的企业客户。'
            : tagsFilter.length
              ? '没有同时包含所选全部标签的企业客户。'
              : '请尝试更换搜索关键词。',
        action: (query || tagsFilter.length || activeFields.length)
          && el('button.btn.btn-ghost', { onclick: clearFilters }, '清除筛选'),
      }));
      return;
    }

    listWrap.append(el('div.card.list-card', {},
      rows.map((c) => {
        const people = store.contactsOf(c.id).length;
        const deals = store.dealsFor({ companyId: c.id });
        const open = pipelineValue(deals);
        return selectableRow(selectBox(selection, c.id, order, c.name),
          el('a.person-row', { href: `#/companies?id=${c.id}` },
          el('span.avatar.square', { 'aria-hidden': 'true', html: icon('building', 18, 1.8) }),
          el('div.grow.min0', {},
            el('div.person-name', {}, c.name),
            el('div.person-sub', {}, [
              c.industry,
              people ? `${people} 位联系人` : null,
            ].filter(Boolean).join(' · ') || '暂无详细信息')
          ),
          open > 0 && el('span.deal-row-value', {}, moneyText(open)),
          el('span.row-chev', { html: icon('chevR', 18) })
        ));
      })
    ));
  }

  renderFilters();
  if (start) {
    query = start.filters.query;
    tagsFilter = start.filters.tags;
    fieldFilters = start.filters.fields;
    search.querySelector('input').value = query;
    renderFilters();
  }
  renderList();
  let vocabulary = tagVocabulary('companies');
  let fieldsSig = fieldSignature(store.customFields('companies'));
  const rerender = () => {
    // A tag or custom field added while this list is open belongs in its
    // filter row; only a real change rebuilds the row.
    const next = tagVocabulary('companies');
    const nextFields = fieldSignature(store.customFields('companies'));
    if (next !== vocabulary || nextFields !== fieldsSig) {
      vocabulary = next;
      fieldsSig = nextFields;
      renderFilters();
    }
    renderList();
  };
  const rerenderOnChange = keepingFocus(rerender);
  store.addEventListener('change', rerenderOnChange);

  root.append(
    pageHead('企业客户',
      el('button.btn.btn-primary', {
        html: icon('plus', 16, 2.2),
        onclick: () => openCompanyForm(),
      }, ' 新建企业')),
    controls,
    listWrap,
    bulkWrap
  );
  root.destroy = () => store.removeEventListener('change', rerenderOnChange);
  return root;
}

/* ---------- detail ---------- */

function companyDetail(id) {
  const root = el('div.view');
  const body = el('div');

  function render() {
    clear(body);
    const company = store.companyById(id);
    if (!company) {
      body.append(emptyState({
        icon: 'company', title: '未找到该企业客户',
        message: '该记录可能已被删除。',
        action: el('a.btn.btn-ghost', { href: '#/companies' }, '返回企业列表'),
      }));
      return;
    }

    const people = store.contactsOf(id).sort((a, b) => a.name.localeCompare(b.name));
    const deals = store.dealsFor({ companyId: id }).sort((a, b) => b.updatedAt - a.updatedAt);
    const history = store.activitiesFor({ companyId: id });
    const openValue = pipelineValue(deals);

    const meta = [
      company.industry,
      company.size && `${company.size}`,
    ].filter(Boolean).join(' · ');

    append(body, [
      el('div.detail-head.card', {},
        el('span.avatar.lg.square', { 'aria-hidden': 'true', html: icon('building', 24, 1.6) }),
        el('div.grow.min0', {},
          el('h1.detail-title', {}, company.name),
          el('p.detail-sub', {}, meta || '暂无详细信息'),
          el('div.chip-row', {},
            company.website && el('a.chip', {
              href: /^https?:/i.test(company.website) ? company.website : `https://${company.website}`,
              target: '_blank', rel: 'noopener',
            },
              el('span', { html: icon('globe', 13, 2) }),
              el('span.chip-label', {}, company.website)),
            openValue > 0 && el('span.chip.static', {},
              el('span', { html: icon('money', 13, 2) }), `进行中 ${moneyText(openValue)}`),
            (company.tags || []).map((t) => el('span.chip.static', {},
              el('span', { html: icon('tag', 13, 2) }), t))
          )
        ),
        el('div.detail-actions', {},
          el('button.btn.btn-ghost.btn-sm', {
            html: icon('pencil', 15, 2),
            onclick: () => openCompanyForm(company),
          }, ' 编辑'),
          el('button.icon-btn', {
            html: icon('trash', 17, 2), 'aria-label': `删除 ${company.name}`,
            onclick: async () => {
              const ok = await confirmDialog({
                title: '删除这家企业客户？',
                message: '关联的联系人、商机与历史记录仍会保留，但会解除与该企业的关联。企业记录将在“系统设置 → 最近删除”中保留 30 天。',
              });
              if (!ok) return;
              // Leave first - see the note on the deal delete: waiting out
              // the KV write here parks the user on "Company not found".
              location.hash = '#/companies';
              try {
                const entry = await store.deleteCompany(id);
                deletedToast('企业客户已删除', entry);
              } catch {
                toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
              }
            },
          })
        )
      ),

      (() => {
        const rows = customFieldRows('companies', company);
        return rows && section('详细信息', null, el('div.settings-body', {}, rows));
      })(),

      company.notes && el('section.card', {},
        el('div.settings-body', {}, el('p.detail-notes', {}, company.notes))
      ),

      section('联系人',
        el('button.btn.btn-ghost.btn-sm', {
          html: icon('userPlus', 14, 2),
          onclick: () => openContactForm(null, { presets: { companyId: id } }),
        }, ' 添加'),
        people.length
          ? el('div.deal-list', {}, people.map((p) => el('a.person-row.inset', { href: `#/leads?id=${p.id}` },
              avatar(p.name),
              el('div.grow.min0', {},
                el('div.person-name', {}, p.name),
                el('div.person-sub', {}, p.title || p.email || '')
              ),
              el('span.row-chev', { html: icon('chevR', 18) })
            )))
          : el('p.card-empty', {}, '该企业下暂无联系人。')
      ),

      section('关联商机',
        el('button.btn.btn-ghost.btn-sm', {
          html: icon('plus', 14, 2.2),
          onclick: () => openDealForm(null, { presets: { companyId: id } }),
        }, ' 添加'),
        deals.length
          ? el('div.deal-list', {}, deals.map((d) => el('a.deal-row', { href: `#/pipeline?id=${d.id}` },
              el('div.grow.min0', {},
                el('div.deal-row-name', {}, d.name),
                el('div.person-sub', {}, d.expectedClose && isOpen(d)
                  ? `预计成交：${formatDate(d.expectedClose)}` : `更新于 ${timeAgo(d.updatedAt)}`)
              ),
              el('span.deal-row-value', {}, rateText(d, store.settings.currency)),
              stageBadge(d.stage)
            )))
          : el('p.card-empty', {}, '暂无与该企业关联的商机。')
      ),

      section('沟通历史',
        el('button.btn.btn-ghost.btn-sm', {
          html: icon('plus', 14, 2.2),
          onclick: () => openActivityForm(null, { presets: { companyId: id } }),
        }, ' 记录'),
        history.length
          ? el('div.activity-list', {}, history.map((a) =>
              activityRow(a, { context: { companyId: id }, onEdit: (act) => openActivityForm(act) })))
          : el('p.card-empty', {}, '涉及该企业的会议、电话、邮件与备注将显示在这里。')
      ),

      attachmentsSection({ companyId: id }),
    ]);
  }

  const renderOnChange = keepingFocus(render);
  store.addEventListener('change', renderOnChange);
  render();

  root.append(
    el('a.back-link', { href: '#/companies', html: icon('chevL', 16, 2.2) }, '企业客户'),
    body
  );
  root.destroy = () => store.removeEventListener('change', renderOnChange);
  return root;
}
