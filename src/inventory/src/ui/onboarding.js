/**
 * First-run onboarding: one decision (set up / sample data / skip) and
 * one setting (currency for cost values). Gated on an empty dataset;
 * closing at any point marks onboarding done.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { CURRENCIES } from '../lib/currencies.js';
import { sampleDataset } from '../lib/sample.js';

export function shouldOnboard(store) {
  return !store.settings.onboarded && !store.settings.sampleData
    && store.products.length === 0 && store.locations.length === 0;
}

export function openOnboarding() {
  const body = el('div');

  const markDone = () => {
    if (!store.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };
  /* Assigned at the bottom, once the body holds the first step. The
     dialog hands focus to the first control it can find, and an empty
     panel leaves it nothing but itself: the welcome step opened with a
     focus ring drawn round the whole sheet, and Tab started one stop
     short of the button it was asking you to press. */
  let modal;

  const skipBtn = () => el('button.btn.btn-ghost.btn-block', {
    type: 'button', style: { marginTop: '10px' },
    onclick: () => { markDone(); modal.close(); },
  }, '暂时跳过');

  /* Step 0 — welcome */
  function renderWelcome() {
    clear(body);
    append(body, [
      el('div.empty', { style: { padding: '10px 8px 4px' } },
        el('img', {
          src: './icon-192.png', width: 56, height: 56, alt: '',
          style: { borderRadius: '14px', marginBottom: '14px' },
        }),
        el('h3', { style: { fontSize: '19px' } }, '您的库存，自主掌控'),
        el('p', {}, '跨库位追踪商品档案、库存数量与采购成本。所有数据安全存储在您的本地空间中，私密可控。')
      ),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px' },
        onclick: renderCurrency,
      }, '配置我的库存档案'),
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', style: { marginTop: '10px', border: '1px dashed var(--hairline-strong)' },
        html: icon('sparkle', 15, 2),
        onclick: useSampleData,
      }, ' 使用示例数据体验'),
      skipBtn()
    ]);
  }

  async function useSampleData(e) {
    // The button, not e.target: a click landing on the sparkle icon
    // would "disable" the SVG and leave the button live for a second,
    // concurrent importAll. (currentTarget is gone after the await.)
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await store.importAll(sampleDataset(store));
    } catch (err) {
      console.error(err);
      toast('示例数据加载失败，请检查网络连接', { icon: 'wifiOff' });
      btn.disabled = false;
      return;
    }
    modal.close();
    toast('已加载示例数据，可随时通过顶部横幅清除', { icon: 'sparkle' });
  }

  /* Step 1 — currency for cost values */
  function renderCurrency() {
    clear(body);
    let picked = store.settings.currency;
    append(body, [
      el('h3.onboard-h', {}, '您使用哪种货币进行采购与核算？'),
      el('p.onboard-p', {}, '采购成本、销售价格与库存货值将以此币种显示，之后可随时在“设置”中修改。'),
      el('div.field', {},
        el('div.select-wrap', {},
          el('select.select', {
            'aria-label': '结算币种',
            onchange: (ev) => { picked = ev.target.value; },
          }, CURRENCIES.map((c) =>
            el('option', { value: c.code, selected: c.code === picked }, `${c.code} - ${c.name}`)))
        )
      ),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px' },
        onclick: async (ev) => {
          ev.target.disabled = true;
          // Onboarding shouldn't dead-end on a flaky write — carry on,
          // but say the pick didn't stick rather than pretending it did.
          await store.updateSettings({ currency: picked }).catch(() => {
            toast('币种保存失败，稍后可在“设置”中调整', { icon: 'wifiOff' });
          });
          markDone();
          modal.close();
          location.hash = '#/products';
        },
      }, '开始管理库存'),
      el('p.small.muted', { style: { margin: '12px 0 0', textAlign: 'center' } },
        '您可以在“商品档案”页添加第一件商品，或直接导入现有的 CSV 表格。'),
      skipBtn()
    ]);
  }

  renderWelcome();
  modal = openModal({ title: '欢迎使用', content: body, onClose: markDone });
}
