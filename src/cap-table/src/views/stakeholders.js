import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, holderCell, emptyState } from '../ui/bits.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openStakeholderForm } from '../ui/stakeholderform.js';
import { attachmentChoiceDialog } from '../ui/attachments.js';
import { store, isRefusal } from '../lib/store.js';
import { stakeholderKindInfo, ownershipByStakeholder, unvestedTotal, dbAsOf } from '../lib/captable.js';
import { shares, pct } from '../lib/format.js';
import { todayISO } from '../lib/util.js';
import { stakeholderView, stakeholderIdFromHash } from './stakeholder.js';

/** The stakeholders route covers both the list and one holder's detail. */
export function stakeholdersView({ navigate }) {
  const id = stakeholderIdFromHash();
  if (id) return stakeholderView({ navigate, id });

  const listWrap = el('div');

  function render() {
    const today = todayISO();
    const db = dbAsOf(store.db, today);
    listWrap.replaceChildren();

    if (!db.stakeholders.length) {
      listWrap.append(el('div.card', {}, emptyState({
        icon: 'users',
        title: '暂无股东或持股人',
        text: '创始人、投资人、员工及顾问均在此统一管理。先添加股东，再向其签发证券。',
        cta: '添加股东',
        onCta: () => openStakeholderForm(),
      })));
      return;
    }

    const ownership = ownershipByStakeholder(db, { base: 'diluted', includePool: true });
    const byHolder = new Map(ownership.rows.map((r) => [r.stakeholderId, r]));
    const holdings = (id) => byHolder.get(id);
    const heldByHolder = new Map();
    const recordCounts = new Map();
    for (const s of store.securities) recordCounts.set(s.stakeholderId, (recordCounts.get(s.stakeholderId) || 0) + 1);
    for (const s of db.securities) {
      const list = heldByHolder.get(s.stakeholderId);
      if (list) list.push(s);
      else heldByHolder.set(s.stakeholderId, [s]);
    }

    const table = el('table.data', {},
      el('caption.visually-hidden', {}, '股东与持股人列表'),
      el('thead', {}, el('tr', {},
        el('th.col-holder', { scope: 'col' }, '姓名/名称'),
        el('th', { scope: 'col' }, '类型'),
        el('th.num', { scope: 'col' }, '持有证券数'),
        el('th.num', { scope: 'col' }, '完全稀释股数'),
        el('th.num', { scope: 'col' }, '未归属股数'),
        el('th.num', { scope: 'col' }, '持股比例'),
        el('th.no-print', { scope: 'col' }, el('span.visually-hidden', {}, '操作'))
      )),
      el('tbody', {}, [...store.stakeholders]
        .sort((a, b) => (holdings(b.id)?.shares || 0) - (holdings(a.id)?.shares || 0))
        .map((h) => {
          const own = holdings(h.id);
          const held = heldByHolder.get(h.id) || [];
          const count = recordCounts.get(h.id) || 0;
          const unvested = unvestedTotal(held, today);
          const href = `#/stakeholders/${encodeURIComponent(h.id)}`;
          return el('tr.rowlink', {
            onclick: (e) => { if (!e.target.closest('button, a')) navigate(href); },
          },
            el('td.col-holder', {}, holderCell(h, h.email || stakeholderKindInfo(h.kind).label, { href })),
            el('td', {},
              el('span.badge', {}, stakeholderKindInfo(h.kind).label),
              h.departed ? el('div.small.muted', { style: { marginTop: '2px' } }, h.departed > today ? '即将离职' : '已离职') : null),
            el('td.num', {}, String(count)),
            el('td.num', {}, own ? shares(own.shares) : '-'),
            el('td.num', {}, unvested > 0 ? shares(unvested) : '-'),
            el('td.num', {}, own ? pct(own.pct) : '-'),
            el('td.no-print', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
              el('button.icon-btn', {
                html: icon('pencil', 16, 2), 'aria-label': `编辑 ${h.name}`,
                onclick: () => openStakeholderForm(h),
              }),
              el('button.icon-btn', {
                html: icon('trash', 16, 2), 'aria-label': `删除 ${h.name}`,
                onclick: () => removeStakeholder(h, count),
              }))
          );
        }))
    );
    listWrap.append(el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '股东与持股人表' }, table));
  }

  async function removeStakeholder(holder, securityCount) {
    const refused = store.stakeholderDeleteRefusal(holder.id);
    if (refused) {
      toast(refused, { icon: 'alert' });
      return;
    }
    const held = store.securities.filter((s) => s.stakeholderId === holder.id);
    const attachments = held.flatMap((s) => s.attachments || []);
    const cascade = securityCount
      ? `此操作将同时删除其名下的 ${securityCount} 项证券记录并改变股权架构表。`
      : '该股东名下目前未持有任何证券。';
    let deleteFiles = false;
    if (attachments.length) {
      const choice = await attachmentChoiceDialog({
        title: `删除 ${holder.name}？`,
        count: attachments.length,
        message: `${cascade} 相关记录在本地存储中附带了 ${attachments.length} 个附件。撤销操作可恢复记录本身，但无法恢复已删除的文件。`,
      });
      if (!choice) return;
      deleteFiles = choice === 'delete';
    } else {
      const ok = await confirmDialog({
        title: `删除 ${holder.name}？`,
        message: cascade,
        confirmLabel: '删除',
      });
      if (!ok) return;
    }
    try {
      const { undo } = await store.deleteStakeholder(holder.id);
      if (deleteFiles) await store.deleteAttachmentFiles(attachments);
      store.logActivity(`已从股权架构表中移除股东：${holder.name}`, 'users');
      toast('股东已删除', {
        icon: 'trash',
        action: {
          label: '撤销',
          onClick: () => undo()
            .then(() => store.logActivity(`已恢复股东：${holder.name}`, 'refresh'))
            .catch((err) => toast(isRefusal(err) ? err.message : '撤销失败，请检查网络连接',
              { icon: isRefusal(err) ? 'alert' : 'wifiOff' })),
        },
      });
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '删除失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
  }

  const root = el('div', {},
    viewHead('股东与持股人', '管理所有当前及潜在股权持有人',
      el('button.btn.btn-primary', {
        html: icon('plus', 15, 2.2),
        onclick: () => openStakeholderForm(),
      }, ' 添加股东')),
    listWrap
  );
  render();
  return root;
}
