/** Columns and cells for communication logs, shared by the log list and contact pages. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { matterLink, contactLink, userChip } from './common.js';
import { formatDate, formatTime } from '../core/dates.js';
import { formatHoursDecimal } from '../core/duration.js';

export const KIND_META = {
  phone: { label: '通话', icon: 'phone' },
  email: { label: '邮件', icon: 'mail' },
  meeting: { label: '会谈', icon: 'users' },
  message: { label: '内部消息', icon: 'message' },
};

export function kindCell(kind) {
  const k = KIND_META[kind] || KIND_META.phone;
  return h(`span.comm-kind.k-${kind || 'phone'}`, h('span.comm-kind-icon', icon(k.icon, 14)), h('span', k.label));
}

export function directionCell(c) {
  if (c.direction === 'in') return h('span.icon-text', icon('phone-in', 14), '呼入/收件');
  if (c.direction === 'out') return h('span.icon-text', icon('phone-out', 14), '呼出/发件');
  return h('span.subtle', c.kind === 'message' ? '内部' : '');
}

async function openLog(c) {
  const { openLogDialog } = await import('./dialogs.js');
  openLogDialog({ log: c });
}

/** Who the log is with: a contact, or the colleague an internal message went to. */
export function partyCell(c) {
  if (c.kind === 'message') return c.toUserId ? userChip(c.toUserId) : h('span.subtle', '案件全体成员');
  return c.contactId ? contactLink(c.contactId) : h('span.subtle', '无联系人');
}

const stamp = (c) => `${c.date || ''} ${c.time || ''}`;

/** Column definitions. opts.matter / opts.party toggle those columns. */
export function commColumns({ matter = true, party = true } = {}) {
  return [
    { id: 'kind', label: '类型', width: '160px', render: (c) => kindCell(c.kind), sort: (c) => KIND_META[c.kind]?.label || '' },
    {
      id: 'subject',
      label: '主题',
      fixed: true,
      width: '30%',
      render: (c) => h('button.link-btn.cell-btn.truncate', { type: 'button', onClick: () => openLog(c), title: c.subject }, c.subject || '无主题'),
      sort: (c) => c.subject || '',
    },
    matter
      ? { id: 'matter', label: '案件', render: (c) => (c.matterId ? matterLink(c.matterId, { short: true }) : h('span.subtle', '无')), sort: (c) => lookup.matter(c.matterId)?.displayNumber || '' }
      : null,
    party ? { id: 'party', label: '对象', render: partyCell, sort: (c) => (c.kind === 'message' ? lookup.userName(c.toUserId) : lookup.contactName(c.contactId)) } : null,
    { id: 'from', label: '记录人', hidden: true, render: (c) => (c.fromUserId ? userChip(c.fromUserId) : ''), sort: (c) => lookup.userName(c.fromUserId) },
    { id: 'direction', label: '方向', render: directionCell, sort: (c) => c.direction || '' },
    { id: 'date', label: '日期', width: '150px', render: (c) => h('span.num', formatDate(c.date), c.time ? h('span.subtle', ` ${formatTime(c.time)}`) : null), sort: stamp },
    { id: 'duration', label: '工时', align: 'r', width: '80px', render: (c) => (c.minutes ? h('span.num', formatHoursDecimal(c.minutes, 1)) : h('span.subtle', '')), sort: (c) => c.minutes || 0 },
    {
      id: 'time',
      label: '工时记录',
      srLabel: '工时记录',
      width: '100px',
      render: (c) => {
        const a = c.activityId ? app.store.get('activities', c.activityId) : null;
        return a ? h('span.icon-text.text-success', { title: '已记录为工时' }, icon('clock', 14), '已记录') : h('span.subtle', '');
      },
      sort: (c) => (c.activityId ? 1 : 0),
    },
  ].filter(Boolean);
}

/** Compact phone row. */
export function commMobile(c) {
  const k = KIND_META[c.kind] || KIND_META.phone;
  const who = c.kind === 'message' ? lookup.userName(c.toUserId) || '内部' : lookup.contactName(c.contactId);
  return h(
    'button.list-item.list-btn',
    { type: 'button', onClick: () => openLog(c) },
    h('span.comm-kind-icon', icon(k.icon, 16)),
    h('span.grow', h('span.title.truncate', c.subject || '无主题'), h('span.sub', [formatDate(c.date), who, lookup.matter(c.matterId)?.displayNumber].filter(Boolean).join(' · '))),
    c.minutes ? h('span.num.subtle', `${formatHoursDecimal(c.minutes, 1)} 小时`) : null,
  );
}
