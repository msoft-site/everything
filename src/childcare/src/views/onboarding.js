/** First run in a new account: name the school and choose an empty start or sample data. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app } from '../app.js';
import { ROOM_COLORS } from '../core/people.js';

export function maybeOnboard() {
  const store = app.store;
  const check = () => {
    if (!store.state.synced) return false;
    if (store.state.settings.onboarded || !store.state.remoteEmpty || store.all('students').length) return true;
    show();
    return true;
  };
  if (!check()) {
    const off = store.subscribe(() => check() && off());
  }
}

function show() {
  const store = app.store;
  const name = textInput({ placeholder: '例如：晴禾托育园', autocomplete: 'organization' });
  const rooms = textInput({ value: '乳儿班、托小班、托大班', placeholder: '乳儿班、托小班、托大班' });
  let done = false;
  openDialog({
    title: '欢迎使用！先完成园所基础设置',
    body: h(
      'div.stack',
      h('p', '只需两步即可开始为幼儿办理签到。之后可随时在“系统设置”中修改这些信息。'),
      field('园所名称', name),
      field('班级教室', rooms, { hint: '多个班级请用逗号或顿号分隔，之后可在“班级教室”页面设置人数上限和师幼比。' }),
    ),
    footer: ({ close }) => [
      h(
        'button.btn.ghost',
        {
          type: 'button',
          onClick: async () => {
            done = true;
            close();
            const { buildSampleData } = await import('../core/sample.js');
            const sample = buildSampleData(app.today());
            for (const [n, list] of Object.entries(sample.collections)) store.bulkPut(n, list);
            store.saveSettings({ ...sample.settings, onboarded: true });
            toast('已加载示例园所数据，您可以先体验后再替换为真实数据。');
            navigate('/');
          },
        },
        icon('sprout', 16),
        '加载示例数据',
      ),
      h('span.spacer'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            done = true;
            const list = rooms.value.split(/[,，、]/).map((r) => r.trim()).filter(Boolean);
            store.bulkPut('rooms', list.map((r, i) => ({ name: r, order: i, color: ROOM_COLORS[i % ROOM_COLORS.length], ratio: 0, capacity: 0 })));
            store.saveSettings({ school: { name: name.value.trim() }, onboarded: true });
            close();
            toast('园所已就绪，接下来添加第一位幼儿吧。');
            navigate('/children/new');
          },
        },
        '开始使用',
      ),
    ],
    onClose: () => !done && store.saveSettings({ onboarded: true }),
  });
}
