import { el, clear, append, preservingFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import {
  store, typeInfo, BILLING_PERIODS, liveDocuments, TRASH_DAYS, TERM_ENDING_LABELS, endedOn, repeatLabel,
} from '../lib/store.js';
import { renewalInfo, formatDate, relativeDays, dateToISO, needsAttention } from '../lib/dates.js';
import { openDecisionSheet, decisionSummary } from '../ui/decision.js';
import { hasCalendarEvents } from '../lib/ical.js';
import {
  documentText, isReadableDoc, isPdfDoc, isImageDoc, readSummary,
} from '../lib/doctext.js';
import { openDocumentPreview } from '../ui/doc-preview.js';
import { singleContractCalendar, calendarFilename, appBaseUrl } from '../lib/calendar.js';
import { extractObligations, MAX_EXTRACT_CHARS } from '../lib/extract.js';
import { formatMoney, formatBytes, downloadBlob, DOT, joinDot } from '../lib/util.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import {
  phaseBadge, renewalLine, typeGlyph, ownerBadge, avatar, emptyState, obligationRow,
  field, textInput,
} from '../ui/bits.js';
import { openContractForm } from '../ui/contract-form.js';
import { openObligationForm } from '../ui/obligation-form.js';

export function contractDetailView({ param }) {
  const root = el('div.view');
  const body = el('div');

  // The whole body re-renders on store changes; give keyboard focus back to
  // the same control (e.g. the obligation checkbox just toggled), or to the
  // one that replaced it when the action removed it from the list.
  function render() {
    preservingFocus(body, draw, { fallback: '.ob-check' });
  }

  function draw() {
    clear(body);
    const contract = store.contractById(param);
    if (!contract) {
      body.append(emptyState({
        icon: 'file-text',
        title: '未找到该合同',
        sub: '该合同可能已被删除。',
        action: el('a.btn.btn-primary', { href: '#/contracts' }, '返回合同台账'),
      }));
      return;
    }
    const info = renewalInfo(contract);
    const contact = store.contactById(contract.contactId);

    /* Header */
    body.append(el('div.detail-head', {},
      typeGlyph(contract, 24),
      el('div.grow.min0', {},
        el('h1.detail-title', {}, contract.title),
        // The type and the tags are one run of text rather than two boxes
        // beside each other: as separate items they wrapped whole, and a
        // phone-width header ended its first line on the separator between
        // them with the tags stranded on the next.
        el('div.detail-meta', {},
          phaseBadge(contract, info),
          el('span', {}, joinDot([typeInfo(contract.type).label, contract.tags.join(', ')]))
        )
      ),
      el('div.row', {},
        // Only offered when there is something dated to put in a calendar.
        hasCalendarEvents(contract, { baseUrl: appBaseUrl() }) && el('button.icon-btn', {
          html: icon('calendar', 18, 2),
          'aria-label': '将这些节点添加到日历',
          title: '下载日历文件 (.ics)',
          onclick: () => {
            const { text, count } = singleContractCalendar(contract);
            downloadBlob(new Blob([text], { type: 'text/calendar;charset=utf-8' }),
              calendarFilename(contract.title));
            toast(`已导出 ${count} 个关键节点`, { icon: 'calendar' });
          },
        }),
        el('button.btn.btn-ghost', {
          html: icon('pencil', 15, 2),
          onclick: () => openContractForm({ contract }),
        }, ' 编辑'),
        el('button.icon-btn.danger', {
          html: icon('trash', 18, 2), 'aria-label': '删除合同',
          title: '删除合同',
          onclick: async () => {
            const docCount = liveDocuments(contract).length;
            const ok = await confirmDialog({
              title: '删除该合同？',
              message: docCount
                ? `“${contract.title}”及其 ${docCount} 份关联附件将移入回收站，您可以在 ${TRASH_DAYS} 天内随时恢复。`
                : `“${contract.title}”将移入回收站，您可以在 ${TRASH_DAYS} 天内随时恢复。`,
              confirmLabel: '删除',
            });
            if (!ok) return;
            try {
              await store.deleteContract(contract.id);
              location.hash = '#/contracts';
              toast('合同已删除', {
                icon: 'trash',
                action: {
                  label: '撤销',
                  onClick: () => {
                    store.restoreContract(contract.id)
                      .then(() => { location.hash = `#/contracts/${contract.id}`; })
                      .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' }));
                  },
                },
              });
            } catch (err) {
              console.error(err);
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        })
      )
    ));

    /* Renewal callout, with the decision that answers it */
    if (info.date && contract.status === 'active') {
      const attention = needsAttention(contract, info);
      const tone = attention ? 'danger'
        : info.handled ? 'ok'
          : info.phase === 'soon' ? 'warn' : 'ok';
      const decidable = attention || info.phase === 'soon' || info.handled;
      body.append(el(`div.callout.callout-${tone}`, {},
        el('span', {
          html: icon(info.handled ? 'done'
            : info.phase === 'expired' ? 'warning'
              : contract.autoRenew ? 'renew' : 'calendar', 18, 2),
        }),
        el('div.grow.min0', {},
          el('strong', {}, info.handled ? decisionSummary(info) : renewalLine(contract, info)),
          info.handled && info.decision.note
            ? el('div.callout-sub', {}, info.decision.note)
            : null,
          !info.handled && info.noticeDate && info.phase !== 'expired' && el('div.callout-sub', {},
            info.noticeDaysLeft >= 0
              ? `须在 ${formatDate(info.noticeDate)} 前发出取消或重谈通知（${relativeDays(info.noticeDaysLeft)}）。`
              : `提前通知截止日（${formatDate(info.noticeDate)}）已过；本周期将按原计划${contract.autoRenew ? '自动续约' : '到期'}。`),
          !info.handled && info.phase === 'expired' && el('div.callout-sub', {},
            '请记录实际处理结果，或更新合同结束日期。'),
          decidable && el('div.row.wrap', { style: { marginTop: '10px' } },
            el('button.btn.btn-compact', {
              className: `btn btn-compact ${info.handled ? 'btn-ghost' : 'btn-primary'}`,
              onclick: () => openDecisionSheet(contract, info),
            }, info.handled ? '更改决策' : '记录决策')
          )
        )
      ));
    }

    /* Facts */
    // An auto-renewing contract keeps the end date of its *first* term — that
    // is the anchor every later term is measured from. Printing it plainly as
    // "End date" put a date a year in the past next to a callout saying the
    // contract renews next year, and read as an agreement that had lapsed.
    const rolled = info.date && contract.endDate && info.date !== contract.endDate
      ? info.date : null;
    // A closed-out contract has no clock to show, only the day it stopped —
    // which on an auto-renewing one is the last term recorded, not the first
    // term's end that `endDate` still holds.
    const ended = contract.status === 'terminated' ? endedOn(contract) : null;
    const facts = el('div.facts', {},
      fact('签约方', contact
        ? el('a.fact-link', { href: `#/contacts/${contact.id}` },
          avatar(contact.name), `${contact.name}${contact.company ? `，${contact.company}` : ''}`)
        : el('span.muted', {}, '未关联')),
      fact('合同金额', contract.value !== null
        ? `${formatMoney(contract.value, contract.currency)} ${billingLabel(contract.billing)}`
        : el('span.muted', {}, '未设置')),
      fact('开始日期', contract.startDate ? formatDate(contract.startDate) : el('span.muted', {}, '未设置')),
      contract.status === 'terminated'
        ? fact('结束日期', ended ? formatDate(ended) : el('span.muted', {}, '未记录日期'))
        : fact(rolled ? '当前周期截止' : '结束日期',
          rolled ? formatDate(rolled)
            : contract.endDate ? formatDate(contract.endDate) : el('span.muted', {}, '无（长期有效）')),
      fact('续约方式', contract.autoRenew ? `每 ${contract.termMonths} 个月自动续约` : '固定期限'),
      fact('提前通知期', contract.noticeDays ? `${contract.noticeDays} 天` : el('span.muted', {}, '无'))
    );
    body.append(el('section.card', {}, facts));

    body.append(renderObligations(contract));
    body.append(renderDocuments(contract));
    const history = renderTermHistory(contract);
    if (history) body.append(history);

    if (contract.notes.trim()) {
      body.append(el('section.card', {},
        el('div.card-head', {}, el('h2.card-title', {}, '备注')),
        el('p.notes-text', {}, contract.notes)
      ));
    }
  }

  function fact(label, value) {
    return el('div.fact', {},
      el('div.fact-label', {}, label),
      el('div.fact-value', {}, value)
    );
  }

  function billingLabel(billing) {
    if (billing === 'one-time') return '（一次性）';
    return { monthly: '/ 月', quarterly: '/ 季', annual: '/ 年' }[billing]
      || BILLING_PERIODS.find((b) => b.value === billing)?.label || '';
  }

  /* --- term history --- */

  /**
   * Every term this contract has been through, newest first. Answers "how
   * long have we been with this vendor, and what did we pay each term?" —
   * which updatedAt alone never could.
   */
  function renderTermHistory(contract) {
    const terms = contract.termHistory || [];
    if (!terms.length) return null;
    return el('section.card', {},
      el('div.card-head', {},
        el('div', {},
          el('h2.card-title', {}, '历史周期记录'),
          el('p.card-sub', {}, `已完成 ${terms.length} 个周期`)
        )
      ),
      el('div.list', {}, [...terms].reverse().map((term) =>
        el('div.term-row', {},
          el('span.term-mark', {
            html: icon(term.ended === 'renewed' ? 'renew' : term.ended === 'notice-given' ? 'mail' : 'calendar', 15, 2),
          }),
          el('div.grow.min0', {},
            el('div.row-title', {},
              `${term.start ? `${formatDate(term.start)} – ` : '截至 '}${formatDate(term.end)}`),
            term.note ? el('div.row-sub.wrap', {}, term.note) : null
          ),
          term.value !== null
            ? el('span.term-value', {}, `${formatMoney(term.value, term.currency)} ${billingLabel(contract.billing)}`)
            : null,
          el('span.badge.badge-muted', {}, TERM_ENDING_LABELS[term.ended] || term.ended)
        )))
    );
  }

  /* --- obligations --- */

  function renderObligations(contract) {
    const open = (contract.obligations || []).filter((o) => !o.done);
    const done = (contract.obligations || []).filter((o) => o.done);

    const section = el('section.card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `履约义务${open.length ? `（${open.length} 项待办）` : ''}`),
        el('div.row', {},
          el('button.btn.btn-ghost.btn-compact', {
            html: icon('sparkle', 14, 2),
            onclick: () => openExtractModal(contract),
          }, ' AI 提取'),
          el('button.btn.btn-ghost.btn-compact', {
            html: icon('plus', 14, 2.2),
            onclick: () => openObligationForm({ contract }),
          }, ' 添加')
        )
      )
    );

    if (!open.length && !done.length) {
      section.append(el('p.quiet-note', {},
        '记录双方需要履行的付款、交付与通知义务。您可以手动添加，或让 AI 阅读合同文本自动提炼。'));
      return section;
    }

    const item = (ob) => obligationRow(contract, ob, {
      onToggle: (done) => {
        store.setObligation(contract.id, ob.id, { done })
          .catch(() => toast('保存失败，请检查网络连接', { icon: 'wifiOff' }));
      },
      onEdit: () => openObligationForm({ contract, obligation: ob }),
      onDelete: async () => {
        // One tap deletes, so the way back has to be just as easy: an
        // extraction the user spent time reviewing is not disposable.
        let removed;
        try {
          removed = await store.deleteObligation(contract.id, ob.id);
        } catch {
          toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        if (!removed) return;
        toast('履约义务已删除', {
          icon: 'trash',
          action: {
            label: '撤销',
            onClick: () => {
              store.restoreObligation(contract.id, removed.obligation, removed.index)
                .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' }));
            },
          },
        });
      },
    });

    section.append(el('div.list', {}, open.map(item)));
    if (done.length) {
      section.append(
        el('div.list-sep', {}, `已完成（${done.length}）`),
        el('div.list', {}, done.map(item))
      );
    }
    return section;
  }

  /* --- AI extraction --- */

  function openExtractModal(contract) {
    const bodyEl = el('div');
    let busy = false;      // AI request in flight
    let reviewing = false; // suggestions on screen, not yet saved
    let pendingText = '';  // last run's text, recoverable from error screens
    const modal = openModal({
      title: '提取履约义务',
      content: bodyEl,
      beforeClose: () => {
        const dirty = busy || reviewing || !!pendingText.trim()
          || !!bodyEl.querySelector('textarea')?.value.trim();
        return !dirty || confirmDialog({
          title: '放弃本次提取？',
          message: busy || reviewing
            ? '本次提取生成的履约建议将会丢失。'
            : '已粘贴的合同文本将会丢失。',
          confirmLabel: '放弃',
        });
      },
    });

    function renderInput(prefill = '', note = '') {
      busy = false;
      reviewing = false;
      pendingText = '';
      clear(bodyEl);
      // Any document the app can turn into text is offered, not just .txt:
      // nobody has their MSA as a text file.
      const readable = liveDocuments(contract).filter(isReadableDoc);
      const textarea = el('textarea.input.extract-input', {
        rows: 10,
        placeholder: '在此粘贴合同正文或关键条款…',
        'aria-label': '合同文本',
        maxLength: MAX_EXTRACT_CHARS,
        value: prefill,
      });
      const runBtn = el('button.btn.btn-primary.btn-block', {
        html: icon('sparkle', 15, 2),
        onclick: () => {
          const text = textarea.value.trim();
          if (text.length < 40) {
            toast('请先粘贴更完整的合同条款内容', { icon: 'info' });
            return;
          }
          run(text);
        },
      }, ' 智能识别履约义务');

      append(bodyEl, [
        el('p.modal-note', {},
          'AI 将阅读合同内容并提炼具体的履约事项；所有建议均需您审核勾选后才会保存。'),
        readable.length ? el('div.doc-source-row', {},
          el('span.field-label', {}, '从已上传附件读取：'),
          el('div.row.wrap', {}, readable.map((doc) =>
            el('button.chip', {
              type: 'button',
              onclick: (e) => loadFromDocument(doc, e.currentTarget),
            }, doc.name)))
        ) : null,
        note ? el('p.field-hint', { style: { marginBottom: '10px' } }, note) : null,
        field('合同文本', textarea),
        runBtn,
      ]);

      // Arriving here with text already in the box means the user came back to
      // it — from a document, from "Start over", from a failed run — so the box
      // is where they are. The rebuild above dropped focus to the body instead,
      // leaving a keyboard user to tab in from the top of the sheet. Wound back
      // to the start, because what matters is the head of the agreement, not
      // its last line. Same width rule as the sheet's own autofocus: on a phone
      // the keyboard would cover what was just loaded.
      if (prefill && matchMedia('(min-width: 640px)').matches) {
        textarea.focus();
        textarea.setSelectionRange(0, 0);
        textarea.scrollTop = 0;
      }
    }

    /**
     * Fill the textarea from an attachment: text directly, a PDF's text layer
     * via pdf.js, and a scan by OCR — which sends page images to the AI, so it
     * is confirmed once before the first time.
     */
    async function loadFromDocument(doc, chip) {
      chip.disabled = true;
      const label = chip.textContent;
      const say = (message) => { chip.textContent = message; };
      try {
        const result = await documentText(doc, {
          read: (d) => store.readDocument(d),
          onStatus: say,
          // Asked only when OCR is genuinely the only way to read it, and only
          // the first time: this is the one path that sends pages to the AI.
          confirmOcr: async () => {
            if (store.settings.ocrConsent) return true;
            const ok = await confirmDialog({
              title: '使用 AI 识别扫描页面？',
              message: '该文档不含可复制的文本层，需以页面图像形式交由 AI 进行 OCR 识别。包含文本层的 PDF 会直接在浏览器本地读取，不会离开您的设备。确认同意后后续扫描件将不再重复弹窗询问，您随时可在「设置」中撤回授权。',
              confirmLabel: '开始识别',
              danger: false,
            });
            if (ok) store.updateSettings({ ocrConsent: true }).catch(() => {});
            return ok;
          },
        });
        if (!result.text.trim()) {
          toast('未能从该文档中提取到有效文字', { icon: 'info' });
          return;
        }
        // The note stays on screen: how the text was read changes how closely
        // the suggestions should be reviewed. renderInput owns the box and its
        // focus, so nothing is set on the textarea it is about to replace.
        renderInput(result.text, readSummary(result));
        return;
      } catch (err) {
        if (err?.message === 'OCR_DECLINED') return;
        console.error(err);
        toast(err?.message === 'UNREADABLE_DOC'
          ? '该文件格式暂不支持读取文字'
          : '读取文档失败，请检查网络连接', { icon: 'wifiOff' });
      } finally {
        chip.disabled = false;
        chip.textContent = label;
      }
    }

    async function run(text) {
      busy = true;
      pendingText = text;
      clear(bodyEl);
      bodyEl.append(el('div.extract-busy', {},
        el('span.spinner', { 'aria-hidden': 'true' }),
        el('p', { role: 'status' }, '正在分析合同条款…')
      ));
      let suggestions;
      try {
        suggestions = await extractObligations(text);
      } catch (err) {
        console.error(err);
        busy = false;
        clear(bodyEl);
        bodyEl.append(
          el('p.modal-note', {}, 'AI 请求失败，请检查网络连接后重试。'),
          el('button.btn.btn-primary.btn-block', { onclick: () => renderInput(text) }, '返回')
        );
        return;
      }
      busy = false;
      if (!suggestions.length) {
        clear(bodyEl);
        bodyEl.append(
          el('p.modal-note', {}, '未能从文本中识别出明确的履约义务，请尝试粘贴包含付款、交付或通知期的完整条款。'),
          el('button.btn.btn-primary.btn-block', { onclick: () => renderInput(text) }, '返回')
        );
        return;
      }
      renderReview(suggestions, text);
    }

    function renderReview(suggestions, text) {
      reviewing = true;
      clear(bodyEl);
      const picked = new Set(suggestions.map((_, i) => i));
      // A suggested cadence needs a first date to count from. The model rarely
      // states one ("within 30 days of each month's end"), so the date is
      // asked for here rather than invented.
      const firstDue = new Map();
      const list = el('div.list', {}, suggestions.map((s, i) => {
        const meta = el('div.ob-meta', {});
        if (s.due) meta.append(el('span', {}, `截止日期 ${formatDate(s.due)}`));
        if (s.repeat) {
          if (meta.childNodes.length) meta.append(document.createTextNode(DOT));
          meta.append(el('span.ob-cadence', { html: icon('renew', 12, 2.2) }, ` ${repeatLabel(s.repeat) || s.repeat}`));
        }
        let dateField = null;
        if (s.repeat) {
          const input = textInput({ type: 'date', value: s.due || '', className: 'input sug-due' });
          firstDue.set(i, input);
          dateField = el('div.sug-first-due', {},
            el('label.field-label', { htmlFor: `sugdue-${i}` }, '首次截止日'),
            Object.assign(input, { id: `sugdue-${i}` })
          );
        }
        return el('div.ob-row', {},
          el('input', {
            type: 'checkbox', className: 'ob-check', checked: true, id: `sug-${i}`,
            onchange: (e) => { e.target.checked ? picked.add(i) : picked.delete(i); updateCount(); },
          }),
          el('div.grow.min0', {},
            el('label.ob-text', { htmlFor: `sug-${i}` }, s.text),
            meta.childNodes.length ? meta : null,
            dateField
          ),
          ownerBadge(s.owner)
        );
      }));

      const addBtn = el('button.btn.btn-primary.btn-block', {
        onclick: async () => {
          addBtn.disabled = true;
          try {
            const added = await store.addObligations(contract.id, [...picked].map((i) => {
              const s = suggestions[i];
              const due = firstDue.get(i)?.value || s.due || null;
              return {
                text: s.text,
                owner: s.owner,
                due,
                // Without a first date there is no schedule, so it is saved as
                // a one-off rather than as a guess.
                repeat: s.repeat && due
                  ? { every: s.repeat, anchor: due, contractEnd: true }
                  : null,
              };
            }));
            modal.close();
            toast(`已添加 ${added.length} 项履约义务`, { icon: 'checklist' });
          } catch (err) {
            console.error(err);
            addBtn.disabled = false;
            toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          }
        },
      });
      const updateCount = () => {
        addBtn.textContent = picked.size
          ? `添加选中的 ${picked.size} 项履约义务`
          : '请至少选择一项义务';
        addBtn.disabled = picked.size === 0;
      };
      updateCount();

      const undatedRepeats = suggestions.some((s) => s.repeat && !s.due);
      append(bodyEl, [
        el('p.modal-note', {}, '请核对以下提取建议，取消勾选不准确的条目后点击添加。'),
        list,
        undatedRepeats
          ? el('p.field-hint', { style: { marginBottom: '12px' } },
            '周期性义务需要填写首次截止日期；若留空则按单次义务保存。')
          : null,
        addBtn,
        el('button.btn.btn-ghost.btn-block', { style: { marginTop: '8px' }, onclick: () => renderInput(text) }, '重新输入'),
      ]);
    }

    renderInput();
  }

  /* --- documents --- */

  function renderDocuments(contract) {
    const docs = liveDocuments(contract);
    const fileInput = el('input', {
      type: 'file', style: { display: 'none' },
      onchange: async () => {
        const file = fileInput.files[0];
        // Clear right away so picking the same file again re-fires change
        // (a rejected or failed file would otherwise be silently ignored).
        fileInput.value = '';
        if (!file) return;
        if (file.size > 25 * 1024 * 1024) {
          toast('单个文件大小不能超过 25 MB', { icon: 'info' });
          return;
        }
        const t = toast('正在上传…', { icon: 'upload', duration: 60000 });
        try {
          await store.attachDocument(contract.id, file);
          t.dismiss();
          toast('附件已上传', { icon: 'paperclip' });
        } catch (err) {
          console.error(err);
          t.dismiss();
          toast('上传失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    });

    const section = el('section.card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, '合同附件'),
        el('button.btn.btn-ghost.btn-compact', {
          html: icon('fileUp', 14, 2),
          onclick: () => fileInput.click(),
        }, ' 上传')
      ),
      fileInput
    );

    if (!docs.length) {
      section.append(el('p.quiet-note', {},
        '上传已签署的合同正文、补充协议及相关扫描件，文件将保存在您的本地存储中。'));
      return section;
    }

    section.append(el('div.list', {}, docs.map((doc) =>
      el('div.doc-row', {},
        // Tapping the row reads the document here instead of sending the user
        // out of the app to find it in their downloads.
        el('button.doc-open.grow.min0', {
          type: 'button',
          'aria-label': `预览 ${doc.name}`,
          onclick: () => openDocumentPreview(doc),
        },
          el('span.doc-ic', {
            html: icon(isPdfDoc(doc) ? 'file-text' : isImageDoc(doc) ? 'image' : 'paperclip', 17, 1.8),
          }),
          el('span.grow.min0', {},
            el('span.row-title', {}, doc.name),
            el('span.row-sub', {}, `${formatBytes(doc.size)}${DOT}上传于 ${formatDate(dateToISO(new Date(doc.addedAt)))}`)
          )
        ),
        el('button.icon-btn.subtle', {
          html: icon('download', 17, 2), 'aria-label': `下载 ${doc.name}`,
          title: '下载',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const blob = await store.readDocument(doc);
              downloadBlob(blob, doc.name);
            } catch {
              toast('下载失败，请检查网络连接', { icon: 'wifiOff' });
            }
            btn.disabled = false;
          },
        }),
        el('button.icon-btn.subtle', {
          html: icon('trash', 17, 2), 'aria-label': `删除 ${doc.name}`,
          title: '删除附件',
          onclick: () => {
            // The delete icon sits next to Download, and on a phone those are
            // one thumb apart — so the file itself stays in your cloud until
            // the trash lets it go, and the way back is one tap.
            store.deleteDocument(contract.id, doc.id)
              .then(() => toast('附件已移至回收站', {
                icon: 'trash',
                action: {
                  label: '撤销',
                  onClick: () => {
                    store.restoreDocument(contract.id, doc.id)
                      .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' }));
                  },
                },
              }))
              .catch(() => toast('删除失败，请检查网络连接', { icon: 'wifiOff' }));
          },
        })
      ))));
    return section;
  }

  root.append(
    el('a.back-link', { href: '#/contracts', html: icon('chevL', 16, 2.2) }, '返回合同台账'),
    body
  );

  render();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}
