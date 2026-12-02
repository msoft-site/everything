/**
 * First-run onboarding: one decision — add a contract, load sample data, or
 * skip. Gated on an empty dataset; closing at any point marks onboarding
 * done so it never nags.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { sampleDataset } from '../lib/sample.js';
import { openContractForm } from './contract-form.js';

export function shouldOnboard(store) {
  return !store.settings.onboarded && !store.settings.sampleData
    && store.contracts.length === 0 && store.contacts.length === 0;
}

export function openOnboarding() {
  const markDone = () => {
    if (!store.settings.onboarded) {
      store.updateSettings({ onboarded: true }).catch(() => {});
    }
  };

  const sampleBtn = el('button.btn.btn-ghost.btn-block.btn-dashed', {
    type: 'button', html: icon('sparkle', 15, 2),
    onclick: async () => {
      sampleBtn.disabled = true;
      try {
        await store.importAll(sampleDataset(store));
      } catch (err) {
        console.error(err);
        toast('无法加载示例数据，请检查网络连接', { icon: 'wifiOff' });
        sampleBtn.disabled = false;
        return;
      }
      modal.close();
      toast('示例数据已加载，您可随时从顶部横幅一键清除', { icon: 'sparkle' });
    },
  }, ' 使用示例数据体验');

  const body = el('div', {},
    el('div.empty.onboard-hero', {},
      el('img.onboard-logo', { src: './icon-128.png', width: 72, height: 72, alt: '' }),
      el('h3', {}, '所有合同协议，井然有序'),
      el('p', {}, '集中归档合同文件、提前把控续约节点、清晰追踪双方履约义务，并将合同附件与对接联系人紧密关联。全部数据仅保存在您的本地存储中。')
    ),
    el('ul.onboard-points', {},
      point('calendar-clock', '智能追踪续约日与提前通知期，关键节点提前预警'),
      point('checklist', '通过 AI 从合同文本提炼履约义务，经您核对后入账'),
      point('users', '将每份合同与附件清晰关联到对应合作方与对接人')
    ),
    el('button.btn.btn-primary.btn-block', {
      type: 'button', style: { padding: '13px' },
      onclick: () => {
        markDone();
        modal.close();
        openContractForm();
      },
    }, '添加第一份合同'),
    sampleBtn,
    el('button.btn.btn-ghost.btn-block', {
      type: 'button', style: { marginTop: '10px' },
      onclick: () => { markDone(); modal.close(); },
    }, '暂时跳过')
  );

  const modal = openModal({ title: '欢迎使用', content: body, onClose: markDone });

  function point(ic, text) {
    return el('li', { html: icon(ic, 18, 1.8) }, el('span', {}, text));
  }
}
