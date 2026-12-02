/**
 * Getting data in: restoring a Contract Manager export, and importing a
 * spreadsheet.
 *
 * Both paths show what will happen before anything is written — a restore
 * says what it is about to replace, and a CSV import shows the first rows
 * parsed with the current column mapping, so a wrong guess is visible while
 * it is still free to fix.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { uid, formatBytes, DOT } from '../lib/util.js';
import {
  parseTable, guessMapping, buildImport, previewFields, localeDateOrder,
  IMPORT_FIELDS, sniffDelimiter,
} from '../lib/csv.js';
import { field, select } from './bits.js';

const PREVIEW_ROWS = 3;

/** Far past any real contract book; the point is to refuse before the tab hangs. */
const MAX_CSV_BYTES = 10 * 1024 * 1024;

/** Read a picked file as text; every import path starts here. */
function readText(file) {
  return file.text ? file.text() : new Response(file).text();
}

/* ------------------------------------------------------------------ */
/* Restore from an export                                              */
/* ------------------------------------------------------------------ */

export function openRestore() {
  const body = el('div');
  const fileInput = el('input', {
    type: 'file', accept: '.json,application/json', style: { display: 'none' },
    onchange: async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await readText(file));
      } catch {
        renderProblem('无法解析该 JSON 文件，请选择由本应用导出的备份文件。');
        return;
      }
      if (data?.app !== 'contract-manager' || !Array.isArray(data.contracts)) {
        renderProblem('该 JSON 文件并非由「合同管理」导出，为保障数据安全无法恢复。');
        return;
      }
      renderSummary(data, file.name);
    },
  });

  function renderPick() {
    clear(body);
    append(body, [
      el('p.modal-note', {},
        '请选择此前由本应用导出的 JSON 备份文件，其中包含您的合同、联系人与偏好设置。'),
      el('button.btn.btn-primary.btn-block', {
        html: icon('fileUp', 15, 2),
        onclick: () => fileInput.click(),
      }, ' 选择备份文件'),
      fileInput,
      el('p.field-hint', { style: { marginTop: '12px' } },
        'JSON 备份不包含已上传的合同附件，附件保留在本地存储中。恢复后将自动重新关联仍存在的附件文件。'),
    ]);
  }

  function renderProblem(message) {
    clear(body);
    append(body, [
      el('div.callout.callout-danger', {},
        el('span', { html: icon('warning', 18, 2) }),
        el('div', {}, message)),
      el('button.btn.btn-primary.btn-block', { onclick: renderPick }, '重新选择文件'),
      fileInput,
    ]);
  }

  function renderSummary(data, filename) {
    clear(body);
    const contracts = data.contracts.length;
    const contacts = Array.isArray(data.contacts) ? data.contacts.length : 0;
    const exportedAt = data.exportedAt ? new Date(data.exportedAt).toLocaleString('zh-CN') : null;
    const current = store.contracts.length + store.contacts.length;

    const restore = el('button.btn.btn-primary.btn-block', {
      onclick: async () => {
        if (current > 0) {
          const ok = await confirmDialog({
            title: '替换全部现有数据？',
            message: `当前应用中的 ${store.contracts.length} 份合同和 ${store.contacts.length} 位联系人将被移除，并替换为该备份文件的内容。此操作不可撤销。`,
            confirmLabel: '全部替换',
          });
          if (!ok) return;
        }
        restore.disabled = true;
        try {
          await store.importAll(data);
          modal.close();
          toast(`已恢复 ${contracts} 份合同`, { icon: 'undo' });
        } catch (err) {
          console.error(err);
          restore.disabled = false;
          toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, `恢复 ${contracts} 份合同与 ${contacts} 位联系人`);

    append(body, [
      el('div.callout.callout-ok', {},
        el('span', { html: icon('done', 18, 2) }),
        el('div', {},
          el('strong', {}, filename),
          el('div.callout-sub', {},
            `${contracts} 份合同，${contacts} 位联系人${exportedAt ? `${DOT}导出于 ${exportedAt}` : ''}`))),
      current > 0
        ? el('p.modal-note', {}, '恢复备份会完全替换当前应用中的数据，而不是追加合并。')
        : el('p.modal-note', {}, '当前应用为空，不会覆盖任何现有数据。'),
      restore,
      el('button.btn.btn-ghost.btn-block', { style: { marginTop: '8px' }, onclick: renderPick }, '换一个文件'),
      fileInput,
    ]);
  }

  renderPick();
  const modal = openModal({ title: '从备份恢复', content: body });
  return modal;
}

/* ------------------------------------------------------------------ */
/* Import a spreadsheet                                                */
/* ------------------------------------------------------------------ */

export function openCsvImport() {
  const body = el('div');
  let table = { headers: [], rows: [] };
  let mapping = {};
  let dateOrder = localeDateOrder();

  const fileInput = el('input', {
    type: 'file', accept: '.csv,.tsv,text/csv,text/plain', style: { display: 'none' },
    onchange: async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      // Parsing is a character-at-a-time pass on the main thread; a file this
      // far outside "a spreadsheet of contracts" would lock the tab up rather
      // than import anything.
      if (file.size > MAX_CSV_BYTES) {
        renderProblem(`该文件大小为 ${formatBytes(file.size)}，CSV 导入最大支持 ${formatBytes(MAX_CSV_BYTES)}。`);
        return;
      }
      let text;
      try {
        text = await readText(file);
      } catch {
        renderProblem('无法读取该文件，请重新选择。');
        return;
      }
      table = parseTable(text);
      if (!table.headers.length || !table.rows.length) {
        renderProblem('该文件中没有可导入的数据行，至少需要包含一行表头和一条合同记录。');
        return;
      }
      mapping = guessMapping(table.headers);
      renderMapping(file.name, sniffDelimiter(text));
    },
  });

  function renderPick() {
    clear(body);
    append(body, [
      el('p.modal-note', {},
        '请将电子表格另存为 CSV 格式后在此选择，第一行须为列标题。'),
      el('button.btn.btn-primary.btn-block', {
        html: icon('fileUp', 15, 2),
        onclick: () => fileInput.click(),
      }, ' 选择 CSV 文件'),
      fileInput,
      el('p.field-hint', { style: { marginTop: '12px' } },
        '导入的合同会追加到现有台账中，不会修改已有数据；未映射的列会自动保留在合同备注里。'),
    ]);
  }

  function renderProblem(message) {
    clear(body);
    append(body, [
      el('div.callout.callout-danger', {},
        el('span', { html: icon('warning', 18, 2) }),
        el('div', {}, message)),
      el('button.btn.btn-primary.btn-block', { onclick: renderPick }, '重新选择文件'),
      fileInput,
    ]);
  }

  function renderMapping(filename, delimiter) {
    clear(body);
    const columnOptions = [
      { value: '', label: '不导入' },
      ...table.headers.map((h, i) => ({ value: String(i), label: h || `第 ${i + 1} 列` })),
    ];

    const preview = el('div.import-preview');
    const rowsField = el('div');

    const importOptions = () => ({
      existingContacts: store.contacts,
      dateOrder,
      currency: store.settings.currency,
      noticeDefault: store.settings.noticeDefault,
    });

    /* One pass over the sheet per change, not three: the preview and the
       button both read the same build. */
    const refresh = () => {
      const options = importOptions();
      const { contracts, skipped } = buildImport(table, mapping, options);

      clear(preview);
      for (const row of table.rows.slice(0, PREVIEW_ROWS)) {
        const { shown, problems } = previewFields(row, mapping, table.headers, options);
        preview.append(el('div.import-card', {},
          problems.length
            ? el('div.import-problem', { html: icon('warning', 13, 2.2) }, ` 将跳过：${problems.join('；')}`)
            : null,
          el('dl.import-fields', {}, shown.map(([label, value]) =>
            el('div', {}, el('dt', {}, label), el('dd', {}, value))))
        ));
      }
      if (skipped.length) {
        preview.append(el('p.import-skipped', {},
          `共 ${table.rows.length} 行中有 ${skipped.length} 行暂无法导入：${skipped.slice(0, 3).map((s) => `第 ${s.row} 行（${s.reasons[0]}）`).join('、')}${skipped.length > 3 ? '等' : ''}`));
      }

      importBtn.textContent = contracts.length
        ? `导入 ${contracts.length} 份合同`
        : '暂无可导入记录';
      importBtn.disabled = contracts.length === 0;
    };

    /*
     * The mapping step is fourteen identical dropdowns, and which contract
     * field each one fills is said only by the label beside it. Untied, that
     * label was decoration: a screen reader read fourteen "Not imported"
     * combo boxes in a row with nothing to tell Title from Notes, and on a
     * phone — where the label sits directly above its select — pressing it
     * did nothing.
     */
    for (const f of IMPORT_FIELDS) {
      const sel = select(columnOptions,
        mapping[f.key] === undefined || mapping[f.key] === null ? '' : String(mapping[f.key]));
      sel.id = `map-${f.key}`;
      sel.addEventListener('change', () => {
        if (sel.value === '') delete mapping[f.key];
        else mapping[f.key] = Number(sel.value);
        refresh();
      });
      rowsField.append(el('div.map-row', {},
        el('label.map-label', { htmlFor: sel.id }, f.label,
          f.required ? el('span.map-required', {}, ' 必填') : null),
        el('div.select-wrap.grow', {}, sel)
      ));
    }

    const orderSel = select([
      { value: 'dmy', label: '日 / 月 / 年（31/01/2026）' },
      { value: 'mdy', label: '月 / 日 / 年（01/31/2026）' },
    ], dateOrder);
    orderSel.addEventListener('change', () => { dateOrder = orderSel.value; refresh(); });

    const importBtn = el('button.btn.btn-primary.btn-block', {
      onclick: async () => {
        const { contracts, newContacts, skipped } = buildImport(table, mapping, importOptions());
        if (!contracts.length) {
          toast('当前列映射下没有可导入的数据行', { icon: 'info' });
          return;
        }
        importBtn.disabled = true;
        try {
          // Ids are minted here rather than by saving each contact in turn, so
          // the contracts can be linked before anything is written. A sheet
          // with 150 counterparties used to cost 150 sequential round-trips,
          // each rewriting the whole contacts file and re-rendering every view;
          // it is now one write per file and one render.
          const created = newContacts.map((c) => ({ id: uid(), name: c.name }));
          const byName = new Map(store.contacts.map((c) => [c.name.trim().toLowerCase(), c.id]));
          for (const c of created) byName.set(c.name.trim().toLowerCase(), c.id);
          const ready = contracts.map(({ contactName, ...c }) => ({
            ...c,
            contactId: contactName ? byName.get(contactName.trim().toLowerCase()) || null : null,
          }));
          await store.importAll({ contracts: ready, contacts: created }, { mode: 'merge' });
          modal.close();
          renderDone(contracts.length, newContacts.length, skipped);
        } catch (err) {
          console.error(err);
          importBtn.disabled = false;
          toast('导入失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, '开始导入');

    refresh();

    append(body, [
      el('p.modal-note', {},
        `${filename}：共 ${table.rows.length} 行、${table.headers.length} 列${delimiter !== ',' ? `，分隔符为“${delimiter === '\t' ? '制表符' : delimiter}”` : ''}。`),
      el('h3.card-title', { style: { marginBottom: '8px' } }, '匹配字段列'),
      rowsField,
      field('文件中的日期格式顺序', orderSel, {
        hint: '仅影响类似 03/04/2026 的纯数字日期识别。',
      }),
      el('h3.card-title', { style: { margin: '16px 0 8px' } },
        `前 ${Math.min(PREVIEW_ROWS, table.rows.length)} 行导入预览`),
      preview,
      importBtn,
      el('button.btn.btn-ghost.btn-block', { style: { marginTop: '8px' }, onclick: renderPick }, '换一个文件'),
      fileInput,
    ]);
  }

  function renderDone(imported, contactsCreated, skipped) {
    const doneBody = el('div');
    append(doneBody, [
      el('div.callout.callout-ok', {},
        el('span', { html: icon('done', 18, 2) }),
        el('div', {},
          el('strong', {}, `已成功导入 ${imported} 份合同`),
          contactsCreated
            ? el('div.callout-sub', {}, `并根据签约方列自动创建了 ${contactsCreated} 位新联系人。`)
            : null)),
      skipped.length
        ? el('div', {},
          el('h3.card-title', { style: { margin: '4px 0 8px' } }, `已跳过 ${skipped.length} 行`),
          el('div.list', {}, skipped.map((s) =>
            el('div.list-row', {},
              el('span.badge.badge-muted', {}, `第 ${s.row} 行`),
              el('div.grow.min0', {}, el('div.row-sub.wrap', {}, s.reasons.join('；')))))),
          el('p.field-hint', { style: { marginTop: '8px' } },
            '您可在表格中修正以上数据行后重新导入，已成功导入的合同现已保存。'))
        : null,
      el('a.btn.btn-primary.btn-block', {
        href: '#/contracts', style: { marginTop: '12px' },
        onclick: () => doneModal.close(),
      }, '查看合同台账'),
    ]);
    const doneModal = openModal({ title: '导入完成', content: doneBody });
  }

  renderPick();
  const modal = openModal({ title: '从电子表格导入', content: body, wide: true });
  return modal;
}
