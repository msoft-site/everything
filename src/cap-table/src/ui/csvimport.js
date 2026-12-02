/**
 * Import from CSV: the road in for the company that already has a cap table
 * somewhere - a spreadsheet, another platform, a lawyer's Excel export.
 *
 * A three-step wizard: pick what the file holds (stakeholders or
 * securities) and load it; match its columns to CapTable fields, with
 * auto-matching doing the obvious part; then a dry-run preview of exactly
 * what will be created - per-row errors called out, duplicates skipped,
 * unknown share classes offered for creation - before anything is written.
 * The import is additive and goes through the store, so the optimistic-write
 * rollback and the activity log apply like everywhere else.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, segmented, flagInvalid } from './bits.js';
import { store, isRefusal } from '../lib/store.js';
import {
  parseCSV, autoMatch, headerRowIndex, STAKEHOLDER_FIELDS, SECURITY_FIELDS,
  buildStakeholderPlan, buildSecurityPlan,
  STAKEHOLDER_TEMPLATE, SECURITY_TEMPLATE,
  authorizedOverruns,
} from '../lib/csvimport.js';
import { toCSV, downloadFile } from '../lib/util.js';
import { shares as fmtShares, dateLong } from '../lib/format.js';

/* Rows of problems the preview lists before it just becomes a wall. The count
   above the table is the whole number either way, and a line under it says
   what did not fit - the same rule the search dialog's group headings follow,
   rather than truncating in silence. */
const MAX_ERROR_ROWS = 50;

/* Ceilings on the file, before it is read and before it is planned. The
   JSON import caps its file at 20 MB because nothing caps the records a
   collection can hold, and a hundred-thousand-security cap table is rewritten
   across dozens of KV parts on every later edit; this wizard was a second
   door to the same state with no ceiling at all. A spreadsheet of ten
   thousand rows is a few hundred kilobytes; the byte limit catches a
   mis-picked file, the row limit a file this app would choke on. */
const MAX_FILE_BYTES = 10 * 1_048_576;
const MAX_ROWS = 10_000;

// "Stakeholder, Security type, and Date", not "Stakeholder and Security type and Date".
const listed = (words) => words.join('、');

export function openCsvImport({ onDone = null } = {}) {
  const state = {
    step: 'pick',          // 'pick' | 'map' | 'preview'
    type: 'stakeholders',  // 'stakeholders' | 'securities'
    fileName: '',
    headers: [],
    rows: [],
    mapping: {},
    createClasses: true,
  };

  const body = el('div');
  const modal = openModal({ title: '从 CSV 导入', content: body, wide: true });

  const fields = () => (state.type === 'stakeholders' ? STAKEHOLDER_FIELDS : SECURITY_FIELDS);

  const plan = () => (state.type === 'stakeholders'
    ? buildStakeholderPlan(state.rows, state.mapping, { stakeholders: store.stakeholders })
    : buildSecurityPlan(state.rows, state.mapping, {
      classes: store.classes, stakeholders: store.stakeholders, securities: store.securities, plans: store.plans,
      splits: store.company.splits || [],
    }));

  /* ---------- Step 1: what and which file ---------- */

  function renderPick() {
    const typeHint = el('p.field-hint', {});
    const syncTypeHint = () => {
      typeHint.hidden = state.type !== 'securities';
      typeHint.textContent = '证券记录按姓名关联股东，建议先导入股东名单。';
    };
    const seg = segmented([
      { value: 'stakeholders', label: '股东与持股人' },
      { value: 'securities', label: '证券记录' },
    ], {
      label: '文件内容类型', value: state.type, wide: true,
      onSelect: (value) => { state.type = value; syncTypeHint(); },
    });
    syncTypeHint();

    const fileInput = el('input', {
      type: 'file', accept: '.csv,text/csv', 'aria-label': 'CSV 文件',
      style: { display: 'none' },
      onchange: (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > MAX_FILE_BYTES) {
          toast(`该文件大小为 ${Math.ceil((file.size / 1_048_576) * 10) / 10} MB，超出了 CSV 导入上限（${MAX_FILE_BYTES / 1_048_576} MB）`, { icon: 'alert' });
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          let rows;
          try {
            rows = parseCSV(reader.result, { maxRows: MAX_ROWS });
          } catch (err) {
            toast(err.message, { icon: 'alert' });
            return;
          }
          const headerAt = headerRowIndex(rows);
          if (rows.length - headerAt < 2) {
            toast('该文件表头下没有可导入的数据行', { icon: 'alert' });
            return;
          }
          state.fileName = file.name;
          state.headers = rows[headerAt];
          state.rows = rows.slice(headerAt + 1);
          state.mapping = autoMatch(state.headers, fields());
          state.step = 'map';
          render();
        };
        reader.onerror = () => toast('无法读取该文件', { icon: 'alert' });
        reader.readAsText(file);
      },
    });

    append(clear(body), [
      el('p.confirm-message', {},
        '无需手工逐条录入，快速导入现有股权架构表。本操作为增量追加，不会覆盖或清空现有数据，已存在的股东将自动跳过。'),
      el('div.field', {},
        el('span.field-label', {}, '文件内容类型'), seg, typeHint),
      fileInput,
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '12px' },
        html: icon('upload', 15, 2),
        onclick: () => fileInput.click(),
      }, ' 选择 CSV 文件'),
      el('div.row', { style: { marginTop: '14px', justifyContent: 'center', flexWrap: 'wrap' } },
        el('button.btn.btn-ghost', {
          type: 'button', html: icon('file-down', 14, 2),
          onclick: () => downloadFile('stakeholders-template.csv', toCSV(STAKEHOLDER_TEMPLATE), 'text/csv'),
        }, ' 下载股东模板'),
        el('button.btn.btn-ghost', {
          type: 'button', html: icon('file-down', 14, 2),
          onclick: () => downloadFile('securities-template.csv', toCSV(SECURITY_TEMPLATE), 'text/csv'),
        }, ' 下载证券模板')),
    ]);
  }

  /* ---------- Step 2: map columns ---------- */

  function renderMap() {
    const pickers = new Map();
    const selects = fields().map((f) => {
      const select = el('select.select', {
        'aria-label': `对应“${f.label}”的列`,
        onchange: (e) => {
          const v = e.target.value;
          state.mapping[f.key] = v === '' ? null : Number(v);
        },
      },
        el('option', { value: '', selected: state.mapping[f.key] === null || state.mapping[f.key] === undefined }, '文件中无此列'),
        state.headers.map((h, i) => el('option', {
          value: String(i), selected: state.mapping[f.key] === i,
        }, !h ? `第 ${i + 1} 列` : state.headers.indexOf(h) !== state.headers.lastIndexOf(h) ? `${h}（第 ${i + 1} 列）` : h)));
      pickers.set(f.key, select);
      return field(`${f.label}${f.required ? '' : '（选填）'}`, el('div.select-wrap', {}, select));
    });

    append(clear(body), [
      el('p.confirm-message', {},
        `${state.fileName} · 共 ${state.rows.length} 行数据。请将文件中的列与系统字段进行对应（常见表头已自动匹配）。`),
      el('div.form-grid', {}, selects),
      el('div.row', { style: { marginTop: '10px' } },
        el('button.btn.btn-ghost', {
          type: 'button', style: { flex: '1', padding: '12px' },
          onclick: () => { state.step = 'pick'; render(); },
        }, '上一步'),
        el('button.btn.btn-primary', {
          type: 'button', style: { flex: '2', padding: '12px' },
          onclick: () => {
            const missing = fields().filter((f) => f.required
              && (state.mapping[f.key] === null || state.mapping[f.key] === undefined));
            if (missing.length) {
              for (const f of missing) flagInvalid(pickers.get(f.key));
              pickers.get(missing[0].key)?.focus();
              toast(`请为必填字段选择对应列：${listed(missing.map((f) => f.label))}`, { icon: 'alert' });
              return;
            }
            state.step = 'preview';
            render();
          },
        }, '预览导入结果')),
    ]);
  }

  /* ---------- Step 3: dry-run preview, then commit ---------- */

  function renderPreview() {
    const p = plan();
    const creates = p.creates;
    const errors = p.errors;
    const skips = p.skips || [];
    const newClasses = p.newClasses || [];

    const summaryLine = (ic, text, cls = '') => el(`div.small${cls}`, { style: { display: 'flex', gap: '6px', alignItems: 'center', margin: '3px 0' } },
      el('span', { html: icon(ic, 14, 2), style: { display: 'inline-flex' } }), el('span', {}, text));

    let importable = creates;
    const countLine = el('span');
    const importBtn = el('button.btn.btn-primary', {
      type: 'button', style: { flex: '2', padding: '12px' },
    });
    const syncImportable = () => {
      const blocked = newClasses.length > 0 && !state.createClasses;
      importable = blocked
        ? creates.filter((c) => !newClasses.some((n) => n.toLowerCase() === (c.className || '').toLowerCase()))
        : creates;
      const noun = state.type === 'stakeholders' ? '位股东' : '项证券';
      countLine.textContent =
        `共 ${fmtShares(state.rows.length)} 行数据，将新增 ${fmtShares(importable.length)} 条记录`;
      importBtn.disabled = state.busy || importable.length === 0;
      importBtn.textContent = importable.length
        ? `确认导入 ${fmtShares(importable.length)} ${noun}`
        : '无可导入记录';
    };
    syncImportable();

    const backBtn = el('button.btn.btn-ghost', {
      type: 'button', style: { flex: '1', padding: '12px' },
      onclick: () => { state.step = 'map'; render(); },
    }, '上一步');
    const classCheck = newClasses.length ? el('input', {
      type: 'checkbox', checked: state.createClasses,
      onchange: (e) => { state.createClasses = e.target.checked; syncImportable(); },
    }) : null;
    importBtn.addEventListener('click', async () => {
      if (state.busy) return;
      importBtn.disabled = true;
      backBtn.disabled = true;
      if (classCheck) classCheck.disabled = true;
      state.busy = true;
      try {
        const result = state.type === 'stakeholders'
          ? await store.importRecords({ stakeholders: importable })
          : await store.importRecords({
            securities: importable,
            classNames: state.createClasses ? newClasses : [],
          });
        store.logActivity(state.type === 'stakeholders'
          ? `已从 ${state.fileName} 导入 ${result.stakeholders} 位股东`
          : `已从 ${state.fileName} 导入 ${result.securities} 项证券`, 'upload');
        toast('导入完成');
        modal.close();
        onDone?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '导入失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        state.busy = false;
        syncImportable();
        backBtn.disabled = false;
        if (classCheck) classCheck.disabled = false;
      }
    });

    append(clear(body), [
      el('p.confirm-message', {},
        '当前尚未写入任何数据，以下为本次导入预览。'
        + (store.hasData ? '导入前系统将自动创建恢复点，可随时在“设置”中整批回滚。' : '')),
      el('div', { style: { marginBottom: '12px' } },
        summaryLine('check', countLine),
        ...[['股权架构表中已存在', '股权架构表中已存在'], ['文件内前序行已存在', '与文件前序行重复']].map(([reason, said]) => {
          const these = skips.filter((k) => k.reason === reason);
          return these.length
            ? summaryLine('info', `已跳过 ${fmtShares(these.length)} 行：${said}（${these.slice(0, 4).map((k) => k.name).join('、')}${these.length > 4 ? ' 等' : ''}）`)
            : null;
        }),
        p.repeated ? summaryLine('info', `有 ${fmtShares(p.repeated)} 行与现有证券记录高度一致（相同股东、类型、数量与日期），导入后会作为新记录重复创建`, '.warn') : null,
        p.presplit ? summaryLine('info', `有 ${fmtShares(p.presplit.rows)} 行日期早于 ${dateLong(p.presplit.split.date)} 的 `
          + `${p.presplit.split.num}:${p.presplit.split.den} 拆股。系统按当前拆股后的口径读取股数与价格，查询拆股前日期时会自动折算回拆前口径`, '.warn') : null,
        errors.length ? summaryLine('alert', `有 ${fmtShares(errors.length)} 行存在错误，将不会导入`, '.warn') : null,
        ...(state.type === 'securities' ? authorizedOverruns(store.db, creates) : []).map((hit) => summaryLine('alert',
          `本次导入后，${hit.name} 将超出其法定授权股数（${fmtShares(hit.authorized)} 股）达 ${fmtShares(hit.over)} 股。`
          + '如需增发授权股数，请在签署章程修正案后于“股份类别”中调高授权股数。', '.warn'))),

      newClasses.length ? el('label.check-row', { style: { margin: '2px 0 12px' } },
        classCheck,
        el('span', {}, `自动创建缺失的股份类别：${newClasses.join('、')}`)) : null,

      errors.length ? el('div', {},
        el('div.table-wrap', {
          tabindex: 0, role: 'region', 'aria-label': '存在错误的数据行',
          style: { margin: '0 0 6px', maxHeight: '200px', overflowY: 'auto' },
        },
          el('table.data', { style: { minWidth: '0' } },
            el('thead', {}, el('tr', {},
              el('th', { scope: 'col' }, '行号'),
              el('th', { scope: 'col' }, '问题说明'))),
            el('tbody', {}, errors.slice(0, MAX_ERROR_ROWS).map((e2) => el('tr', {},
              el('td', {}, String(e2.line)),
              el('td', {}, e2.message)))))),
        errors.length > MAX_ERROR_ROWS
          ? el('p.field-hint', { style: { margin: '0 0 14px' } },
            `另有 ${fmtShares(errors.length - MAX_ERROR_ROWS)} 行存在问题。请先修正以上错误后重新导入以查看其余错误。`)
          : el('div', { style: { height: '8px' } })) : null,

      el('div.row', {},
        backBtn,
        importBtn),
    ]);
  }

  function render() {
    if (state.busy) return;
    if (state.step === 'pick') renderPick();
    else if (state.step === 'map') renderMap();
    else renderPreview();
    modal.panel.scrollTop = 0;
    /* A step swap replaces everything in the panel, the control that asked for
       it included - so keyboard focus lands on the document body, and a screen
       reader is left with nothing to read on the step it just moved to. The
       dialog itself is where to put it back: the next step's own first control
       is "Back", which is not where anyone means to be after pressing forward.
       Harmless on the first render, which openModal's own focus follows. */
    modal.panel.focus({ preventScroll: true });
  }

  render();
}
