import { formPage } from '../ui/form.js';
import { app, canEdit } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { VENDOR_KINDS } from '../core/status.js';
import { emptyPage, noPermissionPage } from './common.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('vendors', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到供应商', '该供应商可能已被删除。');
  if (!canEdit('vendors')) return noPermissionPage('供应商');
  const page = formPage({
    title: existing ? `编辑 ${existing.name}` : '新建供应商',
    crumbs: [{ label: '供应商', href: '#/vendors' }, { label: existing ? existing.name : '新建' }],
    record: existing || { kinds: ['service'] },
    saveLabel: existing ? '保存供应商' : '添加供应商',
    sections: [
      {
        id: 'vendor',
        title: '供应商信息',
        fields: [
          { id: 'name', label: '名称', required: true, span: 2 },
          { id: 'kinds', label: '类别', type: 'multipicker', span: 2, options: () => VENDOR_KINDS.map((k) => ({ value: k.id, label: k.label })) },
          { id: 'contactName', label: '联系人' },
          { id: 'phone', label: '电话', inputType: 'tel' },
          { id: 'email', label: '邮箱', inputType: 'email', validate: (v) => (v && !/^\S+@\S+\.\S+$/.test(v) ? '请输入有效的电子邮箱地址。' : null) },
          { id: 'website', label: '网站', inputType: 'url', placeholder: 'https://' },
          { id: 'address', label: '地址', type: 'textarea', rows: 2, span: 2 },
          { id: 'accountNumber', label: '客户账号' },
          { id: 'notes', label: '备注', type: 'textarea', rows: 2, span: 2 },
        ],
      },
    ],
    onCancel: () => back(existing ? `/vendors/${existing.id}` : '/vendors'),
    onSave: (v) => {
      const cur = existing && store.get('vendors', existing.id);
      if (existing && !cur) {
        toast('该供应商已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const saved = store.put('vendors', { ...(cur || { archived: false, attachments: [] }), ...v });
      page.form.markClean();
      toast(existing ? '供应商已保存' : '供应商已添加');
      navigate(`/vendors/${saved.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: existing ? '编辑供应商' : '新建供应商', dirty: () => page.form.dirty() };
}
