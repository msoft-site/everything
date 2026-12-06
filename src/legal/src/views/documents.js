/** Documents: every file across the firm, plus document templates. */
import '../styles/docs.css';
import { h } from '../ui/dom.js';
import { pageHeader, navTabs } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { app } from '../app.js';
import { documentsTable } from './docs-table.js';
import { templatesPanel } from './docs-templates.js';
import { openUploadDocuments } from './docs-upload.js';

export function render(ctx) {
  const tab = ctx.params.tab === 'templates' ? 'templates' : 'all';
  const header = pageHeader({
    title: '文档',
    tabs: navTabs(
      [
        { href: '#/documents', label: '全部文档', current: tab === 'all', count: app.store.all('documents').length },
        { href: '#/documents/templates', label: '文档模板', current: tab === 'templates', count: app.store.all('templates').length },
      ],
      '文档视图',
    ),
  });

  if (tab === 'templates') {
    return { title: '文档模板', node: h('div.page', header, h('section.card.list-card', { 'aria-label': '模板' }, templatesPanel(ctx))) };
  }

  const table = documentsTable({ ctx, initial: { q: ctx.query.q, category: ctx.query.category, matter: ctx.query.matter }, syncQuery: true });
  if (ctx.query.upload) {
    setQuery({ upload: '' });
    queueMicrotask(() => openUploadDocuments({ matterId: ctx.query.matter || '' }));
  }
  return {
    title: '文档',
    node: h('div.page.fill', header, h('section.card.list-card.docs-card', { 'aria-label': '文档' }, table)),
  };
}
