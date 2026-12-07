/** New and edit quote. */
import { h } from '../ui/dom.js';
import { app } from '../app.js';
import { field, select, textInput } from '../ui/components.js';
import { renderDocForm } from './doc-form.js';
import { createQuote, blankItem, defaultTaxRate } from '../core/workflow.js';
import { addDays, formatDate } from '../core/dates.js';

export function render(ctx) {
  return renderDocForm(ctx, {
    coll: 'quotes',
    noun: 'quote',
    titleLabel: '报价单标题',
    titlePlaceholder: '例如：后院园林绿化',
    showDeposit: true,
    allowOptional: true,
    blank: (query) => {
      const s = app.settings();
      const client = query.client ? app.store.get('clients', query.client) : null;
      return {
        clientId: client?.id || null,
        propertyId: client?.properties?.[0]?.id || null,
        title: '',
        items: [blankItem()],
        taxRate: defaultTaxRate(s),
        discount: null,
        deposit: null,
        message: s.quotes.message,
        disclaimer: s.quotes.disclaimer,
        notes: '',
        status: 'draft',
        salespersonId: app.store.all('team').find((m) => m.role === 'owner')?.id || null,
      };
    },
    detailsFields: (draft) => {
      // An inactive salesperson stays listed while the quote names them.
      const team = app.store.all('team').filter((m) => m.active !== false || m.id === draft.salespersonId);
      const sales = select({
        value: draft.salespersonId || '',
        options: [{ value: '', label: '无' }, ...team.map((m) => ({ value: m.id, label: m.active === false ? `${m.name}（已停用）` : m.name }))],
      });
      sales.addEventListener('change', () => (draft.salespersonId = sales.value || null));
      const validDays = app.settings().quotes.validDays || 30;
      const valid = textInput({ type: 'date', value: draft.validUntil || addDays(app.today(), validDays) });
      draft.validUntil ??= valid.value;
      valid.addEventListener('input', () => (draft.validUntil = valid.value));
      return [
        h('dl.kv', h('dt', '报价单编号'), h('dd', draft.number ? `#${draft.number}` : '保存后自动生成'), draft.createdAt ? [h('dt', '创建日期'), h('dd', formatDate(draft.createdAt))] : null),
        field('销售负责人', sales),
        field('有效期至', valid),
      ];
    },
    create: (store, draft) => createQuote(store, { ...draft, extra: { salespersonId: draft.salespersonId, validUntil: draft.validUntil } }),
  });
}
