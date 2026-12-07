/**
 * First sign-in: ask for the business name and offer sample data, so a new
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
  // (offline, timeout) must never be mistaken for a new business.
  const check = () => {
    const s = store.state;
    if (!s.synced) return false;
    unsub?.();
    if (s.remoteEmpty && !s.settings.onboarded && COLLECTIONS.every((c) => store.all(c).length === 0)) openOnboarding();
    return true;
  };
  let unsub = null;
  if (!check()) unsub = store.subscribe(() => check());
}

const INDUSTRIES = ['园林绿化与草坪养护', '保洁服务', '暖通空调', '管道维修', '电工服务', '综合维修', '油漆涂装', '害虫防治', '泳池与水疗养护', '玻璃清洁', '除雪服务', '其他'];

export function openOnboarding() {
  const store = app.store;
  const name = textInput({ name: 'name', placeholder: '例如：绿线户外服务', autocomplete: 'organization' });
  const owner = textInput({ name: 'owner', value: app.user?.username || '', autocomplete: 'name' });
  const industry = select({ name: 'industry', value: INDUSTRIES[0], options: INDUSTRIES });
  const currency = select({
    name: 'currency',
    value: 'CNY',
    options: [
      { value: 'CNY', label: '人民币 (CNY)' },
      { value: 'USD', label: '美元 (USD)' },
      { value: 'CAD', label: '加元 (CAD)' },
      { value: 'EUR', label: '欧元 (EUR)' },
      { value: 'GBP', label: '英镑 (GBP)' },
      { value: 'AUD', label: '澳元 (AUD)' },
      { value: 'NZD', label: '新西兰元 (NZD)' },
    ],
  });
  openDialog({
    title: '设置您的企业',
    body: h(
      'div.stack',
      h('p.muted', '填写几项基本信息，使报价单与发票格式准确无误。您随时可以在“设置”中修改这些信息。'),
      h(
        'div.form-grid',
        field('企业名称', name, { span2: true }),
        field('您的姓名', owner),
        field('所属行业', industry),
        field('默认货币', currency),
      ),
      h(
        'div.notice.accent',
        icon('sparkles'),
        h('span', '想先体验一下？您可以加载示例数据来预览完整的一周业务排班，准备好后再随时在“设置”中清除。'),
      ),
    ),
    footer: ({ close }) => [
      h(
        'button.btn',
        {
          type: 'button',
          onClick: async (e) => {
            const btn = e.currentTarget;
            // Loading the sample data takes a moment; a second click must not add it twice.
            if (btn.disabled) return;
            btn.disabled = true;
            let buildSampleData;
            try {
              ({ buildSampleData } = await import('../core/sample.js'));
            } catch {
              btn.disabled = false;
              toast('示例数据加载失败，请检查网络连接后重试。', { type: 'error' });
              return;
            }
            const data = buildSampleData(app.today());
            for (const [coll, recs] of Object.entries(data.collections)) store.bulkPut(coll, recs.map((r) => ({ ...r, sample: true })));
            store.saveSettings({ ...data.settings, sampleData: true, onboarded: true });
            close();
            toast('示例数据已加载，您随时可在“设置”中清除。');
          },
        },
        '加载示例数据',
      ),
      h('div.spacer'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            store.saveSettings({
              company: { name: name.value.trim() },
              currency: currency.value,
              industry: industry.value,
              onboarded: true,
            });
            if (owner.value.trim()) {
              store.put('team', { name: owner.value.trim(), email: '', role: 'owner', color: TEAM_COLORS[0], laborRate: 0, active: true });
            }
            close();
            toast('设置完成！添加您的第一位客户开始使用吧。');
          },
        },
        '开始使用',
      ),
    ],
  });
}
