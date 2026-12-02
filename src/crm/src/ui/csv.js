/**
 * CSV export and the import wizard.
 *
 * Import is deliberately three small steps - what am I importing, which
 * column is which, does this preview look right - because the alternative
 * is a founder pasting their whole pipeline into a black box.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { downloadFile, pickFile } from './download.js';
import { store } from '../lib/store.js';
import { requiredMark } from './bits.js';
import { stageInfo } from '../lib/forecast.js';
import { todayISO } from '../lib/util.js';
import {
  parseCSV, exportSet, EXPORT_SETS, IMPORT_KINDS, importFieldsFor, autoMap, mapRows,
  unguardFormula,
} from '../lib/csv.js';

/** Ids become names on the way out - a spreadsheet can't follow a uuid. */
export function exportContext() {
  return {
    companyName: (id) => store.companyById(id)?.name || '',
    contactName: (id) => store.contactById(id)?.name || '',
    dealName: (id) => store.dealById(id)?.name || '',
    stageLabel: (id) => stageInfo(id, store.stages()).label,
    lastContacted: (id) => store.lastContactedAt(id) || '',
    // One column per custom field, under the name the user gave it.
    customFields: (key) => store.customFields(key),
  };
}

const rowCount = (key) => EXPORT_SETS[key].rows(store).length;

export function openCSVExport() {
  const modal = openModal({
    title: '导出为 CSV',
    content: el('div', {},
      el('p.settings-note.sheet-note', {}, '按数据类型分别导出为 CSV 表格文件。'),
      el('div.settings-list', {}, Object.entries(EXPORT_SETS).map(([key, set]) => {
        const n = rowCount(key);
        return el('button.settings-row', {
          type: 'button',
          disabled: !n,
          onclick: () => {
            // The BOM is for Excel, which otherwise guesses a legacy codepage
            // and mangles accented names; parseCSV strips it on the way back.
            downloadFile(`crm-${key}-${todayISO()}.csv`,
              `﻿${exportSet(key, store, exportContext())}`, 'text/csv');
            modal.close();
            toast(`已导出 ${set.label}`, { icon: 'fileDown' });
          },
        },
          el('span.row-ic', { html: icon(set.icon, 20, 1.8) }),
          el('div.grow', {},
            el('div.title', {}, set.label),
            el('div.sub', {}, n ? `共 ${n} 条记录` : '暂无可导出数据')
          ),
          el('span.row-chev', { html: icon('fileDown', 18) })
        );
      }))
    ),
  });
  return modal;
}

/* ---------- import ---------- */

export function openCSVImport() {
  const modal = openModal({
    title: '从 CSV 导入',
    content: el('div', {},
      el('p.settings-note.sheet-note', {}, '请选择此文件包含的数据类型。导入会追加到现有数据中，不会清空原数据。'),
      el('div.settings-list', {}, IMPORT_KINDS.map((kind) => el('button.settings-row', {
        type: 'button',
        onclick: () => { modal.close(); pickCSV(kind); },
      },
        el('span.row-ic', { html: icon(kind.icon, 20, 1.8) }),
        el('div.grow', {},
          el('div.title', {}, kind.label),
          el('div.sub', {}, `按${kind.matchOn}匹配已有记录`)
        ),
        el('span.row-chev', { html: icon('chevR', 18) })
      )))
    ),
  });
  return modal;
}

function pickCSV(kind) {
  pickFile('.csv,text/csv,text/plain', async (file) => {
    let rows;
    try {
      rows = parseCSV(await file.text());
    } catch {
      toast('无法读取该文件', { icon: 'alert' });
      return;
    }
    if (rows.length < 2) {
      toast('该文件中没有数据行', { icon: 'alert' });
      return;
    }
    openMapping(kind, rows, file.name);
  });
}

function openMapping(kind, rows, filename) {
  // The user's own fields are columns like any other, matched by name.
  const fields = importFieldsFor(kind.key, store.customFields(kind.key));
  // Unguarded, the way the data cells are: a header the export prefixed
  // against a spreadsheet formula should match its field by name again, and
  // read back to the user as the name they gave it.
  const headers = rows[0].map((h, i) =>
    unguardFormula(String(h || '').trim()) || `第 ${i + 1} 列`);
  const mapping = autoMap(headers, fields);
  let update = true;

  const preview = el('div.csv-preview');
  const summary = el('p.settings-note');

  /** First non-empty value in a column, to show what it holds. */
  const sampleFor = (index) => {
    for (let r = 1; r < Math.min(rows.length, 12); r++) {
      const value = String(rows[r][index] ?? '').trim();
      if (value) return value.length > 24 ? `${value.slice(0, 24)}…` : value;
    }
    return '';
  };

  function renderPreview() {
    clear(preview);
    const mapped = mapRows(rows.slice(0, 4), mapping);
    const used = fields.filter((f) => mapping[f.key] >= 0);
    const skipped = mapped.filter((r) => !String(r.name || '').trim()).length;

    clear(summary);
    summary.append(`${filename} 共 ${rows.length - 1} 行数据`
      + (used.length ? ` · 已映射 ${used.length} 列` : '')
      + (mapping.name >= 0 ? '' : ' · 请先选择名称列以继续'));

    if (!used.length) return;
    preview.append(el('div.table-wrap.flush', {},
      el('table.data-table', {},
        el('thead', {}, el('tr', {}, used.map((f) => el('th', { scope: 'col' }, f.label)))),
        el('tbody', {}, mapped.map((row) => el('tr', {},
          used.map((f) => el('td', {}, row[f.key] || '–')))))
      )
    ));
    if (skipped) {
      preview.append(el('p.field-hint', {}, `其中 ${skipped} 行缺少名称，将被跳过。`));
    }
  }

  const fieldRows = fields.map((field) => {
    const select = el('select.select', {
      'aria-label': `选择${field.label}对应的列`,
      onchange: () => {
        mapping[field.key] = Number(select.value);
        renderPreview();
        syncMergeRow();
        importBtn.disabled = mapping.name < 0;
      },
    },
      el('option', { value: '-1', selected: mapping[field.key] < 0 }, '不导入'),
      headers.map((h, i) => {
        const sample = sampleFor(i);
        return el('option', { value: String(i), selected: mapping[field.key] === i },
          sample ? `${h}  ·  ${sample}` : h);
      })
    );
    return el('div.csv-field', {},
      el('span.csv-field-label', {},
        field.label,
        field.required && requiredMark()),
      el('div.select-wrap', {}, select)
    );
  });

  const importBtn = el('button.btn.btn-primary', {
    type: 'button',
    disabled: mapping.name < 0,
    onclick: async () => {
      importBtn.disabled = true;
      const records = mapRows(rows, mapping);
      try {
        // A big paste deserves the same safety net as a JSON import.
        await store.saveSnapshot('csv');
        const result = await store.importRecords(kind.key, records, { update: canMatch() && update });
        modal.close();
        showSummary(kind, result);
      } catch (err) {
        console.error(err);
        importBtn.disabled = false;
        toast('导入失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  }, '开始导入');

  /* The merge needs a column to match rows against - the email column for
     leads, the name for companies and deals. A file without one left this
     switch on and doing nothing: every re-import of the same spreadsheet
     added the whole list again, under a promise on screen that it
     wouldn't. Say so, and switch it off rather than lie about it. */
  const matchField = fields.find((f) => f.key === kind.matchKey);
  const canMatch = () => mapping[kind.matchKey] >= 0;

  const updateSub = el('div.sub');
  const updateToggle = el('button.switch', {
    type: 'button',
    role: 'switch',
    id: 'csv-update',
    onclick: () => {
      update = !update;
      syncMergeRow();
    },
  }, el('span.switch-knob', { 'aria-hidden': 'true' }));

  function syncMergeRow() {
    const on = update && canMatch();
    updateToggle.classList.toggle('on', on);
    updateToggle.setAttribute('aria-checked', String(on));
    updateToggle.disabled = !canMatch();
    updateSub.textContent = canMatch()
      ? `按${kind.matchOn}匹配到已有${kind.one}时，将更新该记录而非重复创建。`
      : `请先映射“${matchField.label}”列以启用去重更新；未映射时每行都会作为新${kind.one}导入。`;
  }

  const modal = openModal({
    title: `导入${kind.label}`,
    wide: true,
    content: el('div.csv-mapping', {},
      summary,
      el('div.csv-fields', {}, fieldRows),
      el('div.switch-row.csv-merge', {},
        el('div.grow.min0', {},
          el('label.title', { for: 'csv-update' }, '更新已存在的记录'),
          updateSub
        ),
        updateToggle
      ),
      el('h3.csv-preview-title', {}, '数据预览'),
      preview,
      el('div.form-actions', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        el('div.grow'),
        importBtn
      )
    ),
  });

  renderPreview();
  syncMergeRow();
  return modal;
}

function showSummary(kind, result) {
  const line = (label, value, tone = '') => el('div.csv-result-row', {},
    el('span.grow', {}, label),
    el('span', { className: `csv-result-value ${tone}` }, String(value))
  );
  const modal = openModal({
    title: '导入完成',
    content: el('div', {},
      el('div.csv-results', {},
        line(`新增${kind.label}`, result.added, 'good'),
        result.updated > 0 && line(`更新${kind.label}`, result.updated),
        result.companiesCreated > 0 && line('自动创建企业客户', result.companiesCreated),
        result.skipped > 0 && line('已跳过（缺少名称）', result.skipped, 'muted')
      ),
      el('p.settings-note.mt-sm', {}, '导入前的数据快照已自动保存，可在“系统设置 → 恢复之前的数据”中回滚。'),
      el('div.row.row-end.mt-sm', {},
        el('button.btn.btn-primary', { type: 'button', onclick: () => modal.close() }, '完成')
      )
    ),
  });
  toast(`已导入 ${result.added + result.updated} 条记录`,
    { icon: 'fileUp' });
}
