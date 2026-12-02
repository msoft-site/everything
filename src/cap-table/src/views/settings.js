import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, field, flagInvalid, segmented } from '../ui/bits.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openOnboarding } from '../ui/onboarding.js';
import { openCsvImport } from '../ui/csvimport.js';
import { openNewCompanyForm } from '../ui/companyform.js';
import { openAttachmentsModal, attachmentChoiceDialog } from '../ui/attachments.js';
import { openValuationForm } from '../ui/valuationform.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { store, Store, CompanyChangedError, isRefusal } from '../lib/store.js';

/* A restore point's label starts a sentence ("Before Ada Chen departed"), and
   these buttons quote it mid-sentence. Only its first letter comes down: the
   whole label lowercased read holder names and certificate labels as common
   words, and a screen reader stopped spelling "CS-3". */
const lowerFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
import { isPuterApp } from '../lib/env.js';
import { fmvStatus, sharesOutstanding, fullyDiluted } from '../lib/captable.js';
import {
  sharePrice, dateLong, CURRENCIES, currencyLabel, shares, timeAgo,
} from '../lib/format.js';
import { downloadFile, todayISO } from '../lib/util.js';
import { pickBackupFile } from '../ui/backupfile.js';

/** "3 splits, latest 2-for-1 Jun 1, 2026", or nothing when there are none. */
function splitSummary(splits) {
  if (!splits.length) return null;
  const latest = splits.reduce((a, sp) => (a && a.date >= sp.date ? a : sp), null);
  const one = `${dateLong(latest.date)} ${latest.num} 拆 ${latest.den} 股`;
  return splits.length === 1 ? one : `共 ${splits.length} 次拆股，最近一次：${one}`;
}

export function settingsView() {
  const row = (title, sub, control) => el('div.settings-row', {},
    el('div.grow', {},
      el('div.t', {}, title),
      sub ? el('div.s', {}, sub) : null),
    control);

  /* Appearance */
  const themeSeg = segmented([
    { value: 'light', label: ' 浅色', html: icon('sun', 14, 2) },
    { value: 'dark', label: ' 深色', html: icon('moon', 14, 2) },
    { value: 'system', label: ' 跟随系统', html: icon('monitor', 14, 2) },
  ], {
    label: '主题外观',
    value: store.settings.theme || currentTheme(),
    onSelect: (value) => {
      applyTheme(value);
      // The write re-renders this whole view; the shell hands focus back to
      // the button that was pressed by its focus key.
      store.updateSettings({ theme: value }).catch(() => {
        /* The choice took effect here and is lost on the next load, where
           the stored setting wins - every other save in this view says so
           when it fails, and this one swallowed it. */
        toast('无法保存主题设置，下次访问将恢复为已保存的主题，请检查网络连接',
          { icon: 'wifiOff' });
      });
    },
  });

  /* Data */
  /* The backup carries the company's whole journal, read from the cloud a
     batch at a time, so a long history takes a moment: the button says how
     far along it is rather than sitting there as if nothing had happened,
     and cannot be pressed again meanwhile. */
  async function exportJSON(e) {
    const button = e.currentTarget;
    const label = button.querySelector('span');
    button.disabled = true;
    try {
      const backup = await store.exportBackup({
        onProgress: ({ read, loaded, total }) => {
          label.textContent = loaded ? ` 正在准备 ${loaded} / ${total}` : ` 正在读取 ${read} / ${total}`;
        },
      });
      downloadFile(`captable-export-${todayISO()}.json`, JSON.stringify(backup, null, 2), 'application/json');
      toast('已下载导出文件');
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '无法导出，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    } finally {
      label.textContent = ' 导出';
      button.disabled = false;
    }
  }

  function importJSON() {
    pickBackupFile(chooseImportTarget);
  }

  /**
   * Where the file lands: over the current company, or into a brand-new
   * slot - never "the world", which is exactly one company now.
   */
  function chooseImportTarget(data) {
    const current = store.company.name || store.activeCompany?.label || '当前公司';
    let target = 'current';
    const seg = segmented([
      /* Not the company's name: in half of a phone-width sheet the name
         ellipsized to "Replace Acme Robo…", and the sentence above already
         says which company this is. */
      { value: 'current', label: '替换当前公司' },
      { value: 'new', label: '新建公司并导入' },
    ], {
      label: '导入目标', value: target, wide: true,
      onSelect: (value) => { target = value; },
    });

    const targetField = field('导入目标', seg);
    /* The slot is created and switched to before the file lands in it, so a
       retry after a failed import has to fill that slot rather than mint a
       second empty company - and the choice above is settled by then, since
       the new slot is now the current one either way. */
    let createdCompany = false;
    const createdNote = el('p.field-hint', { hidden: true },
      '新公司已创建但尚无数据，请重试以将文件导入该公司。');

    const goBtn = el('button.btn.btn-primary.btn-block', { style: { padding: '12px' } }, '导入');
    goBtn.addEventListener('click', async () => {
      goBtn.disabled = true;
      try {
        if (target === 'new' && !createdCompany) {
          /* The file is judged before a company is made for it. Created
             first, a file the import then refused - a security naming a
             holder it did not carry, more records than a company keeps -
             left an empty company behind, switched to, under the note
             below saying to retry the same file into it. */
          Store.prepareImport(data);
          const proposed = data?.company?.name;
          await store.createCompany(String(typeof proposed === 'string' ? proposed : '').slice(0, 120));
          createdCompany = true;
          targetField.hidden = true;
          createdNote.hidden = false;
          /* Built for the company that was current when the dialog opened;
             the store has switched to the new, empty one by now, which no
             import replaces and no restore point is taken for. */
          intro.textContent = '文件将导入新建的公司（现已设为当前公司），不会替换任何现有数据。';
        }
        await store.importAll(data, {
          label: '导入备份前',
          operation: 'importBackup',
          source: 'backup',
          settings: { onboarded: true, sampleData: false },
        });
        // What actually landed, so a file that parsed but held nothing usable
        // doesn't read as a success.
        const holders = store.stakeholders.length;
        const secs = store.securities.length;
        toast(`导入完成 · ${holders} 位股东，${secs} 项证券`);
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '无法导入，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        goBtn.disabled = false;
      }
    });

    const intro = el('p.confirm-message', {},
      /* Said of the company being replaced, not of the current one: with
         the file going into a new company nothing here is replaced, and
         the promised restore point of the current company is never taken. */
      `导入将使用文件内容替换一家公司的数据。当前公司为「${current}」。`
      /* Promised only when one will be taken: the store snapshots nothing
         for a company that holds nothing, as the CSV wizard already says. */
      + (store.hasData
        ? ' 替换前系统会自动创建恢复点，您随时可在设置中撤销还原。'
        : ''));
    const modal = openModal({
      title: '导入备份',
      content: el('div', {},
        intro,
        targetField,
        createdNote,
        goBtn),
    });
  }

  /**
   * Restore points: the snapshots the store takes before an operation that
   * rewrites the whole dataset. Each row carries the figures that let the
   * user recognize which moment it is - the label and the timestamp alone
   * describe two snapshots taken minutes apart equally well.
   */
  function openRestorePoints() {
    const list = el('div');

    const headline = (point) => {
      const { company, securities, stakeholders } = point.data;
      return [
        `已发行 ${shares(sharesOutstanding(securities))} 股`,
        `完全稀释 ${shares(fullyDiluted(securities, company))} 股`,
        `${stakeholders.length} 位股东`,
      ].join(' · ');
    };

    function renderList() {
      const points = store.restorePoints;
      if (!points.length) {
        list.replaceChildren(el('p.field-hint', {},
          '暂无恢复点。系统会在融资交割、记录拆股、导入备份或 CSV、或清空数据前自动创建恢复点。'));
        return;
      }
      list.replaceChildren(el('div.settings-card', {}, points.map((point) => row(
        point.label,
        `${timeAgo(point.at)} · ${headline(point)}`,
        el('div.row', {},
          el('button.btn.btn-ghost', {
            // Named like the delete beside it: one "Restore" per row otherwise.
            'aria-label': `恢复快照：${point.label}`,
            onclick: () => restore(point),
          }, '恢复'),
          el('button.icon-btn', {
            html: icon('trash', 16, 2),
            'aria-label': `删除恢复点：${point.label}`,
            onclick: () => removePoint(point),
          }))))));
    }

    async function restore(point) {
      const ok = await confirmDialog({
        title: `恢复「${point.label}」？`,
        message: '当前公司的全部数据（公司资料、股份类别、股东、证券、方案及历史记录）都将回退至该快照状态。'
          /* Promised only when one will be taken: the store snapshots nothing
             for a company that holds nothing, which is the state a restore
             is most often asked from - right after a wipe. */
          + (store.hasData
            ? ' 恢复前会先为当前状态创建恢复点，因此本次操作本身也可撤销。'
            : ''),
        confirmLabel: '恢复',
        danger: false,
      });
      if (!ok) return;
      try {
        await store.restoreFromPoint(point.id);
        // The log is part of what was just restored, so this entry lands on
        // top of the restored history - which is exactly where it belongs.
        store.logActivity(`已恢复快照「${point.label}」`, 'refresh');
        toast('恢复完成');
        modal.close();
      } catch (err) {
        console.error(err);
        /* The store's own reason when it declined (the point is gone); the
           connection otherwise. Shown as it came, a failed write put the
           platform's error text on screen under a connection icon, and a
           refusal wore the connection icon too. */
        toast(isRefusal(err) ? err.message : '无法恢复，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      }
    }

    async function removePoint(point) {
      const ok = await confirmDialog({
        title: '删除此恢复点？',
        message: '该快照将被移除，之后无法再回退到该时间点的数据。',
        confirmLabel: '删除',
      });
      if (!ok) return;
      try {
        await store.deleteRestorePoint(point.id);
        const at = store.restorePoints.findIndex((p) => p.at < point.at);
        renderList();
        /* The rows are rebuilt, the delete button just pressed among them, and
           with the app inert behind the sheet focus fell to the document body.
           It moves to the button that took this row's place, or the last one,
           or the sheet itself once the list is empty - the same hand-off the
           tranche and attachment lists make. */
        const left = [...list.querySelectorAll('.icon-btn')];
        const next = left[at >= 0 ? Math.min(at, left.length - 1) : left.length - 1];
        (next || modal.panel).focus({ preventScroll: true });
        toast('已删除恢复点', { icon: 'trash' });
      } catch (err) {
        console.error(err);
        toast('无法删除，请检查网络连接', { icon: 'wifiOff' });
      }
    }

    renderList();
    const modal = openModal({
      title: '恢复点',
      wide: true,
      content: el('div', {},
        el('p.confirm-message', {},
          '股权架构表会在执行全量改写操作前自动保留最近几次公司快照。这些快照保存在您的本地存储中，不会包含在导出文件里。'),
        list),
    });
  }

  async function removeCompany(c) {
    const active = c.id === store.activeCompanyId;
    const ok = await confirmDialog({
      title: `删除「${c.label || '此公司'}」？`,
      /* Which one, when two share a name: the creation time tells them apart,
         and when both were created in the same minute, whether it is the one
         on screen does. */
      message: `${active ? '这是您当前正在使用的公司，创建于' : '创建于'} ${timeAgo(c.createdAt)}。其股权架构表、永久审计日志及附件文件都将从本地存储中永久删除。如需保留，请先导出公司数据与审计历史 JSON。`,
      confirmLabel: '删除公司',
    });
    if (!ok) return;
    try {
      await store.deleteCompany(c.id);
      toast('已删除公司', { icon: 'trash' });
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '无法删除，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
  }

  async function wipeAll() {
    const ok = await confirmDialog({
      title: '清空当前公司的全部数据？',
      message: '当前公司的资料、股东、证券与融资/退出方案将从本地存储中清除。系统会先自动创建恢复点，您可随时在设置中撤销还原。永久审计日志仍将保留并记录此次清除操作；其他公司不受影响。',
      confirmLabel: '全部清除',
    });
    if (!ok) return;
    try {
      await store.wipeAll();
    } catch (err) {
      console.error(err);
      toast('无法清除，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    toast('已清除全部数据', { icon: 'trash' });
    // A wipe resets the first-run flag, and onboarding is only checked at boot -
    // so without this the guided setup ambushes the user on their next visit
    // instead of picking up where the deletion left them. Same follow-on the
    // sample-data banner's "Start fresh" already does.
    openOnboarding();
  }

  /* Company profile modal */
  function editCompany() {
    const c = store.company;
    /* The company these fields were filled in from - the one whose data is
       loaded, which during a switch is not the one writes land on. This form
       saves whatever is in its boxes, so arriving after the swap it would
       write this profile into the company being opened. */
    const openedFor = store.loadedCompanyId;
    const nameInput = el('input.input', { type: 'text', value: c.name, maxlength: 120, required: true, 'aria-label': '公司名称' });
    const typeInput = el('input.input', { type: 'text', value: c.entityType, maxlength: 40, 'aria-label': '实体类型' });
    const jurInput = el('input.input', { type: 'text', value: c.jurisdiction, maxlength: 60, 'aria-label': '注册地' });
    const dateInput = el('input.input', { type: 'date', value: c.incorporated, 'aria-label': '成立日期' });
    /* The currency every figure in the app is read back in. A company keeps
       one: nothing here converts between currencies, and figures already
       recorded are not restated when the code changes - they were always
       entered in the company's own money. */
    const currencySelect = el('select.select', { 'aria-label': '记账币种' },
      CURRENCIES.map((cur) => el('option', {
        value: cur.code, selected: cur.code === c.currency,
      }, `${cur.code} · ${cur.label}`)),
      // A code an import carried that the picker doesn't list stays selectable
      // rather than being silently switched to dollars on the next save.
      CURRENCIES.some((cur) => cur.code === c.currency)
        ? null
        : el('option', { value: c.currency, selected: true }, c.currency));
    const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } }, '保存资料');
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!nameInput.value.trim()) {
          // Said, not only flagged: a name of spaces satisfies `required` and landed here.
          flagInvalid(nameInput);
          nameInput.focus();
          toast('请填写公司名称', { icon: 'alert' });
          return;
        }
        saveBtn.disabled = true;
        try {
          await store.updateCompany({
            name: nameInput.value,
            entityType: typeInput.value,
            jurisdiction: jurInput.value,
            currency: currencySelect.value,
            incorporated: dateInput.value,
          }, { companyId: openedFor });
          toast('公司资料已保存');
          modal.close();
        } catch (err) {
          console.error(err);
          const moved = err instanceof CompanyChangedError;
          toast(moved ? err.message : '无法保存，请检查网络连接',
            { icon: moved ? 'alert' : 'wifiOff' });
          if (moved) modal.close();
          else saveBtn.disabled = false;
        }
      },
    },
      field('公司名称', nameInput),
      el('div.form-grid', {},
        field('实体类型', typeInput),
        field('注册地', jurInput)),
      el('div.form-grid', {},
        field('成立日期', dateInput),
        field('记账币种', el('div.select-wrap', {}, currencySelect))),
      el('p.field-hint', { style: { marginBottom: '12px' } },
        '应用中的所有金额（发行价、估值上限、估值、退出收益等）均按此币种显示；已录入的历史数值不会自动换算。'),
      saveBtn);
    const modal = openModal({ title: '公司资料', content: form });
  }

  /* 409A history: the numbers a valuation provider hands you, recorded so
     option strikes have something to be checked against. */
  function valuationsCard() {
    const today = todayISO();
    const { current, months, stale, roundSince } = fmvStatus(store.db, today);
    const list = store.company.valuations || [];

    /* Both triggers when both have fired, the round first - the order the
       needs-attention list and the dashboard tile use, so the three places
       name the same reasons for the same valuation. */
    const flag = !current ? null
      : roundSince ? `自本次 409A 估值设定后，已于 ${dateLong(roundSince.date)} 完成新一轮定价融资`
        + `${stale ? `，且该估值已满 ${months} 个月` : ''}。授予新期权前请先更新估值。`
        : stale ? `该 409A 估值已满 ${months} 个月，通常每 12 个月需要更新一次。`
          : null;

    // Skip the one in force by id, not by position: history is sorted newest
    // first, so a valuation dated in the future sorts above the current one
    // without being it. Slicing the first row off would leave that record
    // invisible - and undeletable - while listing the current one twice.
    const history = list.filter((v) => v.id !== current?.id);
    const recordBtn = el('button.btn.btn-ghost', {
      html: icon('plus', 15, 2.2), onclick: () => openValuationForm(),
    }, ' 记录');

    return el('div.settings-card', {},
      current
        ? row(`每股 ${sharePrice(current.fmvPerShare)}`,
          `设定于 ${dateLong(current.date)}${current.note ? ` · ${current.note}` : ''}`,
          valuationActions(current))
        : null,
      flag ? el('div.settings-row', {},
        el('span.warn', { html: icon('alert', 15, 2), style: { display: 'inline-flex' } }),
        el('span.grow.small.warn', {}, flag)) : null,
      ...history.map((v) => row(
        `每股 ${sharePrice(v.fmvPerShare)}`,
        [dateLong(v.date), v.date > today ? '尚未生效' : null, v.note || null]
          .filter(Boolean).join(' · '),
        valuationActions(v))),
      /* Recording one is a card-level action, so it gets a row of its own -
         the way the Companies card's "New company" row does. Riding along in
         the row above it pushed that valuation's attachment and delete buttons
         a labelled button's width left of the identical pair on every row
         underneath, so the same control sat in two places in one list. */
      list.length
        ? row('记录新的 409A 估值', '期权行权价将自动预填为授予日生效的 409A 估值', recordBtn)
        : row('暂无 409A 估值记录',
          '记录估值机构提供的公允价值，以便核验期权行权价',
          recordBtn)
    );
  }

  /* The actions every valuation row carries, in one place so the row in force
     and the history rows are identical clusters and line up down the card.
     The valuation in force is as deletable as the rest: a mistyped 409A
     shouldn't need a second, newer entry just to get the wrong one out of the
     way. */
  function valuationActions(v) {
    return el('div.row', {},
      valuationClipBtn(v),
      el('button.icon-btn', {
        html: icon('trash', 16, 2), 'aria-label': `删除 ${dateLong(v.date)} 的估值记录`,
        onclick: () => removeValuation(v),
      }));
  }

  /* The 409A report behind the number: attach, view, remove. */
  function valuationClipBtn(v) {
    const count = v.attachments?.length || 0;
    /* The count is in the name, not only in the colour and the tooltip: the
       securities and holdings tables print it beside their paperclip, and a
       screen reader or a touch screen gets neither the tint nor the hover. */
    return el('button.icon-btn', {
      html: icon('paperclip', 16, 2),
      'aria-label': count
        ? `${dateLong(v.date)} 估值的附件，已上传 ${count} 个`
        : `上传 ${dateLong(v.date)} 估值的 409A 报告`,
      title: count ? `${count} 个附件` : '上传 409A 报告',
      style: count ? { color: 'var(--accent)' } : undefined,
      onclick: () => openAttachmentsModal({
        title: `409A 估值（${dateLong(v.date)}）附件`,
        getAttachments: () => store.company.valuations.find((x) => x.id === v.id)?.attachments || [],
        upload: (file) => store.attachToValuation(v.id, file),
        remove: (att) => store.removeValuationAttachment(v.id, att.id),
      }),
    });
  }

  async function removeValuation(v) {
    // Same courtesy the securities list extends: a valuation carrying its
    // 409A report never deletes silently.
    let deleteFiles = false;
    if (v.attachments?.length) {
      /* Its own words: the dialog's default sentence promises that Undo
         restores the record, and a deleted valuation has no undo. */
      const n = v.attachments.length;
      const choice = await attachmentChoiceDialog({
        title: `删除 ${dateLong(v.date)} 的估值记录？`,
        count: n,
        message: `删除后无法撤销，且期权行权价将不再对照此估值进行核验。`
          + `本地存储中还关联了 ${n === 1 ? '1 份 409A 报告' : `${n} 个附件文件`}。`,
      });
      if (!choice) return;
      deleteFiles = choice === 'delete';
    } else {
      const ok = await confirmDialog({
        title: `删除 ${dateLong(v.date)} 的估值记录？`,
        message: '删除后，期权行权价将不再对照此估值进行核验。',
        confirmLabel: '删除',
      });
      if (!ok) return;
    }
    try {
      await store.deleteValuation(v.id);
      if (deleteFiles) await store.deleteAttachmentFiles(v.attachments);
      toast('已删除估值记录', { icon: 'trash' });
    } catch (err) {
      console.error(err);
      toast('无法删除，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  const username = store.user?.username || '本地用户';

  const root = el('div', {},
    viewHead('设置', '公司资料、外观与数据管理'),

    el('div.settings-section', {},
      el('h2', {}, '公司'),
      el('div.settings-card', {},
        row(store.company.name || '尚未设置公司资料',
          store.company.name
            ? [
              store.company.entityType,
              store.company.jurisdiction,
              `${store.company.currency} (${currencyLabel(store.company.currency)})`,
              /* The count and the latest only: listed one by one, forty
                 splits made this line thirty rows tall on a phone. The share
                 classes view keeps the full history. */
              splitSummary(store.company.splits || []),
            ].filter(Boolean).join(' · ')
            : '设置公司名称、实体类型、记账币种与成立日期',
          el('button.btn.btn-ghost', { onclick: editCompany }, store.company.name ? '编辑' : '去设置'))
      )),

    el('div.settings-section', {},
      el('h2', {}, '公司列表'),
      el('div.settings-card', {},
        /* Every row says when its company was created. Two companies can
           carry one name - a backup imported as a new company arrives under
           the name of the one it copies - and the rows, their buttons' names
           and the delete confirm read identically, so the wrong one could be
           deleted for good with nothing to tell them apart. */
        ...store.companies.map((c) => row(
          c.label || '未命名公司',
          [
            c.id === store.activeCompanyId ? '当前使用中' : null,
            `创建于 ${timeAgo(c.createdAt)}`,
            c.id === store.activeCompanyId ? '可在上方编辑公司资料中修改名称' : null,
          ].filter(Boolean).join(' · '),
          el('div.row', {},
            c.id !== store.activeCompanyId ? el('button.btn.btn-ghost', {
              'aria-label': `切换到${c.label || '未命名公司'}（创建于 ${timeAgo(c.createdAt)}）`,
              onclick: async () => {
                try {
                  await store.switchCompany(c.id);
                  toast(`已切换到「${c.label || '目标公司'}」`);
                } catch (err) {
                  console.error(err);
                  toast(isRefusal(err) ? err.message : '无法切换，请检查网络连接',
                    { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
                }
              },
            }, '切换') : null,
            store.companies.length > 1 ? el('button.icon-btn', {
              html: icon('trash', 16, 2),
              'aria-label': `删除${c.label || '此公司'}（${c.id === store.activeCompanyId ? '当前所在公司，' : ''}创建于 ${timeAgo(c.createdAt)}）`,
              onclick: () => removeCompany(c),
            }) : null))),
        row('新建公司', '在此账号下创建独立的股权架构表',
          el('button.btn.btn-ghost', { html: icon('plus', 15, 2.2), onclick: () => openNewCompanyForm() }, ' 创建')))),

    el('div.settings-section', {},
      el('h2', {}, '公允市场价值 (409A)'),
      valuationsCard()),

    el('div.settings-section', {},
      el('h2', {}, '外观'),
      el('div.settings-card', {},
        row('主题', '跟随系统将自动匹配您的设备设置', themeSeg))),

    el('div.settings-section', {},
      el('h2', {}, '数据管理'),
      el('div.settings-card', {},
        row('导出', '将当前公司及历史记录下载为 JSON 文件',
          el('button.btn.btn-ghost', { html: icon('download', 15, 2), onclick: exportJSON }, el('span', {}, ' 导出'))),
        row('导入', '恢复此前导出的备份到当前公司或新公司',
          el('button.btn.btn-ghost', { html: icon('upload', 15, 2), onclick: importJSON }, ' 导入')),
        row('从 CSV 导入', '从电子表格批量添加股东和证券，不会覆盖现有数据',
          el('button.btn.btn-ghost', { html: icon('upload', 15, 2), onclick: () => openCsvImport() }, ' 导入 CSV')),
        row('恢复点',
          store.restorePoints.length
            ? `共 ${store.restorePoints.length} 个快照 · 最新于 ${timeAgo(store.restorePoints[0].at)}`
            : '在融资交割、拆股、导入或清空前自动创建的快照',
          el('button.btn.btn-ghost', {
            html: icon('refresh', 15, 2), onclick: openRestorePoints,
          }, ' 恢复点')),
        row('清除全部数据', '清除当前公司的记录；永久审计日志仍将保留',
          el('button.btn.btn-danger', { onclick: wipeAll }, '清除')))),

    el('div.settings-section', {},
      el('h2', {}, '账号'),
      el('div.settings-card', {},
        row(username, '已登录',
          // Inside Puter (env 'app') the platform owns the session - no sign-out.
          isPuterApp() ? null : el('button.btn.btn-ghost', {
            html: icon('logout', 15, 2), onclick: confirmSignOut,
          }, ' 退出登录')))),

    el('p.small.muted', { style: { textAlign: 'center', margin: '10px 0 20px' } },
      '股权架构表仅作管理工具使用，不构成法律意见。重要事项请咨询您的专业法律顾问。')
  );
  return root;
}

export async function confirmSignOut() {
  const ok = await confirmDialog({
    title: '确认退出登录？',
    message: '您的数据会安全保存在本地存储中，重新登录后即可恢复显示。',
    confirmLabel: '退出登录',
    danger: false,
  });
  if (!ok) return;
  puter.auth.signOut();
  location.reload();
}
