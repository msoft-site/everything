/**
 * The inline editor a question opens into on the canvas: Edit (text, type,
 * answers), Options (required, layout, validation, display condition) and
 * Logic (skip logic per answer).
 *
 * Typing goes straight to the session with origin 'input', and the canvas
 * leaves the editor alone for those edits, so the caret never jumps. Any
 * other change (add a choice, switch type, undo) rebuilds the editor, and
 * rebuild() puts focus back on the same control by its data-fk key.
 */
import { h, replace, domId } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { showMenu, openDialog } from '../../lib/ui.js';
import {
  QUESTION_TYPES,
  TYPE_BY_ID,
  CHOICE_TYPES,
  LOGIC_TYPES,
  CONDITION_TYPES,
  ANSWER_PRESETS,
  makeChoice,
  allQuestions,
} from '../../model/survey.js';
import { updateQuestion, convertQuestion } from '../../model/edit.js';
import { splitPastedLines } from '../../model/list-lines.js';
import { CONTACT_FIELDS, OTHER_ID, NONE_ID, isAnswerable, ratingMax, questionNumbers, defaultRequiredMessage } from '../../shared/runtime.js';

/** Per-question editor UI state that outlives rebuilds. */
const uiState = new Map();
function stateFor(qid) {
  if (!uiState.has(qid)) uiState.set(qid, { tab: 'edit', showDesc: false, pendingFocus: null });
  return uiState.get(qid);
}

export function setEditorTab(qid, tab) {
  stateFor(qid).tab = tab;
}

/** Grow a textarea to fit its text. */
function autosize(ta) {
  const fit = () => {
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
  };
  ta.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return ta;
}

function switchRow(label, checked, onChange, { fk, hint } = {}) {
  const id = domId('sw');
  const input = h('input', { type: 'checkbox', role: 'switch', id, checked, 'data-fk': fk, onchange: (e) => onChange(e.target.checked) });
  return h('div', { class: 'opt-row' }, h('label', { class: 'switch', for: id }, h('span', null, label, hint ? h('span', { class: 'field-hint block' }, hint) : null), input));
}

function field(label, control, hint) {
  const id = control.id || domId('f');
  control.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), control, hint ? h('div', { class: 'field-hint' }, hint) : null);
}

export function createEditor({ session, qid, onDone, onDelete, onDuplicate, onMove }) {
  const st = stateFor(qid);
  const node = h('div', { class: 'q-editor', 'data-qid': qid });
  let q = null;

  const getQ = () => {
    for (const p of session.survey.pages) for (const x of p.questions) if (x.id === qid) return x;
    return null;
  };

  /** Edit this question. Typing passes `input: key` so it coalesces into
   *  one undo step and does not rebuild the editor. */
  function apply(fn, { input = null } = {}) {
    session.apply((s) => updateQuestion(s, qid, fn), input ? { coalesce: `${qid}:${input}`, origin: 'input' } : { origin: 'editor' });
  }
  const patch = (obj, opts) => apply((x) => ({ ...x, ...obj }), opts);

  /* ---- Lists (choices, rows, columns, fields) ---- */

  function listEditor({ key, items, label, addLabel, placeholder, withWeight = false, presets = false, bulk = true }) {
    const list = h('ol', { class: 'list-edit', 'aria-label': label });
    const setItems = (next, focusId) => {
      if (focusId) st.pendingFocus = `${key}:${focusId}`;
      apply((x) => ({ ...x, [key]: next }));
    };
    const current = () => getQ()[key] || [];
    let dragId = null;
    items.forEach((item, i) => {
      const input = h('input', {
        class: 'input input-sm',
        value: item.label,
        placeholder: placeholder(i),
        'aria-label': `${label} ${i + 1}`,
        maxlength: '1000',
        'data-fk': `${key}:${item.id}`,
        oninput: (e) => {
          const v = e.target.value;
          apply((x) => ({ ...x, [key]: x[key].map((c) => (c.id === item.id ? { ...c, label: v } : c)) }), { input: `${key}:${item.id}` });
        },
        onkeydown: (e) => {
          const list2 = current();
          const idx = list2.findIndex((c) => c.id === item.id);
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            // Move into the next blank slot before making new ones: new
            // questions start with empty slots to fill.
            const nextItem = list2[idx + 1];
            if (nextItem && !nextItem.label.trim()) {
              node.querySelector(`[data-fk="${key}:${nextItem.id}"]`)?.focus();
              return;
            }
            const added = withWeight ? { ...makeChoice(''), weight: list2.length + 1 } : makeChoice('');
            const next = list2.slice();
            next.splice(idx + 1, 0, added);
            setItems(next, added.id);
          } else if (e.key === 'Backspace' && !e.target.value && list2.length > 1) {
            e.preventDefault();
            const prev = list2[idx - 1] || list2[idx + 1];
            setItems(list2.filter((c) => c.id !== item.id), prev && prev.id);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const sib = list2[idx + (e.key === 'ArrowDown' ? 1 : -1)];
            if (sib) {
              e.preventDefault();
              node.querySelector(`[data-fk="${key}:${sib.id}"]`)?.focus();
            }
          }
        },
        onpaste: (e) => {
          // Pasting several lines makes one item per line.
          const text = (e.clipboardData || window.clipboardData).getData('text');
          const lines = splitPastedLines(text);
          if (lines.length < 2) return;
          e.preventDefault();
          const list2 = current();
          const idx = list2.findIndex((c) => c.id === item.id);
          const made = lines.map((l, k) => (withWeight ? { ...makeChoice(l), weight: idx + k + 1 } : makeChoice(l)));
          const next = list2.slice();
          // Lines go into this slot when it is blank and into the blank
          // slots after it (new questions start with some), then add more.
          // A blank slot that skip logic or a condition points at is kept:
          // filling it would drop that rule unseen.
          const survey = session.survey;
          const q0 = getQ();
          const referenced = (id) => !!(q0.logic && q0.logic[id]) || allQuestions(survey).some((x) => x.display && x.display.qid === qid && x.display.value === id);
          const at = e.target.value.trim() ? idx + 1 : idx;
          let fill = 0;
          while (fill < made.length && at + fill < list2.length && (at + fill === idx || (!list2[at + fill].label.trim() && !referenced(list2[at + fill].id)))) fill++;
          next.splice(at, fill, ...made);
          setItems(next, made[made.length - 1].id);
        },
      });
      const weight = withWeight
        ? h('input', {
            class: 'input input-sm weight',
            type: 'number',
            step: 'any',
            value: item.weight != null ? item.weight : i + 1,
            'aria-label': `${item.label || `第 ${i + 1} 列`} 的分值`,
            title: '用于计算平均分的分值',
            'data-fk': `${key}:w:${item.id}`,
            oninput: (e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) apply((x) => ({ ...x, [key]: x[key].map((c) => (c.id === item.id ? { ...c, weight: v } : c)) }), { input: `${key}:w:${item.id}` });
            },
          })
        : null;
      const handle = h('span', { class: 'drag-handle', title: '拖拽排序', 'aria-hidden': 'true' }, icon('grip', { size: 14 }));
      const row = h(
        'li',
        { class: 'list-row', 'data-id': item.id },
        handle,
        input,
        weight,
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-icon btn-sm',
          'aria-label': `移除 ${item.label || `${label} ${i + 1}`}`,
          disabled: items.length <= 1,
          onclick: () => {
            const list2 = current();
            const idx = list2.findIndex((c) => c.id === item.id);
            const sib = list2[idx + 1] || list2[idx - 1];
            setItems(list2.filter((c) => c.id !== item.id), sib && sib.id);
          },
        }, icon('x', { size: 14 })),
      );
      // Reorder by dragging the handle (keyboard users: Alt+Up/Down below).
      handle.addEventListener('pointerdown', () => (row.draggable = true));
      row.addEventListener('dragstart', (e) => {
        dragId = item.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', item.label);
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => {
        row.draggable = false;
        row.classList.remove('dragging');
        dragId = null;
        // A drag cancelled (Escape) or dropped elsewhere fires no drop or
        // leave here: clear the drop line wherever it was left.
        for (const r of list.querySelectorAll('.drop-before, .drop-after')) r.classList.remove('drop-before', 'drop-after');
      });
      row.addEventListener('dragover', (e) => {
        if (!dragId || dragId === item.id) return;
        e.preventDefault();
        const r = row.getBoundingClientRect();
        row.classList.toggle('drop-before', e.clientY < r.top + r.height / 2);
        row.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2);
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
      row.addEventListener('drop', (e) => {
        if (!dragId) return;
        e.preventDefault();
        const after = row.classList.contains('drop-after');
        row.classList.remove('drop-before', 'drop-after');
        const list2 = current().slice();
        const from = list2.findIndex((c) => c.id === dragId);
        const [moved] = list2.splice(from, 1);
        let to = list2.findIndex((c) => c.id === item.id);
        if (after) to++;
        list2.splice(to, 0, moved);
        setItems(list2, moved.id);
      });
      input.addEventListener('keydown', (e) => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        e.stopPropagation();
        const list2 = current().slice();
        const idx = list2.findIndex((c) => c.id === item.id);
        const to = idx + (e.key === 'ArrowUp' ? -1 : 1);
        if (to < 0 || to >= list2.length) return;
        [list2[idx], list2[to]] = [list2[to], list2[idx]];
        setItems(list2, item.id);
      });
      list.append(row);
    });

    const tools = h('div', { class: 'list-tools-row' },
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => {
          const added = withWeight ? { ...makeChoice(''), weight: current().length + 1 } : makeChoice('');
          setItems([...current(), added], added.id);
        },
      }, icon('plus', { size: 14 }), addLabel),
    );
    if (presets) {
      const btn = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-haspopup': 'menu' }, icon('sparkles', { size: 14 }), '常用量表');
      btn.addEventListener('click', () =>
        showMenu(btn, ANSWER_PRESETS.map((p) => ({
          label: p.name,
          hint: `${p.items.length}`,
          run: () => {
            const made = p.items.map((l, k) => (withWeight ? { ...makeChoice(l), weight: k + 1 } : makeChoice(l)));
            setItems(made);
          },
        })), { label: '常用量表' }),
      );
      tools.append(btn);
    }
    if (bulk) {
      tools.append(h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: async () => {
          const text = await bulkDialog(label, current().map((c) => c.label).join('\n'));
          if (text == null) return;
          const old = current();
          const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 500);
          // Keep ids for lines that did not change, so logic and existing
          // results stay attached to them.
          const byLabel = new Map(old.map((c) => [c.label, c]));
          const next = lines.map((l, k) => {
            const keep = byLabel.get(l);
            if (keep) {
              byLabel.delete(l);
              return withWeight ? { ...keep, weight: keep.weight ?? k + 1 } : keep;
            }
            return withWeight ? { ...makeChoice(l), weight: k + 1 } : makeChoice(l);
          });
          setItems(next.length ? next : [makeChoice('')]);
        },
      }, icon('edit', { size: 14 }), '文本批量编辑'));
    }
    return h('div', { class: 'list-block' }, h('div', { class: 'field-label' }, label), list, tools);
  }

  function bulkDialog(label, value) {
    return openDialog({
      title: `以文本批量编辑${label}`,
      build: (close) => {
        const ta = h('textarea', { class: 'textarea', rows: 10, value, autofocus: true, 'aria-label': `${label}，每行一项` });
        ta.value = value;
        return {
          body: h('div', { class: 'field' }, h('p', { class: 'field-hint' }, '每行一项。未改动的行将保留其已有统计结果和逻辑关联。'), ta),
          foot: [
            h('button', { type: 'button', class: 'btn', onclick: () => close() }, '取消'),
            h('button', { type: 'button', class: 'btn btn-primary', onclick: () => close(ta.value) }, '应用'),
          ],
        };
      },
    });
  }

  /* ---- Type-specific bodies ---- */

  function otherControls() {
    const out = [];
    if (q.other) {
      out.push(switchRow('添加“其他”选项（附带输入框）', q.other.enabled, (v) => patch({ other: { ...getQ().other, enabled: v } }), { fk: 'other' }));
      if (q.other.enabled) {
        out.push(h('div', { class: 'indent' }, h('input', {
          class: 'input input-sm',
          value: q.other.label,
          'aria-label': '“其他”选项的文案',
          'data-fk': 'other-label',
          oninput: (e) => patch({ other: { ...getQ().other, label: e.target.value } }, { input: 'other-label' }),
        })));
      }
    }
    if (q.none) {
      out.push(switchRow('添加“以上都不是”选项', q.none.enabled, (v) => patch({ none: { ...getQ().none, enabled: v } }), { fk: 'none' }));
      if (q.none.enabled) {
        out.push(h('div', { class: 'indent' }, h('input', {
          class: 'input input-sm',
          value: q.none.label,
          'aria-label': '“以上都不是”选项的文案',
          'data-fk': 'none-label',
          oninput: (e) => patch({ none: { ...getQ().none, label: e.target.value } }, { input: 'none-label' }),
        })));
      }
    }
    return out;
  }

  function numInput(value, label, fk, onValue, extra = {}) {
    return h('input', {
      class: 'input input-sm',
      type: 'number',
      value,
      'aria-label': label,
      'data-fk': fk,
      oninput: (e) => onValue(e.target.value),
      ...extra,
    });
  }

  function textInput(value, label, fk, onValue, extra = {}) {
    return h('input', { class: 'input input-sm', value, 'aria-label': label, 'data-fk': fk, maxlength: '200', oninput: (e) => onValue(e.target.value), ...extra });
  }

  function labelsRow() {
    return h('div', { class: 'grid2' },
      field('低分端标签', textInput(q.minLabel || '', '低分端标签', 'minLabel', (v) => patch({ minLabel: v }, { input: 'minLabel' }), { placeholder: '选填' })),
      field('高分端标签', textInput(q.maxLabel || '', '高分端标签', 'maxLabel', (v) => patch({ maxLabel: v }, { input: 'maxLabel' }), { placeholder: '选填' })),
    );
  }

  function typeBody() {
    switch (q.type) {
      case 'single':
      case 'multi':
      case 'dropdown':
        return [listEditor({ key: 'choices', items: q.choices, label: '选项列表', addLabel: '添加选项', placeholder: (i) => `选项 ${i + 1}`, presets: true }), ...otherControls()];
      case 'ranking':
        return listEditor({ key: 'choices', items: q.choices, label: '待排序项', addLabel: '添加项目', placeholder: (i) => `项目 ${i + 1}` });
      case 'matrix':
        return [
          listEditor({ key: 'rows', items: q.rows, label: '行标题', addLabel: '添加行', placeholder: (i) => `行 ${i + 1}` }),
          listEditor({ key: 'columns', items: q.columns, label: '列标题', addLabel: '添加列', placeholder: (i) => `列 ${i + 1}`, withWeight: true, presets: true }),
          switchRow('允许每行多选', q.multi, (v) => patch({ multi: v }), { fk: 'multi' }),
        ];
      case 'rating': {
        const sel = h('select', { class: 'select select-sm', 'data-fk': 'scale', onchange: (e) => patch({ scale: Number(e.target.value) }) },
          Array.from({ length: 9 }, (_, i) => i + 2).map((n) => h('option', { value: n, selected: n === ratingMax(q) }, `${n} 分制`)));
        const shapes = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '图标样式' },
          [['star', '星形', 'rating'], ['heart', '爱心', 'heart'], ['thumb', '点赞', 'thumb'], ['circle', '圆点', 'circle']].map(([v, l, ic]) =>
            h('button', { type: 'button', role: 'radio', 'aria-checked': String((q.shape || 'star') === v), 'data-fk': `shape:${v}`, onclick: () => patch({ shape: v }) }, icon(ic, { size: 14 }), l)));
        return [h('div', { class: 'grid2' }, field('量表分值', sel), h('div', { class: 'field' }, h('span', { class: 'field-label' }, '图标样式'), shapes)), labelsRow()];
      }
      case 'nps':
        return [h('p', { class: 'field-hint' }, '填答者从 0 到 10 中选择分值。统计结果将展示推荐者（9–10 分）占比减去贬损者（0–6 分）占比的净推荐值。'), labelsRow()];
      case 'slider':
        return [
          h('div', { class: 'grid3' },
            field('最小值', numInput(q.min, '最小值', 'min', (v) => v !== '' && patch({ min: Number(v) }, { input: 'min' }))),
            field('最大值', numInput(q.max, '最大值', 'max', (v) => v !== '' && patch({ max: Number(v) }, { input: 'max' }))),
            field('步长', numInput(q.step, '步长', 'step', (v) => Number(v) > 0 && patch({ step: Number(v) }, { input: 'step' }), { min: '0', step: 'any' })),
          ),
          labelsRow(),
        ];
      case 'text':
      case 'textarea':
        return [field('占位提示', textInput(q.placeholder || '', '占位提示', 'placeholder', (v) => patch({ placeholder: v }, { input: 'placeholder' }), { placeholder: '显示在空白输入框中的提示语（选填）' }))];
      case 'multitext':
        return listEditor({ key: 'fields', items: q.fields, label: '输入框', addLabel: '添加输入框', placeholder: (i) => `输入框 ${i + 1} 标签` });
      case 'contact':
        return h('table', { class: 'contact-table' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, '字段'), h('th', { scope: 'col' }, '显示'), h('th', { scope: 'col' }, '必填'))),
          h('tbody', null, CONTACT_FIELDS.map(([id, def]) => {
            const f = q.fields[id] || { enabled: false, required: false, label: def };
            const set = (p, opts) => apply((x) => ({ ...x, fields: { ...x.fields, [id]: { ...x.fields[id], ...p } } }), opts);
            return h('tr', null,
              h('td', null, h('input', { class: 'input input-sm', value: f.label, 'aria-label': `${def} 标签`, 'data-fk': `cf:${id}`, oninput: (e) => set({ label: e.target.value }, { input: `cf:${id}` }) })),
              h('td', null, h('input', { type: 'checkbox', checked: f.enabled, 'aria-label': `显示 ${def}`, 'data-fk': `cfe:${id}`, onchange: (e) => set({ enabled: e.target.checked, required: e.target.checked ? f.required : false }) })),
              h('td', null, h('input', { type: 'checkbox', checked: f.required, disabled: !f.enabled, 'aria-label': `${def} 必填`, 'data-fk': `cfr:${id}`, onchange: (e) => set({ required: e.target.checked }) })));
          })));
      case 'datetime':
        // One of the two is always asked: turning off the only one turns
        // the other on.
        return h('div', { class: 'opt-stack' },
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: q.date !== false, 'data-fk': 'date', onchange: (e) => patch({ date: e.target.checked, time: e.target.checked ? !!q.time : true }) }), '收集日期'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!q.time, 'data-fk': 'time', onchange: (e) => patch({ time: e.target.checked, date: e.target.checked ? q.date !== false : true }) }), '收集时间'));
      default:
        return null;
    }
  }

  /* ---- Tabs ---- */

  function editTab() {
    const title = autosize(h('textarea', {
      class: 'textarea q-title-input',
      rows: 1,
      placeholder: q.type === 'statement' ? '标题（选填）' : '输入题目内容',
      'aria-label': q.type === 'statement' ? '标题' : '题目内容',
      maxlength: '5000',
      'data-fk': 'title',
      oninput: (e) => patch({ title: e.target.value }, { input: 'title' }),
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && q.type !== 'statement') {
          // Enter moves on to the first answer, the way people expect.
          e.preventDefault();
          node.querySelector('.list-edit input, .q-body input, .q-body select')?.focus();
        }
      },
    }));
    title.value = q.title;
    const typeBtn = h('button', { type: 'button', class: 'btn type-btn', 'aria-haspopup': 'menu', 'data-fk': 'type', 'aria-label': `题型：${TYPE_BY_ID[q.type].label}。点击更改` },
      icon(TYPE_BY_ID[q.type].icon), h('span', null, TYPE_BY_ID[q.type].label), icon('chevDown', { size: 14 }));
    typeBtn.addEventListener('click', () =>
      showMenu(typeBtn, QUESTION_TYPES.map((t) => ({
        label: t.label,
        icon: t.icon,
        checked: t.type === q.type,
        run: () => {
          st.pendingFocus = 'type';
          apply((x) => convertQuestion(x, t.type));
        },
      })), { label: '切换题型' }),
    );
    const showDesc = st.showDesc || !!q.description;
    const desc = showDesc
      ? autosize(h('textarea', {
          class: 'textarea q-desc-input',
          rows: 1,
          placeholder: q.type === 'statement' ? '向填答者展示的说明正文' : '添加填答说明或背景提示（选填）',
          'aria-label': '题目说明',
          maxlength: '5000',
          'data-fk': 'desc',
          oninput: (e) => patch({ description: e.target.value }, { input: 'desc' }),
        }))
      : null;
    if (desc) desc.value = q.description;
    const addDesc = !showDesc
      ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-fk': 'add-desc', onclick: () => {
          st.showDesc = true;
          st.pendingFocus = 'desc';
          rebuild();
        } }, icon('plus', { size: 14 }), q.type === 'statement' ? '添加正文' : '添加说明')
      : null;
    return h('div', { class: 'q-edit-body' },
      h('div', { class: 'q-title-row' }, title, typeBtn),
      desc,
      addDesc,
      h('div', { class: 'q-body' }, typeBody()),
    );
  }

  function conditionEditor() {
    const survey = session.survey;
    const before = [];
    for (const x of allQuestions(survey)) {
      if (x.id === qid) break;
      if (isAnswerable(x)) before.push(x);
    }
    const cond = q.display || null;
    const mode = h('select', { class: 'select select-sm', 'data-fk': 'cond-mode', 'aria-label': '何时显示此题', onchange: (e) => {
      if (e.target.value === 'always') apply((x) => {
        const n = { ...x };
        delete n.display;
        return n;
      });
      else {
        const src = before[before.length - 1];
        if (src) patch({ display: { qid: src.id, op: 'answered', value: '' } });
      }
    } },
    h('option', { value: 'always', selected: !cond }, '始终显示'),
    h('option', { value: 'if', selected: !!cond, disabled: !before.length }, '仅当满足前文题目条件时显示'));
    const out = [field('显示此题的条件', mode, before.length ? null : '显示条件仅可引用排在当前题目之前的题目。')];
    const src = cond && (before.find((x) => x.id === cond.qid) || before[before.length - 1]);
    if (src) {
      const numbers = new Map(allQuestions(survey).filter(isAnswerable).map((x, i) => [x.id, i + 1]));
      const qSel = h('select', { class: 'select select-sm', 'aria-label': '前文题目', 'data-fk': 'cond-q', onchange: (e) => patch({ display: { qid: e.target.value, op: 'answered', value: '' } }) },
        before.map((x) => h('option', { value: x.id, selected: x.id === src.id }, `Q${numbers.get(x.id)}. ${(x.title || '未命名').slice(0, 60)}`)));
      const canCompare = CONDITION_TYPES.includes(src.type);
      const ops = [['answered', '已作答'], ['notAnswered', '未作答']];
      // A checkbox answer can hold several choices: it includes one.
      if (canCompare) ops.unshift(...(src.type === 'multi' ? [['is', '包含'], ['isNot', '不包含']] : [['is', '为'], ['isNot', '不为']]));
      const opSel = h('select', { class: 'select select-sm', 'aria-label': '条件判断', 'data-fk': 'cond-op', onchange: (e) => {
        const op = e.target.value;
        const values = valueOptions(src);
        patch({ display: { qid: src.id, op, value: op === 'is' || op === 'isNot' ? cond.value || (values[0] && values[0][0]) || '' : '' } });
      } }, ops.map(([v, l]) => h('option', { value: v, selected: v === cond.op }, l)));
      const parts = [qSel, opSel];
      if (cond.op === 'is' || cond.op === 'isNot') {
        const values = valueOptions(src);
        parts.push(h('select', { class: 'select select-sm', 'aria-label': '目标答案', 'data-fk': 'cond-v', onchange: (e) => patch({ display: { ...cond, qid: src.id, value: e.target.value } }) },
          values.map(([v, l]) => h('option', { value: v, selected: String(v) === String(cond.value) }, l))));
      }
      out.push(h('div', { class: 'cond-row' }, parts));
    }
    return out;
  }

  function valueOptions(src) {
    if (src.type === 'rating') return Array.from({ length: ratingMax(src) }, (_, i) => [String(i + 1), String(i + 1)]);
    if (src.type === 'nps') return Array.from({ length: 11 }, (_, i) => [String(i), String(i)]);
    // A chosen answer whose text was cleared stays listed, so the list
    // shows what is set rather than seeming to pick the first answer.
    const chosen = q.display && q.display.qid === src.id ? q.display.value : null;
    const list = (src.choices || []).filter((c) => c.label.trim() || c.id === chosen).map((c) => [c.id, c.label.trim() ? c.label : '（空白选项）']);
    if (src.other && src.other.enabled) list.push([OTHER_ID, src.other.label || '其他']);
    if (src.none && src.none.enabled) list.push([NONE_ID, src.none.label || '以上都不是']);
    return list;
  }

  function optionsTab() {
    const out = [];
    if (isAnswerable(q)) {
      out.push(switchRow('设为必答题', q.required, (v) => patch({ required: v }), { fk: 'required' }));
      if (q.required) {
        out.push(h('div', { class: 'indent' }, field('未作答时的提示语',
          textInput(q.requiredMessage || '', '未作答时的提示语', 'reqmsg', (v) => patch({ requiredMessage: v }, { input: 'reqmsg' }), { placeholder: defaultRequiredMessage(q), maxlength: '300' }))));
      }
    }
    if (CHOICE_TYPES.includes(q.type) || q.type === 'matrix') {
      out.push(switchRow(q.type === 'matrix' ? '随机排列行顺序' : '随机排列选项顺序', !!q.randomize, (v) => patch({ randomize: v }), { fk: 'randomize', hint: '有助于减少顺序偏差，每位填答者看到的顺序都不同。' }));
    }
    if (q.type === 'single' || q.type === 'multi') {
      out.push(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '排列方式'),
        h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '选项排列方式' },
          [['vertical', '纵向列表'], ['horizontal', '横向排列'], ['columns', '多列排列']].map(([v, l]) =>
            h('button', { type: 'button', role: 'radio', 'aria-checked': String((q.layout || 'vertical') === v), 'data-fk': `layout:${v}`, onclick: () => patch({ layout: v }) }, l)))));
    }
    if (q.type === 'multi') {
      out.push(h('div', { class: 'grid2' },
        field('最少选择数', numInput(q.minSelect || '', '最少选择数', 'minSelect', (v) => patch({ minSelect: Math.max(0, Math.round(Number(v) || 0)) }, { input: 'minSelect' }), { min: '0', placeholder: '不限' })),
        field('最多选择数', numInput(q.maxSelect || '', '最多选择数', 'maxSelect', (v) => patch({ maxSelect: Math.max(0, Math.round(Number(v) || 0)) }, { input: 'maxSelect' }), { min: '0', placeholder: '不限' }))));
    }
    if (q.type === 'text' || q.type === 'textarea') {
      const v = q.validation || { kind: 'none' };
      const kinds = q.type === 'text'
        ? [['none', '任意文本'], ['email', '电子邮箱'], ['number', '数字'], ['integer', '整数'], ['length', '字数限制']]
        : [['none', '任意文本'], ['length', '字数限制']];
      const setV = (p, opts) => apply((x) => ({ ...x, validation: { ...x.validation, ...p } }), opts);
      out.push(field('输入校验', h('select', { class: 'select select-sm', 'data-fk': 'vkind', onchange: (e) => setV({ kind: e.target.value }) },
        kinds.map(([k, l]) => h('option', { value: k, selected: k === v.kind }, l)))));
      if (v.kind === 'number' || v.kind === 'integer' || v.kind === 'length') {
        const unit = v.kind === 'length' ? '（字符数）' : '';
        out.push(h('div', { class: 'grid2' },
          field(`最小值${unit}`, numInput(v.min, '最小值', 'vmin', (x) => setV({ min: x === '' ? '' : Number(x) }, { input: 'vmin' }), { placeholder: '不限' })),
          field(`最大值${unit}`, numInput(v.max, '最大值', 'vmax', (x) => setV({ max: x === '' ? '' : Number(x) }, { input: 'vmax' }), { placeholder: '不限' }))));
      }
      if (v.kind !== 'none') {
        out.push(field('格式不符时的提示语', textInput(v.message || '', '校验错误提示', 'vmsg', (x) => setV({ message: x }, { input: 'vmsg' }), { placeholder: '默认提示语', maxlength: '300' })));
      }
    }
    out.push(h('div', { class: 'divider' }));
    out.push(...conditionEditor());
    return h('div', { class: 'opt-stack' }, out);
  }

  function logicTab() {
    if (!LOGIC_TYPES.includes(q.type)) {
      return h('div', { class: 'opt-stack' }, h('p', { class: 'muted' }, '跳转逻辑仅适用于单选题、多选题和下拉题。如需根据前文回答显示或隐藏此题，请使用“选项”页签中的显示条件。'));
    }
    const survey = session.survey;
    const pi = survey.pages.findIndex((p) => p.questions.some((x) => x.id === qid));
    const later = survey.pages.map((p, i) => ({ p, i })).filter(({ i }) => i > pi);
    const items = (q.choices || []).filter((c) => c.label.trim()).map((c) => [c.id, c.label]);
    if (q.other && q.other.enabled) items.push([OTHER_ID, q.other.label || '其他']);
    if (q.none && q.none.enabled) items.push([NONE_ID, q.none.label || '以上都不是']);
    const valueOf = (t) => (!t ? '' : t.type === 'page' ? `page:${t.pageId}` : t.type);
    const setTarget = (cid, v) => apply((x) => {
      const logic = { ...(x.logic || {}) };
      if (!v) delete logic[cid];
      else if (v.startsWith('page:')) logic[cid] = { type: 'page', pageId: v.slice(5) };
      else logic[cid] = { type: v };
      const n = { ...x, logic };
      if (!Object.keys(logic).length) delete n.logic;
      return n;
    });
    return h('div', { class: 'opt-stack' },
      h('p', { class: 'field-hint' }, q.type === 'multi'
        ? '根据填答者的选择跳转至指定位置。若多选了多个有规则的选项，以列表中靠前的规则为准。'
        : '根据填答者的选择跳转至指定位置，在离开当前页时生效。'),
      items.length
        ? h('table', { class: 'logic-table' },
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, '若选择'), h('th', { scope: 'col' }, '则跳转至'))),
            h('tbody', null, items.map(([cid, label]) => h('tr', null, h('td', null, label),
              h('td', null, h('select', { class: 'select select-sm', 'aria-label': `选择“${label}”后的跳转目标`, 'data-fk': `logic:${cid}`, onchange: (e) => setTarget(cid, e.target.value) },
                h('option', { value: '' }, '下一页（默认）'),
                later.map(({ p, i }) => h('option', { value: `page:${p.id}`, selected: valueOf(q.logic && q.logic[cid]) === `page:${p.id}` }, `第 ${i + 1} 页${p.title ? `：${p.title.slice(0, 40)}` : ''}`)),
                h('option', { value: 'end', selected: valueOf(q.logic && q.logic[cid]) === 'end' }, '结束问卷（提交）'),
                h('option', { value: 'disqualify', selected: valueOf(q.logic && q.logic[cid]) === 'disqualify' }, '不符合条件（终止且不计为完成）')))))))
        : h('p', { class: 'muted' }, '请先添加选项。'),
      later.length ? null : h('p', { class: 'field-hint' }, '提示：在当前页之后添加新页面，即可设置跳转到后续页面。'),
    );
  }

  /* ---- Assembly ---- */

  function rebuild() {
    q = getQ();
    if (!q) return;
    const active = document.activeElement;
    let focusKey = st.pendingFocus;
    let sel = null;
    if (!focusKey && active && node.contains(active) && active.dataset.fk) {
      focusKey = active.dataset.fk;
      if (typeof active.selectionStart === 'number') sel = [active.selectionStart, active.selectionEnd];
    }
    st.pendingFocus = null;

    const tabs = [['edit', '编辑'], ['options', '选项']];
    if (LOGIC_TYPES.includes(q.type)) tabs.push(['logic', '逻辑']);
    if (!tabs.some(([t]) => t === st.tab)) st.tab = 'edit';
    const tabIds = Object.fromEntries(tabs.map(([t]) => [t, domId('tab')]));
    const panelId = domId('panel');
    const tablist = h('div', { class: 'tabs q-tabs', role: 'tablist', 'aria-label': '题目设置' },
      tabs.map(([t, l]) => h('button', {
        type: 'button',
        class: 'tab',
        role: 'tab',
        id: tabIds[t],
        'aria-selected': String(st.tab === t),
        'aria-controls': panelId,
        tabindex: st.tab === t ? '0' : '-1',
        'data-fk': `tab:${t}`,
        onclick: () => {
          st.tab = t;
          st.pendingFocus = `tab:${t}`;
          rebuild();
        },
        onkeydown: (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const i = tabs.findIndex(([x]) => x === st.tab);
          const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length][0];
          st.tab = n;
          st.pendingFocus = `tab:${n}`;
          rebuild();
        },
      }, l, t === 'logic' && q.logic ? h('span', { class: 'dot', 'aria-label': '（已设规则）' }) : null, t === 'options' && q.display ? h('span', { class: 'dot', 'aria-label': '（已设条件）' }) : null)));
    const body = st.tab === 'options' ? optionsTab() : st.tab === 'logic' ? logicTab() : editTab();
    replace(
      node,
      h('div', { class: 'q-editor-head' }, h('span', { class: 'q-num' }, isAnswerable(q) ? `Q${questionNumbers(session.survey)[qid]}` : '文本'), tablist),
      h('div', { class: 'q-editor-panel', role: 'tabpanel', id: panelId, 'aria-labelledby': tabIds[st.tab] }, body),
      h('div', { class: 'q-editor-foot' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': '上移题目', title: '上移 (Alt+↑)', onclick: () => onMove(-1) }, icon('up', { size: 16 })),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': '下移题目', title: '下移 (Alt+↓)', onclick: () => onMove(1) }, icon('down', { size: 16 })),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': '复制题目', title: '复制', onclick: onDuplicate }, icon('duplicate', { size: 16 })),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm btn-danger', 'aria-label': '删除题目', title: '删除', onclick: onDelete }, icon('trash', { size: 16 })),
        h('span', { class: 'grow' }),
        isAnswerable(q)
          ? h('label', { class: 'switch foot-switch' }, h('span', null, '必答'),
              h('input', { type: 'checkbox', role: 'switch', checked: q.required, 'data-fk': 'foot-required', onchange: (e) => patch({ required: e.target.checked }) }))
          : null,
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-fk': 'done', onclick: onDone }, '完成'),
      ),
    );
    if (focusKey) {
      const target = node.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`);
      if (target) {
        target.focus({ preventScroll: false });
        if (sel && typeof target.setSelectionRange === 'function') {
          try {
            target.setSelectionRange(sel[0], sel[1]);
          } catch {
            /* not a text control */
          }
        }
      }
    }
  }

  rebuild();
  return {
    node,
    rebuild,
    focusTitle() {
      const t = node.querySelector('[data-fk="title"]');
      if (t) {
        t.focus();
        t.setSelectionRange(t.value.length, t.value.length);
      }
    },
    setTab(t) {
      st.tab = t;
      rebuild();
    },
  };
}
