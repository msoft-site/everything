/**
 * Possible-duplicates review and the merge flow.
 *
 * Review lists contact pairs matched by identical email, normalized name,
 * or phone, and company pairs by normalized name or website domain. Merge
 * picks a survivor, resolves conflicting fields one by one, re-points
 * every linked record, and drops the merged-away record in the trash so
 * the whole thing is undoable like a delete.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store, CONTACT_STATUSES } from '../lib/store.js';
import { contactDuplicates, companyDuplicates } from '../lib/dupes.js';
import { formatDate, todayISO } from '../lib/util.js';
import { avatar } from './bits.js';

const KINDS = {
  contact: {
    title: '合并线索',
    fields: [
      { key: 'name', label: '姓名' },
      { key: 'title', label: '职位' },
      { key: 'email', label: '邮箱' },
      { key: 'phone', label: '电话' },
      { key: 'companyId', label: '所属公司', display: (v) => store.companyById(v)?.name || '' },
      { key: 'source', label: '线索来源' },
      { key: 'status', label: '状态', display: (v) => CONTACT_STATUSES.find((s) => s.value === v)?.label || String(v || '') },
      { key: 'notes', label: '备注' },
    ],
    sub: (c) => [c.title, store.companyById(c.companyId)?.name, c.email].filter(Boolean).join(' · '),
    merge: (survivorId, mergedId, patch) => store.mergeContacts(survivorId, mergedId, patch),
  },
  company: {
    title: '合并企业客户',
    fields: [
      { key: 'name', label: '公司名称' },
      { key: 'industry', label: '所属行业' },
      { key: 'website', label: '公司官网' },
      { key: 'size', label: '公司规模' },
      { key: 'notes', label: '备注' },
    ],
    sub: (c) => [c.industry, c.website].filter(Boolean).join(' · '),
    merge: (survivorId, mergedId, patch) => store.mergeCompanies(survivorId, mergedId, patch),
  },
};

const REASON_LABELS = {
  email: '邮箱相同', name: '名称相同', phone: '电话相同', domain: '官网域名相同',
};

const addedOn = (r) => `创建于 ${formatDate(todayISO(new Date(r.createdAt || Date.now())), { year: 'always' })}`;

/* ---------- merge form ---------- */

export function openMergeForm(kind, a, b) {
  const spec = KINDS[kind];
  let survivor = a;                 // the older record is the natural keeper
  let merged = b;
  const picks = {};                 // field key → chosen raw value (conflicts only)

  const body = el('div');
  const modal = openModal({ title: spec.title, content: body, wide: true });

  const valueText = (field, record) => {
    const raw = record[field.key];
    const text = field.display ? field.display(raw) : String(raw ?? '');
    return text.trim();
  };

  function conflicts() {
    return spec.fields.filter((f) => {
      const va = valueText(f, survivor);
      const vb = valueText(f, merged);
      return va && vb && va !== vb;
    });
  }

  function render() {
    // Picking a survivor or settling a conflict rebuilds this whole body,
    // which tears the pressed button out from under the keyboard - find
    // its rebuilt twin afterwards and hand focus back, the same bargain
    // keepingFocus strikes for the views.
    const focusKey = body.contains(document.activeElement)
      ? document.activeElement.dataset?.focusKey : null;
    clear(body);

    const card = (record, other) => el('button.merge-record', {
      type: 'button',
      className: `merge-record${record === survivor ? ' active' : ''}`,
      'aria-pressed': String(record === survivor),
      dataset: { focusKey: `record-${record.id}` },
      onclick: () => {
        if (record === survivor) return;
        survivor = record;
        merged = other;
        for (const k of Object.keys(picks)) delete picks[k];
        render();
      },
    },
      kind === 'contact'
        ? avatar(record.name)
        : el('span.avatar.square', { 'aria-hidden': 'true', html: icon('building', 18, 1.8) }),
      el('div.grow.min0', {},
        el('div.title', {}, record.name || '未命名'),
        el('div.sub', {}, spec.sub(record) || addedOn(record)),
        el('div.merge-keep', {}, record === survivor ? '保留 · 关联数据将合并至此' : '将被合并 · 移入最近删除')
      )
    );

    const rows = conflicts().map((f) => {
      const option = (record) => {
        const active = (picks[f.key] ?? survivor[f.key]) === record[f.key];
        return el('button.merge-option', {
          type: 'button',
          className: `merge-option${active ? ' active' : ''}`,
          'aria-pressed': String(active),
          dataset: { focusKey: `option-${f.key}-${record.id}` },
          onclick: () => { picks[f.key] = record[f.key]; render(); },
        }, valueText(f, record));
      };
      return el('div.merge-field', {},
        el('span.field-label', {}, f.label),
        el('div.merge-options', {}, option(survivor), option(merged))
      );
    });

    body.append(
      el('p.settings-note.sheet-note', {},
        '请选择要保留的记录。另一条记录关联的商机、动态与跟进任务将全部迁移至此，原记录将移至“最近删除”保留 30 天。'),
      el('div.merge-records', {}, card(a, b), card(b, a)),
      rows.length
        ? el('div.merge-conflicts', {},
            el('h3.csv-preview-title', {}, '存在差异的字段'),
            rows)
        : el('p.settings-note', {}, '没有冲突字段，一方缺失的内容将自动从另一方补全。'),
      el('div.form-actions', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        el('div.grow'),
        el('button.btn.btn-primary', {
          type: 'button',
          onclick: async (e) => {
            const patch = {};
            // Conflicts take the chosen side; gaps fill from the merged record.
            for (const f of conflicts()) {
              const v = picks[f.key] ?? survivor[f.key];
              if (v !== survivor[f.key]) patch[f.key] = v;
            }
            for (const f of spec.fields) {
              if (!valueText(f, survivor) && valueText(f, merged)) patch[f.key] = merged[f.key];
            }
            // One merge per click: a double-click's second call would find
            // the merged record already gone and put up a second toast -
            // the one without the Undo.
            const btn = e.currentTarget;
            btn.disabled = true;
            let entry;
            try {
              entry = await spec.merge(survivor.id, merged.id, patch);
            } catch {
              btn.disabled = false;
              toast('合并失败，请检查网络连接', { icon: 'wifiOff' });
              return;
            }
            modal.close();
            toast(`已合并至 ${survivor.name}`, {
              icon: 'merge',
              action: entry && {
                label: '撤销',
                onClick: () => store.restoreTrash(entry.id)
                  .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' })),
              },
            });
          },
        }, '确认合并')
      )
    );

    if (focusKey) {
      body.querySelector(`[data-focus-key=${CSS.escape(focusKey)}]`)?.focus();
    }
  }

  render();
  return modal;
}

/* ---------- review ---------- */

export function openDuplicatesReview() {
  const body = el('div');

  function pairRow(kind, pair) {
    const spec = KINDS[kind];
    const line = (r) => el('div.dupe-line', {},
      kind === 'contact' ? avatar(r.name) : el('span.avatar.square', { 'aria-hidden': 'true', html: icon('building', 16, 1.8) }),
      el('div.grow.min0', {},
        el('div.title', {}, r.name || '未命名'),
        el('div.sub', {}, spec.sub(r) || addedOn(r))
      )
    );
    return el('div.dupe-pair', {},
      el('div.grow.min0', {},
        line(pair.a),
        line(pair.b),
        el('div.chip-row.dupe-reasons', {}, pair.reasons.map((r) =>
          el('span.chip.static', {}, REASON_LABELS[r] || r)))
      ),
      el('button.btn.btn-ghost.btn-sm', {
        html: icon('merge', 14, 2),
        dataset: { focusKey: `merge-${pair.a.id}-${pair.b.id}` },
        onclick: () => openMergeForm(kind, pair.a, pair.b),
      }, ' 合并…')
    );
  }

  function render() {
    // The list is rebuilt under whatever the keyboard was on; a pair that
    // survives the change keeps its row, so hand it back - the same
    // bargain the merge form above strikes.
    const focusKey = body.contains(document.activeElement)
      ? document.activeElement.dataset?.focusKey : null;
    clear(body);
    const contactPairs = contactDuplicates(store.contacts);
    const companyPairs = companyDuplicates(store.companies);
    const restoreFocus = () => {
      if (focusKey) body.querySelector(`[data-focus-key=${CSS.escape(focusKey)}]`)?.focus();
    };

    if (!contactPairs.length && !companyPairs.length) {
      body.append(el('div.all-clear', { html: icon('check', 18, 2.4) },
        el('span', {}, '未发现疑似重复项，所有联系人与企业客户均唯一。')));
      return;
    }
    if (contactPairs.length) {
      body.append(
        el('h3.csv-preview-title', {}, `线索 (${contactPairs.length})`),
        el('div.dupe-list', {}, contactPairs.map((p) => pairRow('contact', p)))
      );
    }
    if (companyPairs.length) {
      body.append(
        el('h3.csv-preview-title', {}, `企业客户 (${companyPairs.length})`),
        el('div.dupe-list', {}, companyPairs.map((p) => pairRow('company', p)))
      );
    }
    restoreFocus();
  }

  render();
  /* The review is a reading of the data, so it follows the data rather
     than only the merges it starts itself. A merge undone from its toast
     puts the pair back while this is still open, and the list said "No
     possible duplicates" over a leads page that plainly said otherwise -
     with no way to ask again short of closing and reopening. */
  const onChange = () => render();
  store.addEventListener('change', onChange);
  return openModal({
    title: '疑似重复记录',
    wide: true,
    onClose: () => store.removeEventListener('change', onChange),
    content: el('div', {},
      el('p.settings-note.sheet-note', {},
        '系统已对大小写和标点进行标准化处理，并按相同邮箱、姓名、电话（线索）或名称、官网域名（企业）进行匹配。'),
      body
    ),
  });
}
