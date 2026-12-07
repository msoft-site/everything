/** New and edit invoice. */
import { h } from '../ui/dom.js';
import { app } from '../app.js';
import { field, select, textInput } from '../ui/components.js';
import { renderDocForm } from './doc-form.js';
import { createInvoice, blankItem, defaultTaxRate } from '../core/workflow.js';
import { addDays } from '../core/dates.js';
import { PAYMENT_TERMS, termDays } from '../core/settings.js';

export function render(ctx) {
  return renderDocForm(ctx, {
    coll: 'invoices',
    noun: 'invoice',
    titleKey: 'subject',
    titleLabel: '主题',
    titlePlaceholder: '已完成服务',
    disclaimerLabel: '付款条款与备注',
    blank: (query) => {
      const s = app.settings();
      const client = query.client ? app.store.get('clients', query.client) : null;
      const issueDate = app.today();
      return {
        clientId: client?.id || null,
        propertyId: client?.properties?.[0]?.id || null,
        subject: '已完成服务',
        items: [blankItem()],
        taxRate: defaultTaxRate(s),
        discount: null,
        issueDate,
        terms: s.invoices.terms,
        dueDate: addDays(issueDate, termDays(s.invoices.terms) ?? 30),
        message: s.invoices.message,
        disclaimer: s.invoices.disclaimer,
        notes: '',
        jobIds: [],
      };
    },
    detailsFields: (draft) => {
      const issue = textInput({ type: 'date', value: draft.issueDate || app.today() });
      const terms = select({ value: draft.terms || 'net30', options: PAYMENT_TERMS.map((t) => ({ value: t.id, label: t.label })) });
      const due = textInput({ type: 'date', value: draft.dueDate || '' });
      const recompute = () => {
        if (draft.terms !== 'custom') {
          draft.dueDate = addDays(draft.issueDate, termDays(draft.terms) ?? 30);
          due.value = draft.dueDate;
        }
        due.disabled = draft.terms !== 'custom';
      };
      issue.addEventListener('input', () => {
        draft.issueDate = issue.value || app.today();
        recompute();
      });
      terms.addEventListener('change', () => {
        draft.terms = terms.value;
        recompute();
      });
      due.addEventListener('input', () => (draft.dueDate = due.value));
      due.disabled = draft.terms !== 'custom';
      return [
        h('dl.kv', h('dt', '发票编号'), h('dd', draft.number ? `#${draft.number}` : '保存后自动生成')),
        h('div.form-grid', field('开具日期', issue), field('付款条款', terms), field('到期日', due, { span2: true })),
      ];
    },
    validate: (draft) => (draft.terms === 'custom' && draft.dueDate && draft.issueDate && draft.dueDate < draft.issueDate ? '到期日不能早于开具日期。' : null),
    create: (store, draft) => createInvoice(store, { ...draft }),
  });
}
