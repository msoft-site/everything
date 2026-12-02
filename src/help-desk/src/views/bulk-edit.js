/** Change several tickets at once from a view. */
import { h, uid } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { selectField, tagsInput, field } from '../ui/components.js';
import { toast, toastError } from '../ui/toast.js';
import { plural } from '../ui/format.js';
import { app } from '../app.js';
import { statusOptions, priorityOptions, typeOptions, assigneeOptions, splitAssignee } from './options.js';

const KEEP = '__keep__';

export function bulkEditDialog(ids, done) {
  const keep = { value: KEEP, label: '保持不变' };
  const state = { status: KEEP, priority: KEEP, type: KEEP, assignee: KEEP, addTags: [], removeTags: [] };
  const mk = (key, opts) => selectField({ id: uid(key), value: KEEP, options: () => [keep, ...opts()], onChange: (v) => { state[key] = v; } });
  const status = mk('status', statusOptions);
  const priority = mk('priority', priorityOptions);
  const type = mk('type', typeOptions);
  const assignee = mk('assignee', assigneeOptions);
  const tagSuggest = () => [...new Set([...app.replica.tickets.values()].flatMap((t) => t.tags || []))].sort();
  const add = tagsInput({ id: uid('add'), onChange: (v) => { state.addTags = v; }, suggestions: tagSuggest, label: '添加标签' });
  const remove = tagsInput({ id: uid('rm'), onChange: (v) => { state.removeTags = v; }, suggestions: tagSuggest, label: '移除标签' });
  openDialog({
    title: `编辑 ${plural(ids.length, '个工单')}`,
    description: '仅更新您修改过的字段。',
    body: h('div.form-grid',
      field('状态', status), field('优先级', priority), field('类型', type), field('负责人', assignee),
      field('添加标签', add), field('移除标签', remove)),
    actions: [
      { label: '取消' },
      {
        label: '更新工单', primary: true,
        run: async () => {
          const base = {};
          if (state.status !== KEEP) base.status = state.status;
          if (state.priority !== KEEP) base.priority = state.priority;
          if (state.type !== KEEP) base.type = state.type;
          if (state.assignee !== KEEP) Object.assign(base, splitAssignee(state.assignee));
          const tagsChange = state.addTags.length || state.removeTags.length;
          if (!Object.keys(base).length && !tagsChange) return true;
          let failed = 0;
          try {
            if (tagsChange) {
              // Tags differ per ticket, so each ticket gets its own list. One
              // that cannot change (a closed ticket) does not stop the rest.
              let first = null;
              for (const id of ids) {
                const t = app.replica.tickets.get(id);
                const tags = [...new Set([...(t?.tags || []), ...state.addTags])].filter((x) => !state.removeTags.includes(x));
                try {
                  await app.updateTicket(id, { patch: { ...base, tags } });
                } catch (e) {
                  failed++;
                  first ||= e;
                }
              }
              if (failed) toastError({ message: `${plural(failed, '个工单')}无法更新：${first.message}` });
            } else {
              // app.bulk reports the tickets that failed.
              const res = await app.bulk(ids, { patch: base });
              failed = (res.results || []).filter((r) => r.error).length;
            }
          } catch (e) {
            toastError(e);
            return false;
          }
          // Nothing changed: stay open to try again.
          if (failed === ids.length) return false;
          toast(`已更新 ${plural(ids.length - failed, '个工单')}。`, { kind: 'success' });
          done?.();
          return true;
        },
      },
    ],
  });
}
