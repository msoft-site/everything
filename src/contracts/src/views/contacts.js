import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, annualByCurrency, TRASH_DAYS } from '../lib/store.js';
import { renewalInfo } from '../lib/dates.js';
import { sortedTotals } from '../lib/money.js';
import { formatMoney, debounce, DOT, joinDot } from '../lib/util.js';
import { avatar, emptyState, contractRow } from '../ui/bits.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openContactForm } from '../ui/contact-form.js';
import { openContractForm } from '../ui/contract-form.js';

export function contactsView({ param = null } = {}) {
  const root = el('div.view');
  let query = '';

  const runSearch = debounce(() => { query = search.value; renderList(); }, 120);
  const search = el('input.input.search-input', {
    type: 'search', placeholder: '搜索联系人姓名、公司、职位或邮箱',
    'aria-label': '搜索联系人',
    oninput: runSearch,
  });

  const listWrap = el('div');

  function renderList() {
    clear(listWrap);
    const q = query.trim().toLowerCase();
    const matches = store.contacts.filter((c) =>
      !q || [c.name, c.company, c.role, c.email].filter(Boolean).join(' ').toLowerCase().includes(q));

    if (!store.contacts.length) {
      listWrap.append(emptyState({
        icon: 'users',
        title: '暂无联系人',
        sub: '联系人是每份合同背后的对接人与合作方。',
        action: el('button.btn.btn-primary', { onclick: () => openContactForm() }, '添加联系人'),
      }));
      return;
    }
    if (!matches.length) {
      listWrap.append(emptyState({ icon: 'search', title: '未找到匹配结果', sub: '请尝试更换搜索关键词。' }));
      return;
    }

    // Grouped in one pass; every row asking the book for its own contracts
    // meant a full scan of it per row.
    const byContact = new Map();
    for (const c of store.contracts) {
      const list = byContact.get(c.contactId);
      if (list) list.push(c);
      else byContact.set(c.contactId, [c]);
    }

    listWrap.append(el('div.card', {},
      el('div.list', {}, matches.map((contact) => {
        const linked = byContact.get(contact.id) || [];
        const sub = joinDot([
          [contact.company, contact.role].filter(Boolean).join(' · '),
          `${linked.length} 份合同`,
        ]);
        return el('button.list-row.as-button', {
          type: 'button',
          onclick: () => openContactDetail(contact.id),
        },
          avatar(contact.name),
          el('div.grow.min0', {},
            el('div.row-title', {}, contact.name),
            el('div.row-sub', {}, sub)
          ),
          el('span.row-chev', { html: icon('chevR', 18) })
        );
      }))
    ));
  }

  function openContactDetail(contactId) {
    const bodyEl = el('div');
    const modal = openModal({ title: '联系人详情', content: bodyEl });

    function renderDetail() {
      const contact = store.contactById(contactId);
      if (!contact) { modal.close(); return; }
      const linked = store.contractsForContact(contact.id);
      clear(bodyEl);

      bodyEl.append(
        el('div.contact-hero', {},
          avatar(contact.name),
          el('div.grow.min0', {},
            el('h3.contact-name', {}, contact.name),
            // Wrapped, not cut: this sheet is the contact's record, so
            // "Account Executive, Northwind Cloud" has nowhere else to be
            // read once a phone has trimmed it to "Account Executive, N…".
            (contact.role || contact.company) && el('p.row-sub.wrap', {},
              [contact.company, contact.role].filter(Boolean).join(' · '))
          ),
          el('button.btn.btn-ghost.btn-compact', {
            html: icon('pencil', 14, 2),
            onclick: () => openContactForm({ contact, onSaved: renderDetail }),
          }, ' 编辑')
        ),
        el('div.contact-lines', {},
          contact.email && contactLine('mail', el('a', { href: `mailto:${contact.email}` }, contact.email)),
          contact.phone && contactLine('phone', el('a', { href: `tel:${contact.phone.replace(/\s+/g, '')}` }, contact.phone)),
          contact.notes && contactLine('notes', contact.notes)
        ),
        el('div.card-head', { style: { marginTop: '18px' } },
          el('div', {},
            el('h3.card-title', {}, `关联合同（${linked.length}）`),
            // Per-currency, like every other total in the app.
            yearlyTotals(linked)
          ),
          el('button.btn.btn-ghost.btn-compact', {
            html: icon('plus', 14, 2.2),
            onclick: () => {
              modal.close();
              openContractForm({ contactId: contact.id });
            },
          }, ' 新建')
        ),
        linked.length
          ? el('div.list', {}, linked.map((c) => {
            const row = contractRow(c, renewalInfo(c));
            row.addEventListener('click', () => modal.close());
            return row;
          }))
          : el('p.quiet-note', {}, '暂未关联任何合同。'),
        el('button.btn.btn-ghost.btn-block.btn-danger-ghost', {
          style: { marginTop: '16px' },
          onclick: async () => {
            const n = linked.length;
            const ok = await confirmDialog({
              title: '删除该联系人？',
              message: n
                ? `${contact.name} 将移入回收站，并暂时解除与 ${n} 份合同的关联。从回收站恢复后，原关联关系将自动还原。`
                : `${contact.name} 将移入回收站，您可以在 ${TRASH_DAYS} 天内随时恢复。`,
              confirmLabel: '删除',
            });
            if (!ok) return;
            try {
              await store.deleteContact(contact.id);
              modal.close();
              toast('联系人已删除', {
                icon: 'trash',
                action: {
                  label: '撤销',
                  onClick: () => {
                    store.restoreContact(contact.id)
                      .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' }));
                  },
                },
              });
            } catch (err) {
              console.error(err);
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, '删除联系人')
      );
    }

    /** "¥12,000 · €3,600 / 年" across this contact's active contracts. */
    function yearlyTotals(linked) {
      const totals = sortedTotals(annualByCurrency(linked.filter((c) => c.status === 'active')));
      if (!totals.length) return null;
      return el('p.card-sub', {},
        `${totals.map((t) => formatMoney(t.amount, t.currency)).join(DOT)} / 年`);
    }

    function contactLine(ic, content) {
      return el('div.contact-line', { html: icon(ic, 16, 1.8) }, el('span.min0', {}, content));
    }

    renderDetail();
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '联系人'),
        el('p.page-sub', {}, '每份合同背后的对接人与合作方')
      ),
      el('button.btn.btn-primary.head-add', {
        html: icon('plus', 16, 2.2),
        onclick: () => openContactForm(),
      }, ' 新建联系人')
    ),
    el('div.toolbar', {},
      el('div.search-wrap', { html: icon('search', 16, 2) }, search)
    ),
    listWrap
  );

  renderList();
  // Arrived from a contract's counterparty line: open that contact rather than
  // leaving someone to find the name they just tapped in a list of everyone.
  // A contact that has since been deleted just leaves the list showing.
  if (param && store.contactById(param)) openContactDetail(param);
  store.addEventListener('change', renderList);
  root.destroy = () => store.removeEventListener('change', renderList);
  return root;
}
