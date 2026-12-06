import { formPage } from '../ui/form.js';
import { app, lookup, myName } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { ISSUE_PRIORITIES } from '../core/status.js';
import { createIssue, recordMeter } from '../core/actions.js';
import { options, emptyPage, meterUnitLabel } from './common.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('issues', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到该故障问题', '可能已被删除。');
  const rec = existing || { vehicleId: ctx.query.vehicle || null, priority: 'none', reportedDate: app.today(), reportedBy: myName(), labels: [] };
  // The unit of the vehicle chosen in the form, not the one it opened with.
  const unit = (vals) => meterUnitLabel(lookup.vehicle(vals?.vehicleId ?? rec.vehicleId));
  const page = formPage({
    title: existing ? `编辑故障 #${existing.number}` : '上报故障',
    crumbs: [{ label: '故障问题', href: '#/issues' }, existing ? { label: `#${existing.number}`, href: `#/issues/${existing.id}` } : { label: '新建' }],
    record: rec,
    saveLabel: existing ? '保存故障' : '提交故障',
    sections: [
      {
        id: 'details',
        title: '故障信息',
        fields: [
          { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
          { id: 'summary', label: '问题摘要', required: true, placeholder: '例如：右后刹车灯不亮', span: 2, maxlength: 140 },
          { id: 'description', label: '详细描述', type: 'textarea', span: 2, rows: 4 },
          { id: 'priority', label: '优先级', type: 'select', required: true, options: () => ISSUE_PRIORITIES.map((p) => ({ value: p.id, label: p.label })) },
          { id: 'labels', label: '标签', type: 'tags', options: () => [...new Set(store.all('issues').flatMap((i) => i.labels || []))] },
          { id: 'reportedDate', label: '上报日期', type: 'date', required: true },
          { id: 'reportedBy', label: '上报人' },
          { id: 'meter', label: '上报时里程', type: 'number', min: 0, unit, hint: '选填，将同步记录为一条里程读数。' },
        ],
      },
      {
        id: 'assignment',
        title: '指派与截止日期',
        fields: [
          { id: 'assigneeId', label: '指派给', type: 'picker', options: options.contacts(null, rec.assigneeId), placeholder: '未指派', span: 2 },
          { id: 'dueDate', label: '截止日期', type: 'date' },
          { id: 'dueMeter', label: '截止里程', type: 'number', min: 0, unit },
        ],
      },
    ],
    onCancel: () => back(existing ? `/issues/${existing.id}` : '/issues'),
    onSave: async (v) => {
      // Build on the stored record, not the one the form opened with: files
      // and other changes may have arrived meanwhile.
      const cur = existing && store.get('issues', existing.id);
      if (existing && !cur) {
        toast('该故障已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const data = { ...v, assigneeId: v.assigneeId || null, dueDate: v.dueDate || null };
      let saved;
      if (existing) saved = store.put('issues', { ...cur, ...data });
      else saved = await createIssue(store, data);
      // A cleared meter removes the reading this issue recorded.
      if (v.meter != null || existing) recordMeter(store, { vehicleId: v.vehicleId, value: v.meter, date: v.reportedDate, source: { type: 'issue', id: saved.id } });
      page.form.markClean();
      toast(existing ? '故障已保存' : `故障 #${saved.number} 已提交`);
      navigate(`/issues/${saved.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: existing ? '编辑故障' : '上报故障', dirty: () => page.form.dirty() };
}
