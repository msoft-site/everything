/**
 * First sign-in: ask for the company name and offer sample data, so a new
 * account never starts on a blank, confusing screen.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput, select } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { app } from '../app.js';
import { COLLECTIONS } from '../core/store.js';
import { TEAM_COLORS } from '../core/format.js';

export function maybeOnboard() {
  const store = app.store;
  // Only for a genuinely new account: the backend must have answered and
  // never been written to. An empty store because the first load failed
  // (offline, timeout) must never be mistaken for a new company.
  const check = () => {
    const s = store.state;
    if (!s.synced) return false;
    unsub?.();
    const empty = COLLECTIONS.every((c) => c === 'accounts' || store.all(c).length === 0);
    if (!s.settings.onboarded && empty) openOnboarding();
    return true;
  };
  let unsub = null;
  if (!check()) unsub = store.subscribe(() => check());
}

const PORTFOLIOS = ['自有出租房产', '受托代管业主房产', '两者兼有', '商业地产物业'];

export function openOnboarding() {
  const store = app.store;
  const name = textInput({ name: 'name', placeholder: '例如：晨光物业管理有限公司', autocomplete: 'organization' });
  const owner = textInput({ name: 'owner', value: app.user?.username || '', autocomplete: 'name' });
  const portfolio = select({ name: 'portfolio', value: PORTFOLIOS[0], options: PORTFOLIOS });
  const currency = select({
    name: 'currency',
    value: 'USD',
    options: ['USD', 'CNY', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD'].map((c) => ({ value: c, label: c })),
  });
  openDialog({
    title: '设置您的公司',
    body: h(
      'div.stack',
      h('p.muted', '填写基本信息以便用于收据、对账单和统计报表，之后可随时在“系统设置”中修改。'),
      h('div.form-grid', field('公司名称', name, { span2: true }), field('您的姓名', owner), field('管理物业类型', portfolio), field('结算币种', currency)),
      h('div.notice.accent', icon('sparkles'), h('span', '想先体验一下功能？可加载包含一年租金记录的示例物业组合，准备好后随时在设置中清除。')),
    ),
    footer: ({ close }) => [
      h(
        'button.btn',
        {
          type: 'button',
          onClick: async () => {
            const { buildSampleData } = await import('../core/sample.js');
            const data = buildSampleData(app.today());
            for (const [coll, recs] of Object.entries(data.collections)) store.bulkPut(coll, recs.map((r) => (coll === 'accounts' ? r : { ...r, sample: true })));
            store.saveSettings({ ...data.settings, sampleData: true, onboarded: true });
            close();
            toast('已加载示例物业组合，可随时在设置中清除。');
          },
        },
        '加载示例物业组合',
      ),
      h('div.spacer'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            store.saveSettings({ company: { name: name.value.trim() }, currency: currency.value, portfolio: portfolio.value, onboarded: true });
            if (owner.value.trim()) store.put('team', { name: owner.value.trim(), email: '', role: '所有者', color: TEAM_COLORS[0], active: true });
            close();
            toast('设置已完成，请添加您的第一个房产项目开始使用。', { action: { label: '添加房产', run: () => (location.hash = '#/properties/new') } });
          },
        },
        '开始使用',
      ),
    ],
  });
}
