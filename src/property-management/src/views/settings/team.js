/** Settings > Team members: the people work is assigned to. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { field, textInput, avatar, emptyState } from '../../ui/components.js';
import { formDialog, confirmDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { TEAM_COLORS } from '../../core/format.js';

export function teamSection() {
  const store = app.store;
  const list = [...store.all('team')].sort((a, b) => (a.active === false) - (b.active === false) || String(a.name).localeCompare(String(b.name)));
  return h(
    'div.stack.settings-stack',
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '团队成员', h('span.count', ` ${list.length}`)), h('button.btn.sm.primary', { type: 'button', onClick: () => memberDialog() }, icon('user-plus', 14), '添加成员')),
      h(
        'div.card-body.flush',
        list.length
          ? h(
              'ul.list',
              list.map((m) =>
                h(
                  'li',
                  h(
                    'div.list-item',
                    avatar(m.name, { color: m.color }),
                    h(
                      'div.grow',
                      { style: { minWidth: '0' } },
                      h('div.title', m.name, m.active === false ? h('span.pill.plain.inline-pill', '已停用') : null),
                      h('div.meta.truncate', [m.role, m.email, m.phone].filter(Boolean).join(' · ') || '暂无联系方式'),
                    ),
                    h('button.btn.sm', { type: 'button', onClick: () => memberDialog(m), 'aria-label': `编辑 ${m.name}` }, '编辑'),
                  ),
                ),
              ),
            )
          : emptyState({ compact: true, icon: 'users', title: '添加您的团队成员', text: '将报修工单、待办任务和房屋巡检指派给团队成员，并为每处房产指定物业经理。', actions: [h('button.btn.primary', { type: 'button', onClick: () => memberDialog() }, icon('user-plus', 16), '添加成员')], headingLevel: 3 }),
      ),
    ),
    h('p.subtle.settings-lead', '团队成员是指您可向其指派工作的人员。如需让他们使用各自账户登录本应用，请开启“团队登录”。', ' ', h('a', { href: '#/settings/access' }, '前往团队登录设置')),
  );
}

export function memberDialog(m = null) {
  const store = app.store;
  let color = m?.color || TEAM_COLORS[store.all('team').length % TEAM_COLORS.length];
  const swatches = h(
    'div.color-swatches',
    { role: 'radiogroup', 'aria-label': '颜色' },
    TEAM_COLORS.map((c, i) =>
      h('button', {
        type: 'button',
        role: 'radio',
        'aria-checked': String(c === color),
        'aria-label': `颜色 ${i + 1}`,
        style: { '--sw': c },
        onClick: (e) => {
          color = c;
          for (const b of swatches.children) b.setAttribute('aria-checked', String(b === e.currentTarget));
        },
      }),
    ),
  );
  return formDialog({
    title: m ? `编辑 ${m.name}` : '添加团队成员',
    submitLabel: m ? '保存' : '添加成员',
    body: h(
      'div.form-grid',
      field('姓名', textInput({ name: 'name', value: m?.name || '', required: true, autocomplete: 'name' }), { span2: true }),
      field('职位/角色', textInput({ name: 'role', value: m?.role || '', placeholder: '例如：物业经理', list: 'pm-roles' }), { span2: true }),
      h('datalist#pm-roles', ['所有者', '物业经理', '租赁专员', '财务/记账员', '维修主管', '维修技师'].map((r) => h('option', { value: r }))),
      field('电子邮箱', textInput({ name: 'email', type: 'email', value: m?.email || '', autocomplete: 'email' })),
      field('联系电话', textInput({ name: 'phone', type: 'tel', value: m?.phone || '', autocomplete: 'tel' })),
      h('div.field.span-2', h('span.field-label', '代表色'), swatches),
      m ? h('label.check.span-2', h('input', { type: 'checkbox', name: 'active', checked: m.active !== false }), '启用（显示在指派人员列表中）') : null,
    ),
    extraFooter: m
      ? ({ close }) =>
          h(
            'button.btn.ghost.subtle-danger',
            {
              type: 'button',
              onClick: async () => {
                close();
                const ok = await confirmDialog({ title: `移除 ${m.name}？`, message: '其名下未完成的工作将变为未指派状态。若希望在历史记录中保留其姓名，请改为停用。', confirmLabel: '移除', danger: true });
                if (!ok) return;
                const removed = store.remove('team', m.id);
                toast(`已移除 ${m.name}`, { action: { label: '撤销', run: () => store.restore('team', removed) } });
              },
            },
            '移除',
          )
      : null,
    onSubmit: (fd) => {
      store.put('team', {
        ...(m || {}),
        name: String(fd.get('name')).trim(),
        role: String(fd.get('role') || '').trim(),
        email: String(fd.get('email') || '').trim(),
        phone: String(fd.get('phone') || '').trim(),
        color,
        active: m ? fd.get('active') === 'on' : true,
      });
      toast(m ? '团队成员已更新' : '团队成员已添加');
    },
  });
}
