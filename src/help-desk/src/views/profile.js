import { h, uid } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { createEditor } from '../ui/editor.js';
import { toast, toastError } from '../ui/toast.js';
import { app } from '../app.js';

/** Edit your display name and reply signature on this help desk. */
export function profileDialog() {
  const me = app.me;
  const nameId = uid('name');
  const name = h(`input#${nameId}.input`, { value: me?.name || '', maxlength: 80, autocomplete: 'name' });
  const sig = createEditor({ label: '签名', placeholder: '将附加在您的公开回复末尾（选填）', minHeight: 70 });
  sig.setHtml(me?.signature || '');
  openDialog({
    title: '个人资料',
    description: '您在此服务台中向团队成员和客户展示的信息。',
    body: h('div.stack',
      h('div.field', h('label.field-label', { for: nameId }, '显示名称'), name),
      h('div.field', h('span.field-label', '签名'), sig.el)),
    actions: [
      { label: '取消' },
      {
        label: '保存', primary: true,
        run: async () => {
          if (!name.value.trim()) {
            name.setAttribute('aria-invalid', 'true');
            name.focus();
            return false;
          }
          try {
            const res = await app.api.post(`/members/${me.uuid}`, { name: name.value.trim(), signature: sig.getHtml() });
            app.replica.setMembers({ ...app.replica.members, [me.uuid]: res.member });
            toast('个人资料已保存', { kind: 'success' });
            return true;
          } catch (e) {
            toastError(e);
            return false;
          }
        },
      },
    ],
  });
}
