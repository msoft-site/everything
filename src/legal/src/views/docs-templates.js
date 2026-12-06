/** Document templates: list, editor with a merge field inserter, and actions. */
import '../styles/docs.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { field, textInput, textarea, select, emptyState, searchBox } from '../ui/components.js';
import { MERGE_FIELDS } from '../core/merge.js';
import { matches } from '../core/format.js';
import { formatDate, today as dayOf } from '../core/dates.js';
import { categoryOptions } from './docs-actions.js';

const FIELD_RE = /\{\{\s*([a-z_.]+)\s*\}\}/gi;

export function templateFieldCount(body) {
  return new Set([...String(body || '').matchAll(FIELD_RE)].map((m) => m[1].toLowerCase())).size;
}

/** Insert text at the textarea's cursor, keeping undo history where supported. */
function insertAtCursor(ta, text) {
  ta.focus();
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  ta.setRangeText(text, start, end, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

export function openTemplateDialog(tpl = null) {
  const body = textarea({ name: 'body', value: tpl?.body || '', rows: 16, placeholder: '尊敬的 {{client.name}}：\n\n请在此输入正文内容，空行将开始新的段落。' });
  body.classList.add('tpl-body');
  const inserter = h(
    'div.merge-fields',
    { role: 'group', 'aria-label': '插入合并字段' },
    MERGE_FIELDS.map((g) =>
      h(
        'div.merge-group',
        h('div.small-head', g.group),
        h(
          'div.merge-list',
          g.fields.map(([key, label]) => h('button.merge-chip', { type: 'button', title: `插入 {{${key}}}`, onClick: () => insertAtCursor(body, `{{${key}}}`) }, label)),
        ),
      ),
    ),
  );
  return formDialog({
    title: tpl ? '编辑模板' : '新建模板',
    size: 'full',
    body: h(
      'div.tpl-editor',
      h(
        'div.stack',
        h(
          'div.grid-2',
          field('模板名称', textInput({ name: 'name', value: tpl?.name || '', autofocus: true }), { required: true }),
          field('分类', select({ name: 'category', value: tpl?.category || '', options: categoryOptions(tpl?.category) })),
        ),
        field('模板正文', body, { required: true, hint: '生成文档时，诸如 {{client.name}} 的合并字段将自动从案件中填充。' }),
      ),
      h('aside.tpl-side', h('h3', '合并字段'), h('p.subtle.small', '点击字段即可插入到光标位置。'), inserter),
    ),
    submitLabel: tpl ? '保存模板' : '创建模板',
    onSubmit: (fd) => {
      const rec = app.store.put('templates', {
        ...(tpl || {}),
        name: String(fd.get('name')).trim(),
        category: fd.get('category') || '',
        body: String(fd.get('body') || ''),
      });
      toast(tpl ? '模板已保存' : '模板已创建');
      return rec;
    },
  });
}

async function deleteTemplate(t) {
  const ok = await confirmDialog({ title: '删除模板？', message: `将删除“${t.name}”。已通过此模板生成的文档将被保留。`, confirmLabel: '删除模板', danger: true });
  if (!ok) return;
  app.store.remove('templates', t.id);
  toast('模板已删除', { action: { label: '撤销', run: () => app.store.restore('templates', t) } });
}

function generate(t) {
  import('./docs-generate.js').then((m) => m.openGenerateDocument({ templateId: t.id }));
}

/** The Templates tab content. */
export function templatesPanel(ctx) {
  let q = '';
  const list = h('div.tpl-grid');
  const search = searchBox({ placeholder: '搜索模板', label: '搜索模板', onInput: (v) => ((q = v), draw()) });
  function draw() {
    const all = [...app.store.all('templates')].sort((a, b) => a.name.localeCompare(b.name));
    const rows = all.filter((t) => matches(`${t.name} ${t.category || ''}`, q));
    if (!rows.length) {
      list.replaceChildren(
        all.length
          ? emptyState({ compact: true, icon: 'search', title: '没有匹配的模板', headingLevel: 3 })
          : emptyState({
              icon: 'wand',
              title: '暂无文档模板',
              text: '模板可将常用函件与文书转换为可从任意案件自动填充的文档。',
              actions: [h('button.btn.primary', { type: 'button', onClick: () => openTemplateDialog() }, icon('plus', 16), '新建模板')],
              headingLevel: 3,
            }),
      );
      list.classList.add('is-empty');
      return;
    }
    list.classList.remove('is-empty');
    list.replaceChildren(
      ...rows.map((t) =>
        h(
          'article.tpl-card',
          h(
            'div.tpl-card-head',
            h('span.tpl-icon', icon('file-pen', 18)),
            h(
              'div.grow',
              h('h3.truncate', h('button.link-btn.tpl-title', { type: 'button', onClick: () => openTemplateDialog(t) }, t.name)),
              h('div.subtle.small', [t.category || '无分类', `${templateFieldCount(t.body)} 个合并字段`].join(' · ')),
            ),
            h(
              'button.icon-btn.sm',
              {
                type: 'button',
                'aria-label': `${t.name} 的操作`,
                onClick: (e) =>
                  openMenu(e.currentTarget, [
                    { label: '生成文档', icon: 'wand', run: () => generate(t) },
                    { label: '编辑', icon: 'pencil', run: () => openTemplateDialog(t) },
                    { label: '复制', icon: 'copy', run: () => app.store.put('templates', { name: `${t.name}（副本）`, category: t.category, body: t.body }) },
                    { separator: true },
                    { label: '删除', icon: 'trash', danger: true, run: () => deleteTemplate(t) },
                  ]),
              },
              icon('more', 16),
            ),
          ),
          h(
            'p.tpl-excerpt',
            String(t.body || '')
              .replace(/\s+/g, ' ')
              .slice(0, 180),
          ),
          h(
            'div.tpl-card-foot',
            h('span.subtle.small', t.updatedAt ? `更新于 ${formatDate(dayOf(new Date(t.updatedAt)))}` : ''),
            h('div.spacer'),
            h('button.btn.sm', { type: 'button', onClick: () => generate(t) }, icon('wand', 15), '生成'),
          ),
        ),
      ),
    );
  }
  draw();
  ctx.watch(['templates', 'settings'], draw);
  return h('div.tpl-panel', h('div.toolbar', search, h('div.spacer'), h('button.btn.primary', { type: 'button', onClick: () => openTemplateDialog() }, icon('plus', 16), '新建模板')), list);
}
