/**
 * Logging an activity: choose the kind, choose the children (one or a whole
 * room), fill in the few fields that kind needs, optionally attach photos.
 * The same dialog edits a single existing entry.
 */
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { field, textInput, textarea, select, segmented } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { app, myName } from '../app.js';
import { ACTIVITY_TYPES, TYPE, MEAL_AMOUNTS, BOTTLE_CONTENTS, MOODS, KUDOS, DOMAINS, MILESTONE_LEVELS, logActivity, updateActivity, deleteActivity, activityName } from '../core/activities.js';
import { attendanceName, indexDay, statusOf, nowHHMM } from '../core/attendance.js';
import { personName } from '../core/format.js';
import { sortByName, sortRooms } from '../core/people.js';
import { startOfWeek, weekday } from '../core/dates.js';
import { saveFile, isImage, deleteFile } from '../files.js';
import { childAvatar, typeTile } from './common.js';

/** Today's menu item for a meal, if the menu has one. */
function menuItemFor(day, meal) {
  const week = app.store.get('menus', startOfWeek(day, 1));
  const key = { 早餐: 'breakfast', 上午加餐: 'amSnack', 午餐: 'lunch', 下午加餐: 'pmSnack', 晚餐: 'dinner', Breakfast: 'breakfast', 'AM snack': 'amSnack', Lunch: 'lunch', 'PM snack': 'pmSnack', Dinner: 'dinner' }[meal];
  return (key && week?.days?.[weekday(day)]?.[key]) || '';
}

function defaultMeal(at) {
  const m = Number(at.slice(0, 2));
  if (m < 9) return '早餐';
  if (m < 11) return '上午加餐';
  if (m < 14) return '午餐';
  if (m < 17) return '下午加餐';
  return '晚餐';
}

/**
 * openLogActivity({ type, studentIds, roomId, day, edit })
 * Resolves the saved records (or null when cancelled).
 */
export function openLogActivity({ type = null, studentIds = [], roomId = null, day = app.today(), edit = null } = {}) {
  if (edit) return openForm({ type: edit.type, studentIds: [edit.studentId], day: edit.day, edit });
  if (type) return openForm({ type, studentIds, roomId, day });
  return new Promise((resolve) => {
    let chosen = null;
    openDialog({
      title: '记录照护动态',
      size: 'narrow',
      body: ({ close }) =>
        h(
          'div.type-grid',
          { role: 'list' },
          ACTIVITY_TYPES.map((t) =>
            h(
              'div',
              { role: 'listitem' },
              h(
                'button.type-choice',
                {
                  type: 'button',
                  onClick: () => {
                    chosen = t.id;
                    close();
                  },
                },
                typeTile(t.id, 'lg'),
                h('span', t.short || t.label),
              ),
            ),
          ),
        ),
      onClose: () => resolve(chosen ? openForm({ type: chosen, studentIds, roomId, day }) : null),
    });
  });
}

function openForm({ type, studentIds, roomId, day, edit = null }) {
  const store = app.store;
  const t = TYPE[type];
  const settings = app.settings();
  let selected = [...studentIds];
  const d = structuredClone(edit?.details || {});
  let files = []; // new File objects
  let keepMedia = [...(edit?.media || [])];
  const at = edit?.at || nowHHMM();

  return new Promise((resolve) => {
    let saved = null;
    let closed = false;
    const formId = uniqueId('log');
    const kids = h('div.kid-chips');
    const timeInput = textInput({ type: 'time', value: at, name: 'at', required: true });
    const dayInput = textInput({ type: 'date', value: day, name: 'day', max: app.today(), required: true });
    const note = textarea({ name: 'note', value: edit?.note || '', rows: type === 'note' || type === 'incident' ? 4 : 2, placeholder: type === 'photo' ? '添加照片说明' : type === 'note' ? '今天发生了什么趣事？' : '添加备注（选填）' });
    const staffOnly = h('input', { type: 'checkbox', name: 'staffOnly', checked: edit ? !!edit.staffOnly : type !== 'incident' && type !== 'meds' && !!settings.access?.staffOnlyByDefault });
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const previews = h('div.upload-previews');
    const submitBtn = h('button.btn.primary', { type: 'submit', form: formId });
    const status = h('span.sr-only', { role: 'status', 'aria-live': 'polite' });

    function drawKids() {
      kids.replaceChildren(
        ...[
          ...selected.map((id) => {
            const s = store.get('students', id);
            if (!s) return null;
            return h(
              'span.kid-chip',
              childAvatar(s, { size: 'xs' }),
              h('span', personName(s)),
              edit ? null : h('button.icon-btn.xs', { type: 'button', 'aria-label': `移除 ${personName(s)}`, onClick: () => ((selected = selected.filter((x) => x !== id)), drawKids()) }, icon('x', 13)),
            );
          }),
          edit ? null : h('button.btn.sm', { type: 'button', onClick: () => pickChildren({ selected, roomId, day: dayInput.value }).then((ids) => ids && ((selected = ids), drawKids())) }, icon(selected.length ? 'pencil' : 'plus', 15), selected.length ? '更换幼儿' : '选择幼儿'),
        ].filter(Boolean),
      );
      submitBtn.textContent = edit ? '保存修改' : selected.length > 1 ? `为 ${selected.length} 名幼儿保存记录` : '保存记录';
    }

    function drawPreviews() {
      previews.replaceChildren(
        ...keepMedia.map((m) => h('span.upload-thumb', h('span.upload-name', m.name || '照片'), h('button.icon-btn.xs', { type: 'button', 'aria-label': `移除 ${m.name || '照片'}`, onClick: () => ((keepMedia = keepMedia.filter((x) => x !== m)), drawPreviews()) }, icon('x', 13)))),
        ...files.map((f) => {
          const url = URL.createObjectURL(f);
          return h('span.upload-thumb', h('img', { src: url, alt: '', onLoad: () => URL.revokeObjectURL(url) }), h('button.icon-btn.xs', { type: 'button', 'aria-label': `移除 ${f.name}`, onClick: () => ((files = files.filter((x) => x !== f)), drawPreviews()) }, icon('x', 13)));
        }),
      );
    }
    fileInput.addEventListener('change', () => {
      const picked = [...fileInput.files].filter((f) => isImage(f.type) || /^image\//.test(f.type));
      files = [...files, ...picked].slice(0, 12);
      fileInput.value = '';
      drawPreviews();
      status.textContent = `已添加 ${files.length} 张照片`;
    });

    const fields = typeFields(type, d, { day, at });

    const form = h(
      'form.log-form',
      { id: formId, novalidate: true },
      h('div.field', h('span.field-label', '幼儿'), kids),
      fields,
      field(type === 'photo' ? '照片说明' : '备注', note),
      h(
        'div.attach-row',
        h('button.btn.sm', { type: 'button', onClick: () => fileInput.click() }, icon('camera', 16), type === 'photo' ? '添加照片' : '附加照片'),
        fileInput,
        previews,
      ),
      h('div.form-grid', field('日期', dayInput), field('时间', timeInput)),
      h('label.check', staffOnly, h('span', '仅教职工可见', h('span.hint.block', '勾选后家长将看不到此记录'))),
      status,
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!selected.length) {
        toast('请至少选择一名幼儿。', { type: 'error' });
        return;
      }
      if (!timeInput.value) {
        toast('请填写时间。', { type: 'error' });
        timeInput.focus();
        return;
      }
      if (dayInput.value > app.today()) {
        toast('日期不能晚于今天。', { type: 'error' });
        dayInput.focus();
        return;
      }
      if (type === 'photo' && !files.length && !keepMedia.length) {
        toast('请至少添加一张照片。', { type: 'error' });
        return;
      }
      const details = fields.collect ? fields.collect() : {};
      if (details === false) return;
      // The medication was given at the entry's time, as edited in the form.
      if (type === 'meds' && timeInput.value) details.time = timeInput.value;
      submitBtn.disabled = true;
      const day2 = dayInput.value || day;
      try {
        let media = keepMedia;
        if (files.length) {
          submitBtn.textContent = '正在上传照片';
          const uploaded = [];
          for (const f of files) uploaded.push(await saveFile(f, { area: 'media', owner: day2.slice(0, 7) }));
          // Cancelled while the photos were uploading: nothing is saved.
          if (closed) {
            for (const m of uploaded) deleteFile(m).catch(() => {});
            return;
          }
          media = [...keepMedia, ...uploaded];
        }
        if (edit) {
          // Photos shared with other children's entries stay until no entry uses them.
          const used = (m) => store.all(activityName(edit.day)).some((a) => a.id !== edit.id && a.media?.some((x) => x.path === m.path));
          for (const m of edit.media || []) if (!media.includes(m) && !app.demo && !used(m)) deleteFile(m).catch(() => {});
          if (day2 !== edit.day) {
            deleteActivity(store, edit);
            saved = logActivity(store, { type, day: day2, at: timeInput.value, studentIds: [edit.studentId], roomOf: () => edit.roomId, details, note: note.value, media, staffOnly: staffOnly.checked, by: edit.by, byId: edit.byId });
          } else saved = [updateActivity(store, edit, { at: timeInput.value, details, note: note.value.trim(), media: media.length ? media : undefined, staffOnly: staffOnly.checked || undefined })];
          toast('记录已更新');
        } else {
          const roomIdx = indexDay(store.all(attendanceName(day2))).students;
          const roomOf = (sid) => roomIdx.get(sid)?.roomId || store.get('students', sid)?.roomId;
          saved = logActivity(store, { type, day: day2, at: timeInput.value, studentIds: selected, roomOf, details, note: note.value, media, staffOnly: staffOnly.checked, by: myName(), byId: app.me.staffId || app.user?.uuid || '' });
          toast(selected.length > 1 ? `已为 ${selected.length} 名幼儿记录${t.label}` : `已为 ${personName(store.get('students', selected[0]))} 记录${t.label}`);
        }
        api.close();
      } catch (err) {
        console.error(err);
        toast(err.message || '无法保存此记录。', { type: 'error' });
        submitBtn.disabled = false;
        drawKids();
      }
    });

    drawKids();
    drawPreviews();
    const api = openDialog({
      title: h('span.row', { style: { gap: '10px' } }, typeTile(type, 'sm'), edit ? `编辑${t.label}` : t.label),
      body: form,
      footer: ({ close }) => [
        edit
          ? h(
              'button.btn.ghost.danger-text',
              {
                type: 'button',
                onClick: async () => {
                  const ok = await confirmDialog({ title: '删除此记录？', message: '将从幼儿的动态流和每日报告中移除。', confirmLabel: '删除', danger: true });
                  if (!ok) return;
                  deleteActivity(store, edit);
                  for (const m of edit.media || []) if (!app.demo && !store.all(activityName(edit.day)).some((a) => a.media?.some((x) => x.path === m.path))) deleteFile(m).catch(() => {});
                  toast('记录已删除');
                  close();
                },
              },
              icon('trash', 16),
              '删除',
            )
          : null,
        h('span.spacer'),
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        submitBtn,
      ],
      onClose: () => {
        closed = true;
        resolve(saved);
      },
      initialFocus: selected.length ? '.type-fields button, .type-fields input, .type-fields select, .log-form textarea' : '.kid-chips button',
    });
  });
}

/** The fields one activity type needs. Returns a node with .collect(). */
function typeFields(type, d, { day, at }) {
  const settings = app.settings();
  const wrap = h('div.type-fields');
  const seg = (label, items, value, onChange) => h('div.field', h('span.field-label', label), segmented({ label, items, value, onChange }));
  const check = (label, key) => {
    const c = h('input', { type: 'checkbox', checked: !!d[key], onChange: () => (d[key] = c.checked || undefined) });
    return h('label.check.inline', c, h('span', label));
  };
  const text = (label, key, opts = {}) => {
    const i = textInput({ value: d[key] || '', ...opts });
    i.addEventListener('input', () => (d[key] = i.value.trim()));
    return field(label, i);
  };
  const choiceChips = (label, items, key) => {
    // Updated in place, so the chip that was pressed keeps focus.
    const buttons = items.map((it) => {
      const v = typeof it === 'string' ? it : it.id;
      const l = typeof it === 'string' ? it : it.label;
      const b = h('button.chip', { type: 'button', role: 'radio', onClick: () => ((d[key] = d[key] === v ? undefined : v), draw()) }, l);
      b.value = v;
      return b;
    });
    const group = h('div.choice-chips', { role: 'radiogroup', 'aria-label': label }, buttons);
    const draw = () => {
      for (const b of buttons) b.setAttribute('aria-checked', String(d[key] === b.value));
    };
    draw();
    return h('div.field', h('span.field-label', label), group);
  };

  switch (type) {
    case 'meal': {
      d.kind ||= 'food';
      const inner = h('div');
      const drawMeal = () => {
        if (d.kind === 'bottle') {
          const amount = textInput({ type: 'number', min: '0', step: '5', value: d.amount || '', inputmode: 'decimal' });
          amount.addEventListener('input', () => (d.amount = amount.value));
          const unit = select({ options: [{ value: 'ml', label: 'ml' }, { value: 'oz', label: 'oz' }], value: d.unit || 'ml' });
          unit.addEventListener('change', () => (d.unit = unit.value));
          d.unit ||= 'ml';
          inner.replaceChildren(h('div.form-grid', field('饮用量', h('div.row', amount, unit)), field('内容', (() => {
            const s = select({ options: [{ value: '', label: '请选择' }, ...BOTTLE_CONTENTS], value: d.contents || '' });
            s.addEventListener('change', () => (d.contents = s.value));
            return s;
          })())));
        } else {
          d.meal ||= defaultMeal(at);
          const items = textInput({ value: d.items ?? menuItemFor(day, d.meal), placeholder: '餐点内容' });
          if (d.items === undefined && items.value) d.items = items.value;
          items.addEventListener('input', () => (d.items = items.value.trim()));
          const meal = select({ options: settings.mealTypes, value: d.meal });
          meal.addEventListener('change', () => {
            d.meal = meal.value;
            const m = menuItemFor(day, d.meal);
            if (m) items.value = d.items = m;
          });
          inner.replaceChildren(
            h('div.form-grid', field('餐次', meal), field('食物内容', items)),
            seg('进食情况', MEAL_AMOUNTS.map((a) => ({ value: a.id, label: a.label })), d.amount || '', (v) => (d.amount = v)),
          );
        }
      };
      // Food and bottle amounts mean different things ("most" vs 4 oz), so
      // switching kind starts the amount over.
      const setKind = (v) => {
        if (v !== d.kind) for (const k of ['amount', 'unit', 'contents']) delete d[k];
        d.kind = v;
        drawMeal();
      };
      wrap.append(seg('餐饮类型', [{ value: 'food', label: '餐点' }, { value: 'bottle', label: '奶瓶' }], d.kind, setKind), inner);
      drawMeal();
      break;
    }
    case 'nap': {
      d.start ||= at;
      const start = textInput({ type: 'time', value: d.start });
      const end = textInput({ type: 'time', value: d.end || '' });
      start.addEventListener('input', () => (d.start = start.value));
      end.addEventListener('input', () => (d.end = end.value));
      wrap.append(h('div.form-grid', field('入睡时间', start), field('醒来时间', end, { hint: '如仍在午睡中请留空' })));
      wrap.collect = () => {
        if (d.end && d.start && d.end < d.start) {
          toast('醒来时间不能早于入睡时间。', { type: 'error' });
          return false;
        }
        return d;
      };
      break;
    }
    case 'toilet': {
      d.kind ||= 'diaper';
      wrap.append(
        seg('类型', [{ value: 'diaper', label: '换尿布' }, { value: 'potty', label: '如厕' }, { value: 'accident', label: '尿湿/弄脏裤子' }], d.kind, (v) => (d.kind = v)),
        h('div.check-row', check('小便', 'wet'), check('大便', 'bm'), check('干爽', 'dry'), check('已涂护臀膏', 'cream')),
      );
      break;
    }
    case 'mood':
      wrap.append(choiceChips('情绪状态', MOODS, 'mood'));
      break;
    case 'kudos':
      wrap.append(choiceChips('表扬项目', KUDOS, 'category'));
      break;
    case 'observation': {
      const domain = select({ options: [{ value: '', label: '请选择发展领域' }, ...DOMAINS], value: d.domain || '' });
      domain.addEventListener('change', () => (d.domain = domain.value));
      wrap.append(h('div.form-grid', field('发展领域', domain), text('观察技能/里程碑', 'skill', { placeholder: '例如：能够点数 10 以内物品' })), seg('发展阶段', MILESTONE_LEVELS.map((l) => ({ value: l.id, label: l.label })), d.level || '', (v) => (d.level = v)));
      break;
    }
    case 'meds':
      d.time ||= at;
      wrap.append(h('div.form-grid', text('药物名称', 'medication', { placeholder: '请输入药名', required: true }), text('剂量', 'dose', { placeholder: '例如：5 ml' })));
      wrap.collect = () => {
        if (!d.medication) {
          toast('请填写药物名称。', { type: 'error' });
          return false;
        }
        return d;
      };
      break;
    case 'health': {
      d.result ||= 'ok';
      const temp = textInput({ type: 'number', step: '0.1', value: d.temperature || '', inputmode: 'decimal', placeholder: '36.5' });
      temp.addEventListener('input', () => (d.temperature = temp.value));
      const unit = select({ options: [{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }], value: d.tempUnit || 'C' });
      unit.addEventListener('change', () => (d.tempUnit = unit.value));
      d.tempUnit ||= 'C';
      wrap.append(
        seg('晨检结果', [{ value: 'ok', label: '正常' }, { value: 'concern', label: '需关注' }], d.result, (v) => (d.result = v)),
        h('div.form-grid', field('体温', h('div.row', temp, unit)), text('症状描述', 'symptoms', { placeholder: '无' })),
      );
      break;
    }
    case 'incident': {
      const kind = select({ options: [{ value: '', label: '请选择' }, ...settings.incidentTypes], value: d.kind || '' });
      kind.addEventListener('change', () => (d.kind = kind.value));
      const action = textarea({ value: d.action || '', rows: 2, placeholder: '急救处理、安抚方式及后续观察' });
      action.addEventListener('input', () => (d.action = action.value.trim()));
      wrap.append(
        h('div.form-grid', field('事件类型', kind), text('发生地点', 'location', { placeholder: '例如：户外操场' })),
        field('处理措施', action),
        text('家长通知情况', 'notified', { placeholder: '例如：已电话告知 / 接园时当面说明' }),
      );
      wrap.collect = () => {
        if (!d.kind) {
          toast('请选择事件类型。', { type: 'error' });
          return false;
        }
        return d;
      };
      break;
    }
    default:
      break;
  }
  if (!wrap.collect) wrap.collect = () => d;
  return wrap;
}

/**
 * Choose children, grouped by room. Defaults to children checked in today;
 * "Everyone" shows the whole roster. Resolves the ids, or null.
 */
export function pickChildren({ selected = [], roomId = null, day = app.today(), title = '选择幼儿', onlyIn = true } = {}) {
  const store = app.store;
  const picked = new Set(selected);
  let scope = onlyIn ? 'in' : 'all';
  let room = roomId || 'all';
  return new Promise((resolve) => {
    let result = null;
    const list = h('div.pick-list');
    const count = h('span.subtle');
    const draw = () => {
      const idx = indexDay(store.all(attendanceName(day))).students;
      const students = sortByName(store.all('students').filter((s) => s.status === 'active'));
      const rooms = sortRooms(store.all('rooms'));
      const roomOf = (s) => idx.get(s.id)?.roomId || s.roomId;
      const shown = (s) => scope === 'all' || statusOf(idx.get(s.id)) === 'in';
      const groups = (room === 'all' ? rooms : rooms.filter((r) => r.id === room)).map((r) => ({
        room: r,
        kids: students.filter((s) => roomOf(s) === r.id && shown(s)),
      }));
      // Children with no room, or a room that was deleted, can be chosen too.
      if (room === 'all') {
        const known = new Set(rooms.map((r) => r.id));
        groups.push({ room: { id: '', name: '未分班' }, kids: students.filter((s) => !known.has(roomOf(s)) && shown(s)) });
      }
      list.replaceChildren(
        ...groups
          .filter((g) => g.kids.length)
          .map((g) =>
            h(
              'fieldset.pick-group',
              h(
                'legend',
                h('span.room-dot', { style: { '--room': g.room.color } }, g.room.name),
                h(
                  'button.link-btn',
                  {
                    type: 'button',
                    onClick: () => {
                      const all = g.kids.every((k) => picked.has(k.id));
                      for (const k of g.kids) all ? picked.delete(k.id) : picked.add(k.id);
                      draw();
                    },
                  },
                  g.kids.every((k) => picked.has(k.id)) ? '取消全选本班' : '全选本班',
                ),
              ),
              h(
                'div.pick-grid',
                g.kids.map((s) => {
                  const cb = h('input.sr-only', { type: 'checkbox', checked: picked.has(s.id), onChange: () => (cb.checked ? picked.add(s.id) : picked.delete(s.id), card.classList.toggle('on', cb.checked), updateCount()) });
                  const card = h(`label.pick-card${picked.has(s.id) ? '.on' : ''}`, cb, childAvatar(s), h('span.pick-name', personName(s)), h('span.pick-check', icon('check', 14)));
                  return card;
                }),
              ),
            ),
          ),
      );
      if (!list.children.length) list.append(h('p.subtle.pick-empty', scope === 'in' ? '当前暂无在园幼儿，可切换为“全部在册”以选择所有幼儿。' : '该班级暂无在册幼儿。'));
      updateCount();
    };
    const updateCount = () => (count.textContent = `已选 ${picked.size} 人`);
    const roomSel = select({ options: [{ value: 'all', label: '全部班级' }, ...sortRooms(store.all('rooms')).map((r) => ({ value: r.id, label: r.name }))], value: room, 'aria-label': '班级' });
    roomSel.addEventListener('change', () => ((room = roomSel.value), draw()));
    openDialog({
      title,
      size: 'wide',
      body: () =>
        h(
          'div.picker',
          h('div.toolbar', roomSel, segmented({ label: '显示范围', items: [{ value: 'in', label: '仅看在园' }, { value: 'all', label: '全部在册' }], value: scope, onChange: (v) => ((scope = v), draw()) }), h('span.spacer'), count),
          list,
        ),
      footer: ({ close }) => [
        h('button.btn.ghost', { type: 'button', onClick: () => (picked.clear(), draw()) }, '清空'),
        h('span.spacer'),
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h('button.btn.primary', { type: 'button', onClick: () => ((result = [...picked]), close()) }, '确定'),
      ],
      onClose: () => resolve(result),
    });
    draw();
    if (!store.isOpen(attendanceName(day))) store.open([attendanceName(day)]).then(draw);
  });
}
