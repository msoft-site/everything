import { el, clear, requireValue } from '../lib/dom.js';
import { icon } from './icons.js';
import { store, PROJECT_COLORS, LABEL_COLORS } from '../lib/store.js';
import { openModal, confirmDialog } from './modal.js';
import { avatar } from './bits.js';

/**
 * One modal to manage a project's people and labels. Assignees are plain
 * named members (this is a single-account app; members are whoever you
 * plan work for), labels are colored tags.
 */
export function openMembersLabels(projectId) {
  const doc = store.getDoc(projectId);
  if (!doc) return;

  const membersList = el('div.manage-list');
  const labelsList = el('div.manage-list');

  function usageCount(kind, id) {
    return doc.tasks.filter((t) =>
      (kind === 'member' ? t.assigneeIds : t.labelIds).includes(id)).length;
  }

  function renderMembers() {
    clear(membersList);
    if (!doc.members.length) membersList.append(el('p.form-hint', {}, '暂无成员。'));
    for (const m of doc.members) {
      const n = usageCount('member', m.id);
      membersList.append(el('div.manage-row', {},
        avatar(m, 26),
        el('span.manage-name', {}, m.name),
        el('span.manage-sub', {}, n ? `${n} 个任务` : ''),
        el('button.icon-btn.small', {
          html: icon('trash', 15, 2),
          'aria-label': `移除 ${m.name}`,
          onclick: async () => {
            const ok = !n || await confirmDialog({
              title: `移除成员「${m.name}」？`,
              message: `将从 ${n} 个任务中取消指派该成员。`,
              confirmLabel: '移除成员',
            });
            if (!ok) return;
            store.removeMember(projectId, m.id);
            renderMembers();
          },
        })
      ));
    }
  }

  function renderLabels() {
    clear(labelsList);
    if (!doc.labels.length) labelsList.append(el('p.form-hint', {}, '暂无标签。'));
    for (const l of doc.labels) {
      const n = usageCount('label', l.id);
      labelsList.append(el('div.manage-row', {},
        el('span.dot.dot-lg', { style: { background: l.color }, 'aria-hidden': 'true' }),
        el('span.manage-name', {}, l.name),
        el('span.manage-sub', {}, n ? `${n} 个任务` : ''),
        el('button.icon-btn.small', {
          html: icon('trash', 15, 2),
          'aria-label': `删除标签 ${l.name}`,
          onclick: async () => {
            const ok = !n || await confirmDialog({
              title: `删除标签“${l.name}”？`,
              message: `将从 ${n} 个任务中移除该标签。`,
              confirmLabel: '删除标签',
            });
            if (!ok) return;
            store.removeLabel(projectId, l.id);
            renderLabels();
          },
        })
      ));
    }
  }

  /**
   * Colours cycle through the palette by how many entries there already are,
   * rather than being picked at random: two labels created one after the other
   * must not be able to come out the same colour, since colour is the whole of
   * what a label chip on a card says. (The quick-add composer, which creates
   * labels from `#token`, has always worked this way.)
   */
  function addForm({ placeholder, emptyMessage, nextColor, onAdd }) {
    const input = el('input.input', { type: 'text', placeholder, maxLength: 40, 'aria-label': placeholder });
    const btn = el('button.btn.btn-ghost.btn-sm', {
      type: 'submit', html: icon('plus', 14, 2.2),
    }, ' 添加');
    return el('form.manage-add', {
      onsubmit: (e) => {
        e.preventDefault();
        const name = requireValue(input, emptyMessage);
        if (!name) return;
        onAdd(name, nextColor());
        input.value = '';
        input.focus();
      },
    }, input, btn);
  }

  const content = el('div', {},
    el('div.field', {},
      el('span.label', {}, '成员'),
      el('p.form-hint', {}, '用于规划与分配任务的团队成员。可在任务详情中指派成员。'),
      membersList,
      addForm({
        placeholder: '输入成员姓名添加',
        emptyMessage: '请输入成员姓名。',
        nextColor: () => PROJECT_COLORS[doc.members.length % PROJECT_COLORS.length],
        onAdd: (name, color) => { store.addMember(projectId, { name, color }); renderMembers(); },
      })
    ),
    el('div.field', {},
      el('span.label', {}, '标签'),
      labelsList,
      addForm({
        placeholder: '添加标签',
        emptyMessage: '请输入标签名称。',
        nextColor: () => LABEL_COLORS[doc.labels.length % LABEL_COLORS.length],
        onAdd: (name, color) => { store.addLabel(projectId, { name, color }); renderLabels(); },
      })
    )
  );

  renderMembers();
  renderLabels();
  openModal({ title: '成员与标签', content, dismissOnBack: true });
}
