/**
 * Fill a document's lines from a spreadsheet: pick a CSV or an Excel
 * workbook, match its columns, see exactly how many lines that makes, then
 * hand them to the editor.
 *
 * Nothing touches the document until Add is pressed, and the arrivals are
 * treated exactly like typed lines — Save still validates them, and the
 * price list still fills a blank rate from a matching name. The parsing and
 * mapping live in lib/csv.js, lib/xlsx.js, and lib/import-csv.js (pure,
 * tested); this is only the sheet around them.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';
import { field, selectWrap } from './bits.js';
import { headerProblem } from '../lib/csv.js';
import { readTabularFile } from '../lib/xlsx.js';
import { LINE_ITEM_FIELDS, guessMapping, prepareLineItems } from '../lib/import-csv.js';

/** openLineImport(onAdd) — onAdd receives editor-shaped lines, sans ids. */
export function openLineImport(onAdd) {
  const body = el('div.import-body');
  const modal = openModal({ title: '从表格导入明细行', content: body });

  let parsed = null;      // { header, rows, delimiter }
  let mapping = {};

  // Step swaps land focus like the import wizard's: the button that moved
  // the user here goes out with its step, and a keyboard user must not be
  // dropped on <body> outside a dialog whose page is inert.
  const show = (...nodes) => {
    const inside = body.contains(document.activeElement)
      || document.activeElement === document.body;
    clear(body);
    body.append(...nodes.filter(Boolean));
    if (!inside) return;
    const first = [...body.querySelectorAll('input, select, textarea, button')]
      .find((c) => !c.disabled && !c.hidden
        && (c.offsetWidth || c.offsetHeight || c.getClientRects().length));
    if (first && matchMedia('(min-width: 640px)').matches) first.focus();
    else modal.panel.focus({ preventScroll: true });
  };

  /* ----- Step 1: the file ----- */
  const fileInput = el('input', {
    type: 'file', hidden: true,
    accept: 'text/csv,.csv,.tsv,text/tab-separated-values,text/plain,.xlsx,'
      + 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    onchange: async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';                 // re-picking the same file must fire
      if (!file) return;
      try {
        // CSV or TSV text, or an .xlsx workbook read directly; the formats
        // that need a different export come back named for what they are.
        const result = await readTabularFile(file);
        const problem = result.problem || headerProblem(result.header);
        if (problem) {
          toast(problem, { icon: 'alert' });
          return;
        }
        if (!result.rows.length) {
          toast('该文件只有表头，没有数据行', { icon: 'alert' });
          return;
        }
        parsed = result;
        mapping = guessMapping(result.header, LINE_ITEM_FIELDS);
        stepMap();
      } catch (err) {
        console.error(err);
        toast('无法读取该文件', { icon: 'alert' });
      }
    },
  });

  function stepFile() {
    show(
      el('p.compose-intro', {},
        '每行一条费用明细，首行为列名表头——包含项目名称、数量或工时，以及可选的单价、单位和详细说明。确认预览后才会添加到单据中。'),
      el('div.side-actions', {},
        el('button.btn.btn-primary', {
          html: icon('upload', 15, 1.6),
          onclick: () => fileInput.click(),
        }, ' 选择表格文件'),
        fileInput),
      el('p.card-sub', {},
        '支持 Excel (.xlsx) 和 CSV/TSV 文件。单价列为可选项：若项目名称与“常用项目”匹配，系统将自动填入单价。'));
  }

  /* ----- Step 2: the mapping, with the plan it produces ----- */
  function stepMap() {
    const summary = el('p.compose-intro', { 'aria-live': 'polite' });
    const errorsWrap = el('div');
    const addBtn = el('button.btn.btn-primary', {
      onclick: () => {
        const plan = prepareLineItems(parsed.rows, mapping);
        if (!plan.items.length) return;
        onAdd(plan.items.map(({ data }) => data));
        modal.close();
        toast(`已添加 ${plan.items.length} 条明细`);
      },
    });

    const renderPlan = () => {
      if (mapping.name === undefined) {
        summary.textContent = `已读取 ${parsed.rows.length} 行数据，请先匹配“项目名称”列以继续。`;
        clear(errorsWrap);
        addBtn.disabled = true;
        addBtn.textContent = '添加明细';
        return;
      }
      const plan = prepareLineItems(parsed.rows, mapping);
      const parts = [`已就绪 ${plan.items.length} 条明细`];
      if (plan.errors.length) parts.push(`跳过 ${plan.errors.length} 行`);
      summary.textContent = parts.join(' · ');
      // The skipped rows, with the file's own row numbers: a silent skip
      // reads as "it worked".
      clear(errorsWrap);
      const shown = plan.errors.slice(0, 6);
      if (shown.length) {
        errorsWrap.append(el('div.card-sub', {},
          shown.map((err) => el('div', {}, `第 ${err.row} 行：${err.why}`)),
          plan.errors.length > shown.length
            ? el('div', {}, `…另有 ${plan.errors.length - shown.length} 行。`)
            : null));
      }
      addBtn.disabled = !plan.items.length;
      addBtn.textContent = plan.items.length
        ? `添加 ${plan.items.length} 条明细`
        : '暂无可用数据';
    };

    const pickers = LINE_ITEM_FIELDS.map((f) => {
      // A sample from the file itself is what makes a mapping obvious — of
      // the column picked now, not the one guessed first: left as built,
      // the hint under a picker moved from Price to Cost kept quoting the
      // price while the plan imported the cost.
      const hintFor = () => {
        const col = mapping[f.key];
        const sample = col === undefined ? '' : String(parsed.rows[0]?.[col] ?? '').slice(0, 40);
        return sample ? `示例：${sample}` : (f.required ? '（必填）' : '（选填）');
      };
      const select = el('select.select', {
        onchange: (e) => {
          const value = e.target.value;
          if (value === '') delete mapping[f.key];
          else mapping[f.key] = Number(value);
          picker.querySelector('.field-hint').textContent = ` ${hintFor()}`;
          renderPlan();
        },
      },
        el('option', { value: '', selected: mapping[f.key] === undefined },
          f.required ? '未匹配 — 必填' : '不导入'),
        parsed.header.map((h, i) => el('option', { value: String(i), selected: mapping[f.key] === i }, h)));
      const picker = field(f.label, selectWrap(select), { hint: hintFor() });
      return picker;
    });

    renderPlan();
    show(
      summary,
      el('div.field-grid', {}, pickers),
      errorsWrap,
      el('div.side-actions', {},
        el('button.btn.btn-ghost', { onclick: stepFile }, '上一步'),
        addBtn));
  }

  stepFile();
}
