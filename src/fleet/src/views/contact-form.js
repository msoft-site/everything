import { formPage } from '../ui/form.js';
import { app, canEdit } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { contactName } from '../core/format.js';
import { options, emptyPage, noPermissionPage } from './common.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('contacts', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到联系人', '该联系人可能已被删除。');
  if (!canEdit('contacts')) return noPermissionPage('联系人');
  const rec = existing ? { ...existing, licenseNumber: existing.license?.number, licenseClass: existing.license?.class, licenseState: existing.license?.state } : { roles: ['operator', 'employee'] };
  const page = formPage({
    title: existing ? `编辑 ${contactName(existing)}` : '新建联系人',
    crumbs: [{ label: '联系人', href: '#/contacts' }, { label: existing ? contactName(existing) : '新建' }],
    record: rec,
    saveLabel: existing ? '保存联系人' : '添加联系人',
    sections: [
      {
        id: 'basic',
        title: '基本信息',
        fields: [
          { id: 'firstName', label: '名', required: true, autocomplete: 'given-name' },
          { id: 'lastName', label: '姓', autocomplete: 'family-name' },
          { id: 'email', label: '邮箱', inputType: 'email', autocomplete: 'email', validate: (v) => (v && !/^\S+@\S+\.\S+$/.test(v) ? '请输入有效的电子邮箱地址。' : null) },
          { id: 'phone', label: '电话', inputType: 'tel', autocomplete: 'tel' },
          { id: 'roles', label: '角色', type: 'multipicker', options: options.roles(), span: 2, hint: '驾驶员可分配车辆；维修技师可分配维修工单。' },
          { id: 'groupId', label: '分组', type: 'picker', options: options.groups(), placeholder: '未分组' },
          { id: 'jobTitle', label: '职位' },
        ],
      },
      {
        id: 'employment',
        title: '任职信息',
        fields: [
          { id: 'employeeNumber', label: '工号' },
          { id: 'hourlyRate', label: '每小时工时费', type: 'money', hint: '用作维修工单中的默认工时费率。' },
          { id: 'startDate', label: '入职日期', type: 'date' },
          { id: 'leaveDate', label: '离职日期', type: 'date', validate: (v, vals) => (v && vals.startDate && v < vals.startDate ? '离职日期不能早于入职日期。' : null) },
        ],
      },
      {
        id: 'license',
        title: '驾驶证',
        intro: '可在“联系人证照续期”中跟踪有效期，以便到期前收到提醒。',
        fields: [
          { id: 'licenseNumber', label: '驾驶证号' },
          { id: 'licenseClass', label: '准驾车型' },
          { id: 'licenseState', label: '发证省/市' },
        ],
      },
      { id: 'notes', title: '备注', fields: [{ id: 'notes', label: '备注', type: 'textarea', span: 2, rows: 3 }] },
    ],
    onCancel: () => back(existing ? `/contacts/${existing.id}` : '/contacts'),
    onSave: (v) => {
      const { licenseNumber, licenseClass, licenseState, ...rest } = v;
      const cur = existing && store.get('contacts', existing.id);
      if (existing && !cur) {
        toast('该联系人已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const saved = store.put('contacts', { ...(cur || { archived: false, attachments: [] }), ...rest, groupId: v.groupId || null, license: licenseNumber || licenseClass || licenseState ? { number: licenseNumber, class: licenseClass, state: licenseState } : null });
      page.form.markClean();
      toast(existing ? '联系人已保存' : '联系人已添加');
      navigate(`/contacts/${saved.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: existing ? '编辑联系人' : '新建联系人', dirty: () => page.form.dirty() };
}
