/**
 * Import a catalog from a spreadsheet.
 *
 * Three panes in one sheet: pick the file, point the columns at the right
 * fields (guessed first, since nobody's export shares a header format), then
 * read exactly what will happen before anything is written - the same
 * previewed path a backup restore takes, for the same reason.
 */

import { el, clear, append, keepFocus } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { downloadBlob } from './download.js';
import { store } from '../lib/store.js';
import { csvBlob } from '../lib/csv.js';
import {
  readCatalogFile, guessMapping, guessFromRows, looksLikeHeader, planImport, matchLabel,
  catalogCsv, ImportError, IMPORT_FIELDS, MAX_IMPORT_ROWS,
} from '../lib/product-csv.js';
import { todayISO } from '../lib/dates.js';
import { plural } from '../lib/util.js';

/** How many skipped rows the review lists by name before summarizing. */
const SKIPPED_SHOWN = 8;

/** Download the catalog: a shop's own list, and the import's own template. */
export function exportCatalogCsv() {
  const text = catalogCsv(store.products, store);
  downloadBlob(csvBlob(text), `catalog-${todayISO()}.csv`);
  toast(store.products.length
    ? `商品目录 CSV 已下载 · 共 ${store.products.length} 件商品`
    : '已下载空白商品目录 CSV — 可作为导入模板填写',
  { icon: 'fileSheet' });
}

export function openProductImport({ onDone = null } = {}) {
  /** null until a file has been read. */
  let rows = null;
  let fileName = '';
  let truncated = false;
  let hasHeader = true;
  let mapping = {};
  /** Blocks dismissal while the write is out, like every other money sheet. */
  let importing = false;

  const body = el('div');
  const modal = openModal({
    title: '批量导入商品', content: body, wide: true, canClose: () => !importing,
  });

  const header = () => (hasHeader ? rows[0] : null);
  const dataRows = () => (hasHeader ? rows.slice(1) : rows);
  /** Columns as the mapper offers them: index plus whatever names it. */
  const columns = () => {
    const width = rows.reduce((a, r) => Math.max(a, r.length), 0);
    return Array.from({ length: width }, (_, i) => ({
      index: i,
      label: header()?.[i]?.trim() ? `${header()[i].trim()}` : `第 ${i + 1} 列`,
      sample: dataRows().find((r) => String(r[i] ?? '').trim())?.[i] ?? '',
    }));
  };
  const plan = () => planImport(dataRows(), mapping, store, { firstRow: hasHeader ? 2 : 1 });
  /**
   * The header names the columns where there is one; without a header the
   * shape of the data has to answer for it, which reaches the name and the
   * price and nothing subtler.
   */
  const guessColumns = () => (hasHeader ? guessMapping(header() || []) : guessFromRows(rows));

  /* ---------- Pane 1: pick a file ---------- */

  function paintPick() {
    clear(body);
    const pick = () => {
      const input = el('input', {
        type: 'file', accept: '.csv,text/csv,text/plain', style: { display: 'none' },
      });
      const done = () => input.remove();
      input.addEventListener('cancel', done, { once: true });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        done();
        if (!file) return;
        try {
          const read = await readCatalogFile(file);
          rows = read.rows;
          truncated = read.truncated;
          fileName = file.name;
        } catch (err) {
          if (err instanceof ImportError) {
            toast(err.message, { icon: 'alert', duration: 7000 });
          } else {
            console.error(err);
            toast('无法读取该文件', { icon: 'alert' });
          }
          return;
        }
        hasHeader = looksLikeHeader(rows[0]);
        mapping = guessColumns();
        paintMap();
      }, { once: true });
      document.body.append(input);
      input.click();
    };

    append(body, [
      el('p.small.muted', { style: { marginBottom: '16px' } },
        '每行一件商品的 CSV 文件。只要包含「商品名称」和「售价」两列即可导入——无论是本系统导出的文件，还是其他收银系统的表格。在您确认预览结果前，不会写入任何数据。'),
      el('button.export-opt.primary', {
        type: 'button', onclick: pick,
      },
        el('span.export-opt-ic', { html: icon('fileUp', 18, 1.8) }),
        el('span.export-opt-text', {},
          el('span.export-opt-title', {}, '选择 CSV 文件'),
          el('span.export-opt-sub', {}, '商品名称、售价、成本、SKU、分类、税率、库存')),
        el('span.export-opt-go', { html: icon('chevR', 16, 2) })
      ),
      el('button.export-opt', {
        type: 'button', onclick: exportCatalogCsv,
      },
        el('span.export-opt-ic', { html: icon('fileSheet', 18, 1.8) }),
        el('span.export-opt-text', {},
          el('span.export-opt-title', {}, store.products.length ? '先导出当前商品目录' : '下载空白模板'),
          el('span.export-opt-sub', {}, store.products.length
            ? '在表格软件中批量调价后重新导入更新'
            : '包含系统支持的所有字段列，填好即可导入')),
        el('span.export-opt-go', { html: icon('fileDown', 16, 2) })
      ),
      el('p.small.muted', { style: { marginTop: '14px' } },
        '目录中已有的商品将按 SKU（无 SKU 则按名称）自动匹配并更新，不会重复创建。图片、规格选项组与历史销售记录不参与导入。'),
    ]);
  }

  /* ---------- Pane 2: point the columns at the fields ---------- */

  const mapWrap = el('div');
  const mapSummary = el('div.export-summary', { 'aria-live': 'polite' });
  const reviewBtn = el('button.btn.btn-primary.btn-block', { type: 'button' }, '预览导入结果');

  function paintMap() {
    clear(body);
    const headToggle = el('input', { type: 'checkbox', id: 'csv-has-header', checked: hasHeader });
    headToggle.addEventListener('change', () => {
      hasHeader = headToggle.checked;
      // Which row is the header just changed, and with it what there is to
      // guess from; guess again rather than leave a stale mapping in place.
      mapping = guessColumns();
      renderMap();
      renderMapSummary();
    });

    append(body, [
      el('p.small.muted', { style: { marginBottom: '14px' } },
        el('strong', {}, fileName), ` · 已读取 ${rows.length} 行`,
        truncated ? `（文件较长，仅截取前 ${MAX_IMPORT_ROWS.toLocaleString()} 行）` : ''),
      el('div.field.check-field', {},
        headToggle,
        el('label', { htmlFor: 'csv-has-header' }, '首行为表头，不作为商品导入')
      ),
      mapWrap,
      mapSummary,
      reviewBtn,
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', style: { marginTop: '10px' },
        onclick: () => { rows = null; paintPick(); },
      }, '重新选择文件'),
    ]);
    renderMap();
    renderMapSummary();
    reviewBtn.onclick = paintReview;
  }

  // Changing one column re-renders the whole map (a column can only be used
  // once, so every other select's options change with it).
  function renderMap() {
    keepFocus(mapWrap, paintMapRows);
  }

  function paintMapRows() {
    clear(mapWrap);
    const cols = columns();
    const used = new Set(Object.values(mapping));
    for (const field of IMPORT_FIELDS) {
      const chosen = mapping[field.key];
      const select = el('select.select', {
        'aria-label': `${field.label} 对应列`,
        onchange: (e) => {
          const v = e.target.value;
          if (v === '') delete mapping[field.key];
          else mapping[field.key] = Number(v);
          renderMap();
          renderMapSummary();
        },
      },
        el('option', { value: '', selected: chosen === undefined },
          field.required ? '未映射 — 必填' : '文件中无此列'),
        // A column already pointed at another field is hidden rather than
        // offered: two fields reading one column is never what anyone means.
        ...cols
          .filter((c) => c.index === chosen || !used.has(c.index))
          .map((c) => el('option', { value: String(c.index), selected: c.index === chosen },
            c.sample ? `${c.label} — 例如：${String(c.sample).slice(0, 24)}` : c.label))
      );
      mapWrap.append(el('div.map-row', {},
        el('div.map-field', {},
          el('span.map-name', {},
            field.label,
            field.required && el('span.map-req', {}, '必填')),
          el('span.map-hint', {}, field.hint || '')),
        el('div.select-wrap.map-select', {}, select)
      ));
    }
  }

  /** The live count under the mapper: enough to know the columns are right. */
  function renderMapSummary() {
    clear(mapSummary);
    const missing = IMPORT_FIELDS.filter((f) => f.required && mapping[f.key] === undefined);
    if (missing.length) {
      reviewBtn.disabled = true;
      mapSummary.append(el('span.export-warn', {},
        `请先为「${missing.map((f) => f.label).join('」和「')}」指定对应列。`));
      return;
    }
    reviewBtn.disabled = false;
    const p = plan();
    const parts = [];
    if (p.creates.length) parts.push(`新增 ${p.creates.length} 件商品`);
    if (p.updates.length) parts.push(`匹配更新 ${p.updates.length} 件`);
    if (p.skipped.length) parts.push(`跳过 ${p.skipped.length} 行`);
    mapSummary.append(parts.length
      ? el('span', {}, parts.join(' · '))
      : el('span.export-warn', {}, '当前列映射下没有可导入的数据。'));
  }

  /* ---------- Pane 3: what will happen ---------- */

  function paintReview() {
    const p = plan();
    clear(body);

    const row = (label, value) => el('div.kv-row', {},
      el('span', {}, label), el('span.kv-value', {}, value));

    /** Up to a handful of names, so the counts above are recognizable. */
    const names = (list, get) => list.slice(0, 4).map(get).filter(Boolean).join('、')
      + (list.length > 4 ? ` 等 ${list.length} 件` : '');

    const skippedList = p.skipped.length ? el('div.import-skipped', {},
      ...p.skipped.slice(0, SKIPPED_SHOWN).map((sk) => el('div.import-skip-row', {},
        el('span.import-skip-row-n', {}, `第 ${sk.rowNumber} 行`),
        el('span.grow', {}, sk.name || '（无名称）'),
        el('span.import-skip-why', {}, sk.reason))),
      p.skipped.length > SKIPPED_SHOWN && el('p.small.muted', { style: { marginTop: '8px' } },
        `另有 ${p.skipped.length - SKIPPED_SHOWN} 行被跳过。`)
    ) : null;

    append(body, [
      el('p.small.muted', { style: { marginBottom: '14px' } },
        el('strong', {}, fileName), ' · 尚未写入任何数据。'),
      el('div.kv-list', { style: { marginBottom: '16px' } },
        row('新增商品', String(p.creates.length)),
        p.updates.length > 0 && row('更新商品', String(p.updates.length)),
        p.newCategories.length > 0 && row('新建分类', String(p.newCategories.length)),
        p.skipped.length > 0 && row('跳过行数', String(p.skipped.length))
      ),
      // How each match was made, because "updated" is a claim about the
      // shopkeeper's own catalog and they should know what it was based on.
      p.updates.length > 0 && el('p.small.muted', { style: { marginBottom: '12px' } },
        ['sku', 'id', 'name']
          .map((kind) => {
            const hits = p.updates.filter((u) => u.matchedBy === kind);
            return hits.length ? `${hits.length} 件商品${matchLabel(kind)}（${names(hits, (u) => u.before.name)}）` : null;
          })
          .filter(Boolean)
          .join('；') + '。这些商品的价格及其他已映射列将被覆盖；图片、规格选项与销售历史保持不变。'),
      p.newCategories.length > 0 && el('p.small.muted', { style: { marginBottom: '12px' } },
        `将新建分类：${p.newCategories.slice(0, 8).join('、')}${p.newCategories.length > 8 ? ` 等 ${p.newCategories.length} 个` : ''}。`),
      // Never silently defaulted: an unmatched tax name is said out loud.
      p.unknownTaxes.length > 0 && el('div.callout.callout-warn', { style: { marginBottom: '12px' } },
        el('span.callout-ic', { html: icon('alert', 16, 2) }),
        el('span', {},
          el('strong', {}, '部分税率名称未在设置中找到'),
          `：${p.unknownTaxes.slice(0, 6).join('、')}。这些商品将暂时使用门店默认税率——您可在设置中添加对应税率后重新导入。`)),
      skippedList,
      p.creates.length || p.updates.length
        ? el('div.callout.callout-accent', { style: { marginTop: '14px' } },
          el('span.callout-ic', { html: icon('circleCheck', 16, 2) }),
          el('span', {}, p.updates.length
            ? '现有商品的图片、规格选项组和销售历史将被保留，不会删除任何数据。'
            : '目录中现有商品不会被修改或删除。'))
        : el('div.callout.callout-warn', { style: { marginTop: '14px' } },
          el('span.callout-ic', { html: icon('alert', 16, 2) }),
          el('span', {}, '没有可导入的商品，请返回检查列映射。')),
      el('div.row.form-actions', {},
        el('button.btn.btn-ghost', {
          type: 'button', onclick: paintMap,
        }, '返回调整列'),
        el('button.btn.btn-primary.grow', {
          type: 'button',
          disabled: !p.creates.length && !p.updates.length,
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            importing = true;
            let result;
            try {
              result = await store.importProducts(p);
            } catch (err) {
              console.error(err);
              importing = false;
              btn.disabled = false;
              toast(/最多支持|没有可导入/.test(err.message || '')
                ? err.message
                : '导入失败，请检查网络连接后重试', { icon: 'wifiOff', duration: 6000 });
              return;
            }
            importing = false;
            modal.close();
            const said = [
              result.created ? `已新增 ${result.created} 件商品` : null,
              result.updated ? `已更新 ${result.updated} 件` : null,
            ].filter(Boolean).join(' · ');
            toast(said || '商品目录已导入', { icon: 'circleCheck', duration: 5000 });
            onDone?.(result);
          },
        }, p.creates.length && p.updates.length
          ? `导入 ${p.creates.length} 件并更新 ${p.updates.length} 件`
          : p.updates.length ? `更新 ${p.updates.length} 件商品`
            : `导入 ${p.creates.length} 件商品`)
      ),
    ]);
  }

  paintPick();
  return modal;
}
