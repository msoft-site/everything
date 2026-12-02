/**
 * CSV import wizard: pick a file, review the auto-detected column
 * mapping and what will change, then apply. Rows are matched to
 * existing products by SKU; the merge mode decides what a match does.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { parseCSV, looksLikeHeader, autoMapColumns, rowsToDrafts, PRODUCT_COLUMNS } from '../lib/csv.js';
import { mergeImport, archivedMatches, kitStockMatches } from '../lib/inventory.js';

/** Placeholder for a field the file has no column for. */
const unstated = () => el('span.muted', { title: '文件中无此列，将保持原值不变' }, '–');

/** Per-dialog id prefix; see the mapping grid below. */
let seq = 0;

export function openImporter({ onDone } = {}) {
  const ns = `imp${++seq}`;
  const body = el('div');
  /* A parsed file plus corrected mappings is real work; the review
     step counts as unsaved so a scrim mistap or Escape asks first. */
  let reviewing = false;

  /* Step 1 — pick a file */
  function renderPicker() {
    reviewing = false;
    clear(body);
    const fileInput = el('input', {
      type: 'file',
      accept: '.csv,text/csv,text/plain',
      style: { display: 'none' },
      onchange: () => fileInput.files?.[0] && readFile(fileInput.files[0]),
    });
    const drop = el('button.import-drop', {
      type: 'button',
      html: icon('fileUp', 30),
      onclick: () => fileInput.click(),
    },
      el('span', {}, el('strong', {}, '选择 CSV 文件'), ' 或拖拽至此处'),
      el('span.small.muted', {}, '系统将自动识别商品名称、SKU、库存数量、库位、供应商、采购成本等常见列。')
    );
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('dragover'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) readFile(file);
    });
    body.append(fileInput, drop);
  }

  async function readFile(file) {
    let rows;
    try {
      rows = parseCSV(await file.text());
    } catch (err) {
      console.error(err);
      toast('无法读取该文件', { icon: 'circleAlert' });
      return;
    }
    if (!rows.length) {
      toast('该文件内容为空', { icon: 'circleAlert' });
      return;
    }
    const hasHeader = looksLikeHeader(rows[0]);
    const header = hasHeader ? rows[0] : rows[0].map((_, i) => `第 ${i + 1} 列`);
    const dataRows = hasHeader ? rows.slice(1) : rows;
    if (!dataRows.length) {
      toast('表头下方未找到任何数据行', { icon: 'circleAlert' });
      return;
    }
    // With a header stripped, the first data row is spreadsheet row 2 —
    // warnings should name the row the user will actually look up.
    renderReview(header, dataRows, hasHeader ? autoMapColumns(rows[0]) : {}, hasHeader ? 2 : 1);
  }

  /* Step 2 — mapping, merge mode, preview, apply */
  function renderReview(header, dataRows, mapping, firstLine = 1) {
    reviewing = true;
    clear(body);
    let mode = 'update';

    const summary = el('div.import-summary', { 'aria-live': 'polite' });
    const archivedNote = el('p.import-note', { hidden: true });
    const kitNote = el('p.import-note', { hidden: true });
    const errorsBox = el('div.import-errors', { hidden: true });
    const previewWrap = el('div.import-review');
    const applyBtn = el('button.btn.btn-primary', {}, '开始导入');
    const backBtn = el('button.btn.btn-ghost', { onclick: () => renderPicker() }, '返回');

    /* One import at a time: while one is applying, every control that
       could start another — or re-enable the button through refresh()
       — is locked, or a mid-flight remap could fire a second
       applyImport against the same products and duplicate rows. */
    let applying = false;
    function setBusy(busy) {
      applying = busy;
      for (const s of mapGrid.querySelectorAll('select')) s.disabled = busy;
      for (const b of modeSeg.querySelectorAll('button')) b.disabled = busy;
      backBtn.disabled = busy;
      applyBtn.setAttribute('aria-busy', String(busy));
      if (busy) {
        applyBtn.disabled = true;
        applyBtn.textContent = '正在导入…';
      } else {
        refresh();
      }
    }

    const mapGrid = el('div.field-grid', {},
      PRODUCT_COLUMNS.map((col) => {
        const id = `${ns}-map-${col.key}`;
        const select = el('select.select', {
          id,
          'aria-label': `对应“${col.header}”的 CSV 列`,
          onchange: () => {
            const v = select.value === '' ? undefined : Number(select.value);
            if (v === undefined) delete mapping[col.key];
            else mapping[col.key] = v;
            refresh();
          },
        },
          el('option', { value: '' }, '文件中无此列'),
          header.map((h, i) => el('option', { value: String(i), selected: mapping[col.key] === i }, h))
        );
        return el('div.field', {},
          el('label', { htmlFor: id }, col.header),
          el('div.select-wrap', {}, select));
      })
    );

    const modeSeg = el('div.segmented', { role: 'group', 'aria-label': 'SKU 已存在时的处理方式' },
      [
        { key: 'update', label: '更新商品信息' },
        { key: 'add', label: '累加至库存' },
        { key: 'skip', label: '跳过该行' },
      ].map((m) => el('button', {
        type: 'button',
        'aria-pressed': String(m.key === mode),
        onclick: (e) => {
          mode = m.key;
          for (const b of modeSeg.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', 'true');
          refresh();
        },
      }, m.label))
    );

    const modeHint = el('p.hint');

    const MODE_HINTS = {
      update: '仅覆盖上方已映射的字段列，其余字段保持原值不变。',
      add: '将导入行中的数量累加到现有库存上，而非直接覆盖原数量。',
      skip: '匹配到已有 SKU 的行将被忽略，仅导入新增商品。',
    };

    let current = { drafts: [], errors: [] };

    /**
     * SKU → the unit of the product it matches, indexed once per pass.
     * A receiving sheet often carries just SKU and Quantity, and the
     * matched product is what decides whether those numbers may be
     * decimal — but asking the store per row walked the whole catalogue
     * each time, so a two-thousand-row file against two thousand
     * products did that two thousand times over, and again on every
     * column re-mapped. First match wins, the same rule productBySku
     * and the merge itself follow.
     */
    function unitIndex() {
      const byKey = new Map();
      for (const p of store.products) {
        const key = String(p.sku ?? '').trim().toLowerCase();
        if (key && !byKey.has(key)) byKey.set(key, p.unit || '');
      }
      return (sku) => byKey.get(String(sku ?? '').trim().toLowerCase()) || '';
    }

    function refresh() {
      modeHint.textContent = MODE_HINTS[mode];
      current = rowsToDrafts(dataRows, mapping, {
        firstLine,
        unitOf: unitIndex(),
      });
      const merged = mergeImport(store.products, current.drafts, mode);

      clear(summary);
      append(summary, [
        el('span', {}, el('strong', {}, String(merged.created.length)), ' 项新增'),
        el('span', {}, el('strong', {}, String(merged.updated.length)), ' 项更新'),
        merged.skipped ? el('span', {}, el('strong', {}, String(merged.skipped)), ' 项跳过') : null,
        current.errors.length ? el('span', { style: { color: 'var(--warn)' } },
          el('strong', {}, String(current.errors.length)), ' 条警告') : null,
      ]);

      /* Stock landing on a product nobody can see is nearly always a
         mistake, so say so before the import, not after. */
      const archivedHits = mode === 'skip' ? 0 : archivedMatches(store.products, current.drafts);
      archivedNote.hidden = !archivedHits;
      archivedNote.textContent = archivedHits
        ? `有 ${archivedHits} 行匹配到已归档商品。${
          mode === 'add'
            ? '其库存会更新，但商品仍保持归档隐藏状态；如非预期，请先恢复这些商品。'
            : '除非文件中“已归档”列另有指定，否则将维持归档状态。'}`
        : '';

      /* A quantity for a kit sold from components goes nowhere: the kit
         holds none of its own. Said here, where the number is still on
         screen, rather than left to be missed after the import. */
      const kitHits = mode === 'skip' ? 0 : kitStockMatches(store.products, current.drafts);
      kitNote.hidden = !kitHits;
      kitNote.textContent = kitHits
        ? `有 ${kitHits} 行为“按套装销售”的商品指定了库存数量。此类套装通过组件计算可售量，不单独存货，因此其数量将被忽略，其他字段照常导入。`
        : '';

      errorsBox.hidden = !current.errors.length;
      clear(errorsBox);
      for (const e of current.errors.slice(0, 40)) {
        errorsBox.append(el('div', {}, `第 ${e.line} 行：${e.message}`));
      }
      if (current.errors.length > 40) errorsBox.append(el('div', {}, `另有 ${current.errors.length - 40} 条警告`));

      /* Preview: first rows as they will be imported. */
      clear(previewWrap);
      const shown = current.drafts.slice(0, 8);
      previewWrap.append(el('table.table', {},
        el('thead', {}, el('tr', {},
          ['商品名称', 'SKU 编号', '分类', '数量', '库位', '供应商', '采购成本'].map((h) =>
            el(h === '数量' || h === '采购成本' ? 'th.num' : 'th', { scope: 'col' }, h))
        )),
        el('tbody', {}, shown.map((dr) => el('tr', {},
          el('td', {}, el('div.cell-main', {}, dr.name)),
          el('td.mono', {}, dr.sku || ''),
          el('td', {}, dr.category || ''),
          // A column the file doesn't have shows as a dash: nothing is
          // being imported into it, and 0 would claim otherwise.
          el('td.num', {}, dr.quantity === undefined ? unstated() : String(dr.quantity)),
          el('td', {}, dr.locationName || ''),
          el('td', {}, dr.supplierName || ''),
          // A stated zero prints as 0.00, the way the quantity above it
          // prints 0: a mapped Cost column whose cell is blank or "0"
          // will write zero over whatever the matched product cost, and
          // an empty cell in the preview hid exactly that.
          el('td.num', {}, dr.cost === undefined ? unstated() : dr.cost.toFixed(2))
        )))
      ));
      if (current.drafts.length > shown.length) {
        previewWrap.append(el('p.small.muted', { style: { padding: '8px 12px' } },
          `另有 ${current.drafts.length - shown.length} 行未在预览中显示`));
      }

      applyBtn.disabled = applying || !current.drafts.length;
      applyBtn.textContent = current.drafts.length
        ? `导入 ${current.drafts.length} 行数据`
        : '无可导入数据';
    }

    append(body, [
      el('h3.section-title', {}, '列映射'),
      mapGrid,
      el('h3.section-title', {}, '若 SKU 已存在'),
      el('div.field', {}, modeSeg, modeHint),
      el('h3.section-title', {}, '导入预览'),
      summary,
      archivedNote,
      kitNote,
      previewWrap,
      errorsBox,
      store.hasData && el('p.small.muted', { style: { margin: '12px 0 0', display: 'flex', gap: '7px' }, html: icon('shield', 15, 2) },
        el('span', {}, '导入前系统会自动保存当前数据快照，之后可随时前往“设置”恢复。')),
      el('div.row.row-end', {},
        backBtn,
        applyBtn
      ),
    ]);

    applyBtn.addEventListener('click', async () => {
      if (applying) return;
      setBusy(true);
      try {
        const res = await store.applyImport(current.drafts, mode);
        toast(`导入完成：新增 ${res.created} 项，更新 ${res.updated} 项${res.skipped ? `，跳过 ${res.skipped} 项` : ''}`);
        modal.close();
        onDone?.();
      } catch (err) {
        console.error(err);
        setBusy(false);
        toast('导入失败，请检查网络连接', { icon: 'wifiOff' });
      }
    });

    refresh();
  }

  // Fill the body before the dialog opens, so its autofocus can find
  // the drop zone; an empty panel would only be focusable itself.
  renderPicker();
  const modal = openModal({
    title: '从 CSV 导入商品',
    content: body,
    wide: true,
    unsaved: () => reviewing,
  });
}
