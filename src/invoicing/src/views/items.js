/**
 * The price list: the line items this account bills over and over, with the
 * rate, unit, and tax treatment a new line should start from.
 *
 * The list fills itself — every saved document teaches it what was billed at
 * what rate — and this page is where that memory can be corrected: a stale
 * rate fixed, a typo removed, an entry added before it has ever been used.
 */

import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import {
  emptyState, field, selectWrap, debounceInput, keepFocus, refocus,
} from '../ui/bits.js';
import { store } from '../lib/store.js';
import { UNIT_SUGGESTIONS, fmtMoney, unitForm } from '../lib/money.js';
import { settingsTaxes } from '../lib/doc.js';

/** How a saved item's stored tax treatment reads in one short phrase. */
function taxSummary(item) {
  if (!Array.isArray(item.taxes)) return '';
  if (!item.taxes.length) return '免税';
  return item.taxes.map((t) => `${t.label || '税费'} (${t.rate}%)`).join(' + ');
}

/** Add or edit one saved item. onSaved(item) fires after it is stored. */
export function openItemForm(item = null, onSaved = null) {
  const name = el('input.input', { value: item?.name || '', required: true });
  const rate = el('input.input', {
    type: 'number', min: '0', step: 'any', inputmode: 'decimal',
    value: item?.rate ?? '', placeholder: '0.00',
    // A price list holds prices; a credit is a negative quantity on the
    // line. The box declared min 0 but stored whatever was typed, so a
    // stray minus made a rate the editor would then suggest. Pinned on
    // change, the way every clamped number box in the app is.
    onchange: (e) => {
      if (e.target.value === '') return;
      e.target.value = Math.max(0, Number(e.target.value) || 0);
    },
  });
  const unit = el('input.input', {
    value: item?.unit || '', placeholder: '小时、天、次…',
    list: 'saved-unit-suggestions', maxlength: '24',
  });
  const unitList = el('datalist', { id: 'saved-unit-suggestions' },
    UNIT_SUGGESTIONS.map((u) => el('option', { value: u })));

  // The same three answers a line item's own picker offers: follow the
  // document, charge nothing, or always charge one named rate.
  const choices = settingsTaxes(store.settings);
  const matches = (c) => Array.isArray(item?.taxes) && item.taxes.length === 1
    && String(item.taxes[0].label || '') === c.label && Number(item.taxes[0].rate) === c.rate;
  const custom = Array.isArray(item?.taxes) && item.taxes.length > 0 && !choices.some(matches);
  const tax = el('select.select', {},
    el('option', { value: '', selected: !Array.isArray(item?.taxes) }, '跟随单据税率'),
    el('option', { value: 'none', selected: Array.isArray(item?.taxes) && !item.taxes.length }, '免税'),
    choices.map((c, ci) => el('option', { value: String(ci), selected: matches(c) },
      `仅计 ${c.label || '税费'} (${c.rate}%)`)),
    // A treatment Settings no longer offers still has to read as what it is.
    custom ? el('option', { value: 'custom', selected: true, disabled: true },
      item.taxes.map((t) => `${t.label || '税费'} (${t.rate}%)`).join(' + ')) : null);

  const saveBtn = el('button.btn.btn-primary.btn-block', {
    onclick: async () => {
      if (!name.value.trim()) {
        toast('请填写项目名称', { icon: 'alert' });
        name.focus();
        return;
      }
      const clash = store.items.find((i) => i.id !== item?.id
        && String(i.name || '').toLowerCase() === name.value.trim().toLowerCase());
      if (clash) {
        // Names are the key the editor fills a line from, so two entries
        // sharing one would make the rate it fills a coin toss. Saving
        // replaces the other entry, which is worth saying out loud first.
        const ok = await confirmDialog({
          title: `替换“${clash.name}”？`,
          message: '常用项目中已存在同名条目。保存后将保留当前条目并覆盖原条目。',
          confirmLabel: '确认替换',
          danger: false,
        });
        if (!ok) {
          name.focus();
          return;
        }
      }
      saveBtn.disabled = true;
      const v = tax.value;
      const data = {
        id: item?.id,
        name: name.value,
        rate: rate.value === '' ? '' : Math.max(0, Number(rate.value) || 0),
        unit: unit.value,
        ...(v === '' ? {}
          : v === 'none' ? { taxes: [] }
          : v === 'custom' ? { taxes: item.taxes }
          : { taxes: [{ ...choices[Number(v)] }] }),
      };
      try {
        const saved = await store.saveItem(data);
        modal.close();
        toast(item ? '常用项目已更新' : `已保存“${saved.name}”`);
        onSaved?.(saved);
      } catch (err) {
        console.error(err);
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        saveBtn.disabled = false;
        refocus(saveBtn);
      }
    },
  }, item ? '保存修改' : '添加项目');

  const modal = openModal({
    title: item ? '编辑常用项目' : '新建常用项目',
    content: el('div', {},
      field('项目名称', name),
      el('div.field-grid', {},
        field(`单价 (${store.settings.currency})`, rate),
        field('单位', unit, { hint: '（选填）' })),
      unitList,
      field('税务处理', selectWrap(tax), { hint: '选用此项目时的默认计税方式' }),
      saveBtn),
  });
}

export function itemsView() {
  const root = el('div.view');
  let query = '';

  const listWrap = el('div');
  const search = debounceInput((value) => { query = value; renderList(); });
  const searchInput = el('input.input.search-input', {
    type: 'search',
    placeholder: '搜索常用项目…',
    'aria-label': '搜索常用项目',
    oninput: (e) => search(e.target.value.trim().toLowerCase()),
  });
  const toolbar = el('div.toolbar', {},
    el('div.search-wrap', { html: icon('search', 17, 1.6) }, searchInput));

  function renderList() {
    const restoreFocus = keepFocus(listWrap);
    clear(listWrap);
    const items = [...store.items].sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || '')));
    // The search box only appears once the list is long enough to need it —
    // and a query cannot outlive the box that holds it: deleting entries until
    // the box goes away used to leave the list filtered by a term with nothing
    // on screen to say so, and no way to clear it.
    toolbar.hidden = items.length < 8;
    const term = toolbar.hidden ? '' : query;
    const shown = term
      ? items.filter((i) => `${i.name} ${i.unit || ''}`.toLowerCase().includes(term))
      : items;

    if (!items.length) {
      listWrap.append(emptyState('tag', '暂无常用项目',
        '您在单据中保存的每条明细都会自动记录在此（含最新单价），下次输入时可自动联想填入。您也可以手动添加常用服务、商品或人员工时单价。',
        store.readOnly ? null : el('button.btn.btn-primary', { onclick: () => openItemForm() }, '添加项目')));
      restoreFocus();
      return;
    }
    if (!shown.length) {
      listWrap.append(emptyState('search', '未找到匹配项目', '请尝试更换搜索关键词。'));
      restoreFocus();
      return;
    }

    listWrap.append(el('div.doc-list.card-list', {}, shown.map((it) => {
      const label = it.name || '常用项目';
      const sub = [
        it.unit ? `每${unitForm(it.unit, 1)}` : '',
        taxSummary(it),
      ].filter(Boolean).join(' · ');
      return el('div.doc-row.rule-row', {},
        el('span.doc-row-ic', { html: icon('tag', 17, 1.5) }),
        el('span.doc-row-main', {},
          el('span.doc-row-title', {}, el('span.doc-row-number', {}, label)),
          sub && el('span.doc-row-sub', {}, sub)),
        el('span.doc-row-end.rule-end', {},
          el('span.doc-row-amount', {}, fmtMoney(it.rate, store.settings.currency)),
          // Nothing here can be written from a device showing a saved copy, so
          // the row reads rather than offering an edit that would be refused.
          !store.readOnly && el('span.rule-actions', {},
            el('button.icon-btn', {
              html: icon('pencil', 16, 1.6), 'aria-label': `编辑 ${label}`, title: '编辑',
              onclick: () => openItemForm(it),
            }),
            el('button.icon-btn', {
              html: icon('trash', 16, 1.6), 'aria-label': `删除 ${label}`, title: '删除',
              onclick: async () => {
                const ok = await confirmDialog({
                  title: `删除“${label}”？`,
                  message: '删除后编辑器将不再自动建议此项目。已使用该项目的单据不受影响，若后续再次开票仍会重新记录。',
                });
                if (!ok) return;
                try {
                  await store.deleteItem(it.id);
                  toast('已删除常用项目', { icon: 'trash' });
                } catch (err) {
                  console.error(err);
                  toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
                }
              },
            }))));
    })));
    restoreFocus();
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '常用项目'),
        el('p.page-sub', {}, '保存常用的服务、商品及单价单位，开票时一键自动填入')),
      el('div.page-actions', {},
        el('button.btn.btn-primary', {
          html: icon('plus', 16, 1.8),
          disabled: store.readOnly,
          title: store.readOnly ? '请重新连接网络后再添加常用项目' : null,
          onclick: () => openItemForm(),
        }, ' 新建项目'))),
    toolbar,
    listWrap);

  renderList();
  store.addEventListener('change', renderList);
  root.destroy = () => {
    search.cancel();
    store.removeEventListener('change', renderList);
  };
  return root;
}
