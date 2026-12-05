/**
 * First-run onboarding: one decision (set up / sample data / skip), a short
 * setup step (store name, currency, tax), and the offer to bring a catalog in
 * from a spreadsheet - the moment a shop moving off another till still has the
 * file in hand. Gated on an empty dataset; closing at any point marks
 * onboarding done - everything here can also be changed later in Settings.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store, STORE_TEXT_MAX } from '../lib/store.js';
import { CURRENCIES, parseRate } from '../lib/money.js';
import { sampleDataset } from '../lib/sample.js';
import { openProductImport } from './product-import.js';

export function shouldOnboard(store) {
  return !store.settings.onboarded && !store.settings.sampleData
    && store.products.length === 0 && store.months.length === 0;
}

export function openOnboarding() {
  const body = el('div');

  const markDone = () => {
    if (!store.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };
  /**
   * Installing the sample data replaces the whole dataset, the same write a
   * restore makes. The welcome screen holds still while it is out rather
   * than handing back a register the install is still writing under.
   */
  let installing = false;
  const modal = openModal({
    title: '欢迎使用收银系统', content: body, onClose: markDone, canClose: () => !installing,
  });

  const skipBtn = (label = '暂时跳过') => el('button.btn.btn-ghost.btn-block', {
    type: 'button', style: { marginTop: '10px' },
    onclick: () => { markDone(); modal.close(); },
  }, label);

  /* Step 0 - welcome */
  function renderWelcome() {
    clear(body);
    append(body, [
      el('div.empty', { style: { padding: '10px 8px 4px' } },
        el('div.empty-icon', {
          html: icon('store', 30),
          style: { background: 'var(--accent-wash)', color: 'var(--accent)' },
        }),
        el('h3', { style: { fontSize: '19px' } }, '高效收银，随时随地掌握经营'),
        el('p', {}, '销售开单、小票打印、库存盘点与营业数据洞察。所有数据均安全保存在您的本地存储中。')
      ),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px' },
        onclick: renderSetup,
      }, '配置我的店铺信息'),
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', style: { marginTop: '10px', border: '1px dashed var(--hairline-strong)' },
        html: icon('sparkle', 15, 2),
        onclick: useSampleData,
      }, ' 体验示例数据'),
      skipBtn()
    ]);
  }

  async function useSampleData(e) {
    // currentTarget, not target: the tap usually lands on the button's icon,
    // and disabling an <svg> leaves the button live for a second tap - which
    // would install a whole second dataset over the first.
    const btn = e.currentTarget;
    btn.disabled = true;
    installing = true;
    try {
      await store.importAll(sampleDataset(store));
    } catch (err) {
      console.error(err);
      installing = false;
      toast('无法加载示例数据，请检查网络连接', { icon: 'wifiOff' });
      btn.disabled = false;
      return;
    }
    installing = false;
    modal.close();
    toast('已加载示例数据，可随时在顶部横幅清除', { icon: 'sparkle' });
  }

  /* Step 1 - store details, then straight to the register */
  function renderSetup() {
    clear(body);
    const nameInput = el('input.input', {
      type: 'text', placeholder: '例如：街角烘焙咖啡馆', maxLength: STORE_TEXT_MAX.storeName,
      autocomplete: 'organization', 'aria-label': '门店名称',
    });
    let picked = store.settings.currency;
    const taxName = el('input.input', { type: 'text', value: '销售税', maxLength: 40, 'aria-label': '税率名称' });
    const taxRate = el('input.input', {
      type: 'text', inputmode: 'decimal', placeholder: '0', 'aria-label': '税率百分比',
    });
    // Remembered across retries: if the rate landed but the settings write
    // behind it failed, tapping the button again must not add it twice.
    let taxAdded = false;

    append(body, [
      el('h3.onboard-h', {}, '介绍您的门店'),
      el('p.onboard-p', {}, '门店名称将显示在小票上。商品和更多税率可随时在之后添加。'),
      el('div.field', {}, el('label.label', {}, '门店名称'), nameInput),
      el('div.field', {},
        el('label.label', {}, '结算币种'),
        el('div.select-wrap', {},
          el('select.select', {
            'aria-label': '结算币种',
            onchange: (ev) => { picked = ev.target.value; },
          }, CURRENCIES.map((c) =>
            el('option', { value: c.code, selected: c.code === picked }, `${c.code} · ${c.name}`)))
        )
      ),
      el('div.field', {},
        el('label.label', {}, '税率（选填）'),
        el('div.row', {},
          el('div.grow', {}, taxName),
          el('div', { style: { width: '110px', position: 'relative' } },
            taxRate,
            el('span.input-suffix', { 'aria-hidden': 'true' }, '%'))
        )
      ),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px', marginTop: '6px' },
        onclick: async (ev) => {
          const btn = ev.currentTarget;
          // The rate parser, not the money parser: '8.875' must keep its
          // third decimal, not round to 8.88 on every sale thereafter.
          const rate = parseRate(taxRate.value);
          // The field is optional, but a typed rate that didn't parse must
          // not be skipped in silence - the register would ring up every
          // sale tax-free and nobody would know why.
          if (taxRate.value.trim() && rate === null) {
            toast('请输入 0 到 100 之间的税率', { icon: 'alert' });
            taxRate.focus();
            return;
          }
          btn.disabled = true;
          try {
            if (rate && !taxAdded) {
              await store.addTax({ name: taxName.value || '销售税', rate });
              taxAdded = true;
            }
            await store.updateSettings({
              storeName: nameInput.value.trim(),
              currency: picked,
              onboarded: true,
            });
          } catch (err) {
            console.error(err);
            btn.disabled = false;
            toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
            return;
          }
          renderProducts();
        },
      }, '下一步'),
      skipBtn()
    ]);
    nameInput.focus();
  }

  /* Step 2 - the catalog. A shop moving off another till has its product list
     in a spreadsheet already, and this is the moment they have it in hand;
     typing three hundred products into a form one at a time is where a trial
     ends. Skipping is one tap and costs nothing. */
  function renderProducts() {
    clear(body);
    append(body, [
      el('h3.onboard-h', {}, '导入您的商品'),
      el('p.onboard-p', {}, '已有电子表格商品清单？现在即可批量导入——每行只需包含名称和售价即可。您也可以稍后逐个添加商品。'),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '13px', marginTop: '6px' },
        html: icon('fileUp', 16, 2),
        onclick: () => {
          // The import sheet opens over this one and closes it on success, so
          // the shopkeeper lands on a register that already has their tiles.
          openProductImport({ onDone: () => { markDone(); modal.close(); } });
        },
      }, ' 导入 CSV 文件'),
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', style: { marginTop: '10px' },
        onclick: () => {
          markDone();
          modal.close();
          toast('设置完成！可在「商品档案」页添加您的第一件商品', { icon: 'circleCheck' });
        },
      }, '进入收银台'),
    ]);
  }

  renderWelcome();
}
