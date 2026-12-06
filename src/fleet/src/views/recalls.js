/** Safety recalls card for a vehicle, checked on demand. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, canEdit } from '../app.js';
import { fetchRecalls } from '../core/recalls.js';
import { formatDate } from '../core/dates.js';
import { pill } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { sectionCard } from './common.js';

const cache = new Map(); // year|make|model -> recalls, for this session

export function recallsCard(vehicleId) {
  const body = h('div.recalls');
  const btn = h('button.btn.sm', { type: 'button', onClick: () => check(true) }, icon('refresh', 15), '查询');
  const card = sectionCard('安全召回', body, { actions: btn });
  const key = (v) => `${v.year}|${String(v.make).toLowerCase()}|${String(v.model).toLowerCase()}`;

  async function check(force = false) {
    const v = app.store.get('vehicles', vehicleId);
    if (!v) return;
    if (!v.year || !v.make || !v.model) {
      body.replaceChildren(h('p.mini-empty', '请先填写年份、品牌和型号，以查询该车型的安全召回记录。'));
      return;
    }
    let list = cache.get(key(v));
    if (!list) {
      if (!force) {
        body.replaceChildren(h('p.mini-empty', '点击“查询”从美国国家公路交通安全管理局 (NHTSA) 数据库检索该车型的安全召回。'));
        return;
      }
      btn.disabled = true;
      body.replaceChildren(h('p.mini-empty', '正在查询...'));
      try {
        list = await fetchRecalls(v);
        cache.set(key(v), list);
      } catch (err) {
        body.replaceChildren(h('p.mini-empty', err.message));
        return;
      } finally {
        btn.disabled = false;
      }
    }
    draw(v, list);
  }

  function draw(v, list) {
    const done = v.recallsDone || {};
    if (!list.length) return body.replaceChildren(h('p.mini-empty', `未查询到 ${v.year} ${v.make} ${v.model} 的召回记录。`));
    const open = list.filter((r) => !done[r.campaign]).length;
    body.replaceChildren(
      h('p.recall-note', open ? `有 ${open} 项召回尚未标记为已完成。召回按车型发布，请联系制造商核对车架号以确认本车是否受影响。` : '所有召回均已标记为已完成。'),
      h(
        'ul.recall-list',
        list.map((r) =>
          h(
            'li',
            h(
              'details.recall',
              h('summary', h('span.grow', h('strong', r.component || '召回'), h('span.cell-sub', `召回编号 ${r.campaign}${r.date ? ` · ${formatDate(r.date)}` : ''}`)), done[r.campaign] ? pill('已完成', 'green') : r.parkIt ? pill('禁止驾驶', 'red') : pill('待处理', 'orange')),
              h('div.recall-body', r.summary ? h('p', r.summary) : null, r.consequence ? h('p', h('strong', '风险：'), r.consequence) : null, r.remedy ? h('p', h('strong', '处理方案：'), r.remedy) : null,
                canEdit('vehicles')
                  ? h('button.btn.sm', { type: 'button', onClick: () => {
                      const next = { ...(app.store.get('vehicles', vehicleId).recallsDone || {}) };
                      if (next[r.campaign]) delete next[r.campaign];
                      else next[r.campaign] = app.today();
                      app.store.patch('vehicles', vehicleId, { recallsDone: next });
                      toast(next[r.campaign] ? '已标记为已完成' : '已标记为待处理');
                      draw(app.store.get('vehicles', vehicleId), list);
                    } }, done[r.campaign] ? '标记为待处理' : '标记为已完成')
                  : null),
            ),
          ),
        ),
      ),
    );
  }

  check(false);
  return card;
}
