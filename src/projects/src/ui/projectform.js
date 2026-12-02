import { el, requireValue } from '../lib/dom.js';
import { fieldId } from '../lib/util.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { radioGroupKeys } from './bits.js';
import { toast } from './toast.js';
import { store, docBrief, colorName, PROJECT_COLORS } from '../lib/store.js';

/**
 * Create (no `project`) or rename/recolor (with `project`) a project.
 *
 * `onDone` runs while the dialog is still open (see the dismissOnBack
 * contract in modal.js): a callback that navigates must use
 * location.replace, so the destination consumes the form's history entry
 * instead of leaving a dead one behind.
 */
export function openProjectForm({ project = null, onDone } = {}) {
  let color = project?.color || PROJECT_COLORS[store.projects.length % PROJECT_COLORS.length];

  const nameId = fieldId('project-name');
  const nameInput = el('input.input', {
    id: nameId,
    type: 'text',
    value: project?.name || '',
    placeholder: '例如：官网改版',
    maxLength: 60,
    required: true,
  });

  const swatches = el('div.swatch-row', { role: 'radiogroup', 'aria-label': '项目颜色' });
  function renderSwatches() {
    swatches.replaceChildren(...PROJECT_COLORS.map((c) =>
      el('button.swatch', {
        type: 'button',
        role: 'radio',
        style: { background: c },
        'aria-checked': c === color ? 'true' : 'false',
        tabindex: c === color ? 0 : -1,
        'aria-label': colorName(c),
        title: colorName(c),
        className: `swatch${c === color ? ' selected' : ''}`,
        onclick: () => { color = c; renderSwatches(); },
      })
    ));
  }
  renderSwatches();
  radioGroupKeys(swatches, '.swatch');

  /* Templates: "Blank" plus whatever the user saved from a project menu.
     Only offered when creating — editing a project never re-templates it. */
  let templateId = null;
  const templateWrap = el('div.field.template-field');

  function renderTemplates() {
    templateWrap.replaceChildren();
    if (project || !store.templates.length) return;
    const options = [{ id: null, name: '空白项目', sub: '待办、进行中、已完成' },
      ...store.templates.map((t) => ({
        id: t.id,
        name: t.name,
        sub: [
          `${t.columnCount ?? t.doc?.columns?.length ?? 0} 个分栏`,
          t.labelCount ? `${t.labelCount} 个标签` : null,
          t.milestoneCount ? `${t.milestoneCount} 个里程碑` : null,
        ].filter(Boolean).join(' · '),
      }))];

    const list = el('div.template-list', { role: 'radiogroup', 'aria-label': '选择起始模板' },
      options.map((o) => {
        const selected = o.id === templateId;
        const row = el('div.template-row', {
          className: `template-row${selected ? ' selected' : ''}`,
        },
          el('button.template-pick', {
            type: 'button',
            role: 'radio',
            'aria-checked': selected ? 'true' : 'false',
            tabindex: selected ? 0 : -1,
            onclick: () => { templateId = o.id; renderTemplates(); },
          },
            el('span.template-name', {}, o.name),
            o.sub && el('span.template-sub', {}, o.sub)
          ),
          o.id && el('button.icon-btn.small', {
            type: 'button',
            html: icon('trash', 14, 2),
            'aria-label': `删除模板 ${o.name}`,
            onclick: async () => {
              try {
                await store.deleteTemplate(o.id);
              } catch (err) {
                // Every other write in this form says when it could not land.
                console.error(err);
                toast('无法删除该模板，请检查网络连接', { icon: 'cloudOff' });
                return;
              }
              if (templateId === o.id) templateId = null;
              renderTemplates();
            },
          })
        );
        return row;
      })
    );
    radioGroupKeys(list, '.template-pick');
    templateWrap.append(el('span.label', {}, '选择起始模板'), list);
  }
  renderTemplates();

  /* The brief is prose about the project, so it lives on the document rather
     than the index entry — which means the field waits for that document.
     Editing a project whose document has never been read is normal: the
     sidebar and the home grid only ever need the index. */
  const briefId = fieldId('project-brief');
  const briefInput = el('textarea.input.brief-form-input', {
    id: briefId,
    rows: 4,
    placeholder: '这个项目的目标是什么？完成的定义是什么？支持 Markdown 语法',
    disabled: !!project,
  });
  const briefHint = el('p.form-hint', {}, project ? '正在加载简介…' : '');
  let briefLoaded = false;

  if (project) {
    store.loadProject(project.id).then((doc) => {
      briefLoaded = true;
      briefInput.value = docBrief(doc);
      briefInput.disabled = false;
      briefHint.textContent = '将作为“项目概览”面板显示在看板顶部。';
    }).catch((err) => {
      console.error(err);
      briefHint.textContent = '无法加载项目简介，将保持原样。';
    });
  }

  const submitBtn = el('button.btn.btn-primary', { type: 'submit' },
    project ? '保存更改' : '创建项目');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      // `required` catches an empty field; a name of only spaces gets past it
      // and would otherwise leave the button looking broken.
      const name = requireValue(nameInput, '请输入项目名称。');
      if (!name) return;
      submitBtn.disabled = true;
      try {
        // onDone may navigate, which must happen before close() so the
        // dialog's history entry is consumed rather than popped afterwards
        // (see the dismissOnBack contract in modal.js).
        if (project) {
          await store.updateProjectMeta(project.id, { name, color });
          // Only when the field is showing what is actually stored: a failed
          // load must not save an empty brief over a real one.
          if (briefLoaded && briefInput.value.trim() !== docBrief(store.getDoc(project.id))) {
            store.setProjectBrief(project.id, briefInput.value.trim());
          }
          onDone?.(store.projectEntry(project.id));
          modal.close();
        } else {
          const doc = templateId
            ? await store.createFromTemplate(templateId, { name, color })
            : await store.createProject({ name, color });
          onDone?.(doc);
          modal.close();
        }
      } catch (err) {
        console.error(err);
        submitBtn.disabled = false;
        toast('无法保存项目，请检查网络连接', { icon: 'cloudOff' });
      }
    },
  },
    el('div.field', {}, el('label.label', { htmlFor: nameId }, '项目名称'), nameInput),
    // A radiogroup is not a labelable control, so this one stays a span and
    // the group names itself.
    el('div.field', {}, el('span.label', {}, '颜色'), swatches),
    // Only when editing: a new project is a name and a colour, and asking
    // for a brief up front is the one thing this feature must not do.
    project && el('div.field', {},
      el('label.label', { htmlFor: briefId }, '项目简介'),
      briefInput,
      briefHint
    ),
    templateWrap,
    !project && !store.templates.length && el('p.form-hint', {},
      '默认包含「待办」「进行中」「已完成」三个分栏，你随时可以重命名或新增分栏。'),
    el('div.row.row-end', {},
      el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
      submitBtn
    )
  );

  const modal = openModal({
    title: project ? '编辑项目' : '新建项目',
    content: form,
    dismissOnBack: true,
  });
}
