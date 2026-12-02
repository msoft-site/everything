/**
 * First-run onboarding: one decision (set up / sample data / skip) and one
 * setting (currency). Gated on an empty dataset; closing at any point marks
 * onboarding done, so it never nags twice.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { sampleDataset } from '../lib/sample.js';
import { openContactForm } from './forms.js';

const CURRENCIES = [
  { code: 'CNY', name: '人民币' },
  { code: 'USD', name: '美元' },
  { code: 'EUR', name: '欧元' },
  { code: 'GBP', name: '英镑' },
  { code: 'HKD', name: '港币' },
  { code: 'JPY', name: '日元' },
  { code: 'CAD', name: '加元' },
  { code: 'AUD', name: '澳元' },
  { code: 'INR', name: '印度卢比' },
  { code: 'BRL', name: '巴西雷亚尔' },
  { code: 'CHF', name: '瑞士法郎' },
  { code: 'SEK', name: '瑞典克朗' },
];

export function shouldOnboard(store) {
  return !store.settings.onboarded && !store.settings.sampleData
    && store.contacts.length === 0 && store.companies.length === 0
    && store.deals.length === 0;
}

export function openOnboarding() {
  const body = el('div');

  const markDone = () => {
    if (!store.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };
  const modal = openModal({ title: '欢迎使用客户关系管理 (CRM)', content: body, onClose: markDone });

  const skipBtn = () => el('button.btn.btn-ghost.btn-block.mt-sm', {
    type: 'button',
    onclick: () => { markDone(); modal.close(); },
  }, '暂时跳过');

  /* Step 0 - welcome */
  function renderWelcome() {
    clear(body);
    append(body, [
      el('div.empty.onboard-hero', {},
        el('img.onboard-mark', { src: './icon-192.png', width: 58, height: 58, alt: '' }),
        el('h3', {}, '掌控销售管道，数据自主可控'),
        el('p', {}, '全流程跟踪线索、客户企业、商机和跟进动态，获取真实可靠的业绩预测。数据安全存储在本地，绝不上报外泄。')
      ),
      el('button.btn.btn-primary.btn-block.btn-tall', {
        type: 'button',
        onclick: renderCurrency,
      }, '配置我的销售管道'),
      el('button.btn.btn-ghost.btn-block.btn-dashed.mt-sm', {
        type: 'button',
        html: icon('sparkle', 15, 2),
        onclick: useSampleData,
      }, ' 体验示例数据'),
      skipBtn()
    ]);
  }

  async function useSampleData(e) {
    // currentTarget, not target: the button carries an icon, so a click on
    // the SVG would otherwise "disable" the svg and leave the button live.
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await store.importAll(sampleDataset(store));
    } catch (err) {
      console.error(err);
      toast('无法加载示例数据，请检查网络连接', { icon: 'wifiOff' });
      btn.disabled = false;
      return;
    }
    modal.close();
    toast('已加载示例数据，可随时在顶部横幅中一键清除', { icon: 'sparkle' });
  }

  /* Step 1 - currency, then straight into the first lead */
  function renderCurrency() {
    clear(body);
    let picked = store.settings.currency;
    append(body, [
      el('h3.onboard-h', {}, '您使用哪种结算币种？'),
      el('p.onboard-p', {}, '商机金额、销售漏斗汇总与业绩预测将以此币种显示。'),
      el('div.field', {},
        el('div.select-wrap', {},
          el('select.select', {
            'aria-label': '币种',
            onchange: (ev) => { picked = ev.target.value; },
          }, CURRENCIES.map((c) =>
            el('option', { value: c.code, selected: c.code === picked }, `${c.code} · ${c.name}`)))
        )
      ),
      el('button.btn.btn-primary.btn-block.btn-tall', {
        type: 'button',
        onclick: async (ev) => {
          ev.currentTarget.disabled = true;
          await store.updateSettings({ currency: picked, onboarded: true }).catch(() => {});
          modal.close();
          // The natural first move in an empty CRM: add the first lead.
          openContactForm();
        },
      }, '添加第一条线索'),
      skipBtn(),
    ]);
  }

  renderWelcome();
}
