/**
 * First run for a new fleet: name, units, and currency, with the option to
 * start from the sample fleet. Shown once, only when the account is empty.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { app } from '../app.js';
import { CURRENCIES } from '../core/settings.js';
import { toast } from '../ui/toast.js';
import { loadSampleData } from './sample-data.js';

export async function maybeOnboard() {
  const store = app.store;
  // Wait for the first complete load so an empty store means "new".
  for (let i = 0; i < 60 && !store.state.synced; i++) await new Promise((r) => setTimeout(r, 250));
  if (!store.state.synced || store.state.settings.onboarded) return;
  if (store.all('vehicles').length) {
    store.saveSettings({ onboarded: true });
    return;
  }
  const s = store.state.settings;
  const name = h('input.input', { type: 'text', value: s.company.name || '', placeholder: '例如：滨江物流', autocomplete: 'organization', id: 'ob-name' });
  const distance = h('select.select', { id: 'ob-dist' }, h('option', { value: 'mi' }, '英里 (mi)'), h('option', { value: 'km' }, '公里 (km)'));
  const volume = h('select.select', { id: 'ob-vol' }, h('option', { value: 'gal' }, '加仑 (美制)'), h('option', { value: 'L' }, '升 (L)'));
  const currency = h('select.select', { id: 'ob-cur' }, CURRENCIES.map((c) => h('option', { value: c }, c)));
  const region = (() => {
    try {
      return new Intl.Locale(navigator.language).maximize().region;
    } catch {
      return 'US';
    }
  })();
  // The UK drives in miles but buys fuel in liters.
  const miles = ['US', 'LR', 'MM', 'GB'].includes(region);
  const gallons = ['US', 'LR', 'MM'].includes(region);
  // Settings always hold units (US by default), so suggest the locale's
  // unless the fleet already chose something else.
  distance.value = s.units?.distance && s.units.distance !== 'mi' ? s.units.distance : miles ? 'mi' : 'km';
  volume.value = s.units?.volume && s.units.volume !== 'gal' ? s.units.volume : gallons ? 'gal' : 'L';
  currency.value = s.currency || 'USD';

  const finish = (sample) => {
    store.saveSettings({ company: { name: name.value.trim() }, units: { distance: distance.value, volume: volume.value }, currency: currency.value, onboarded: true });
    if (sample) {
      loadSampleData();
      toast('已加载示例车队。您可随时在“设置”中清除示例数据。');
    }
  };

  openDialog({
    title: '初始化您的车队',
    body: h(
      'div.stack',
      h('p.muted', '先配置几项基础信息，以便按您的计量单位显示数据。您也可以随时在“设置”中修改。'),
      h('div.field', h('label', { for: 'ob-name' }, '车队或公司名称'), name),
      h('div.form-grid.three', h('div.field', h('label', { for: 'ob-dist' }, '里程单位'), distance), h('div.field', h('label', { for: 'ob-vol' }, '油量单位'), volume), h('div.field', h('label', { for: 'ob-cur' }, '货币单位'), currency)),
    ),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => (finish(true), close()) }, icon('sparkles', 16), '加载示例数据体验'),
      h('div.spacer'),
      h('button.btn.primary', { type: 'button', onClick: () => (finish(false), close()) }, '继续'),
    ],
    onClose: () => {
      if (!store.state.settings.onboarded) store.saveSettings({ onboarded: true });
    },
  });
}
