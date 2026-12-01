import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { inviteLink } from '../lib/collab.js';

/**
 * Share a list, two ways:
 *  - Collaborate: invite people who can add and edit tasks — by Puter
 *    username (KV shares), or where those aren't available through the
 *    two-link handshake (invite out, confirmation back). See collab.js.
 *  - Read-only link: publishes a live snapshot anyone can view.
 */
export function openShareSheet(list) {
  const body = el('div');
  const modal = openModal({ title: `共享“${list.name}”`, content: body });

  function copyRow(value, label, id) {
    const input = el('input.input', {
      id, value, readonly: true, 'aria-label': label,
      onclick: (e) => e.target.select(),
    });
    return el('div.row', {},
      input,
      el('button.icon-btn', {
        html: icon('copy', 17), 'aria-label': `复制${label}`,
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(input.value);
            toast('链接已复制');
          } catch {
            input.select();
            toast('请按 Ctrl+C 复制', { icon: 'copy' });
          }
        },
      })
    );
  }

  function render() {
    const fresh = store.listById(list.id);
    clear(body);
    if (!fresh) { modal.close(); return; }
    renderCollab(fresh);
    renderReadonly(fresh);
  }

  /* ---------- collaborate (edit together) ---------- */

  function renderCollab(fresh) {
    const section = el('div', { style: { marginBottom: '22px' } });
    body.append(el('div.section-label', {}, '协作编辑'), section);

    if (!fresh.collab) {
      const byName = store.collabMode() === 'kv';
      section.append(el('div.card', { style: { padding: '16px' } },
        el('p.small.muted', { style: { marginBottom: '12px' } }, byName
          ? '按本地用户名邀请他人与您一起添加、编辑和完成任务。您可以随时移除任何成员。'
          : '邀请他人与您一起添加、编辑和完成任务。每位成员需经您审批后，其修改才会同步到清单中。'),
        el('button.btn.btn-primary.btn-block', {
          html: icon('users', 15, 2.2),
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const res = await store.enableCollab(fresh.id);
              if (res.invite) toast('已开启协作', { icon: 'users' });
            } catch (err) {
              console.error(err);
              toast(err.message || '无法开启协作，请检查网络连接',
                { icon: err.code === 'consent_denied' ? 'alert' : 'wifiOff' });
            }
            render();
            body.querySelector('#invite-name')?.focus();
          },
        }, ' 邀请他人协作')
      ));
      return;
    }

    if (fresh.collab.mode === 'kv') {
      renderKvCollab(fresh, section);
      return;
    }

    if (fresh.collab.role === 'member') {
      const owner = fresh.collab.ownerName || '清单创建者';
      const status = fresh.collab.approved
        ? '您的修改会与清单中的所有成员实时同步。'
        : `正在等待 ${owner} 审批通过。确认链接弄丢了？点击下方按钮重新复制并发送给对方。`;
      const card = el('div.card', { style: { padding: '16px' } },
        el('p.small.muted', {}, `由 ${owner} 共享。${status}`)
      );
      if (!fresh.collab.approved) {
        const holder = el('div', { style: { marginTop: '12px' } },
          el('button.btn.btn-ghost.btn-block', {
            html: icon('link', 15, 2.2),
            onclick: async (e) => {
              // currentTarget is null once dispatch ends — capture it now,
              // or the error path throws instead of re-enabling the button.
              const btn = e.currentTarget;
              btn.disabled = true;
              try {
                const link = await store.confirmLinkFor(fresh.id);
                clear(holder);
                holder.append(copyRow(link, '确认链接', 'confirm-link'));
              } catch (err) {
                console.error(err);
                btn.disabled = false;
                toast('无法生成链接，请检查网络连接', { icon: 'wifiOff' });
              }
            },
          }, ' 获取我的确认链接')
        );
        card.append(holder);
      }
      card.append(leaveButton(fresh));
      section.append(card);
      return;
    }

    /* owner */
    section.append(
      el('p.small.muted', { style: { margin: '0 2px 8px' } },
        '持有此邀请链接的人可申请加入；对方发回确认链接后，由您点击审批通过。'),
      el('div.field', {},
        el('label', { for: 'invite-link' }, '邀请链接'),
        copyRow(inviteLink(fresh.collab.manifestUrl), '邀请链接', 'invite-link')
      ),
      membersCard(fresh, {
        removeMessage: '对方将停止同步，其本地保留的清单将转为私人副本。',
        emptyMessage: '暂无成员，发送邀请链接即可开始协作。',
      }),
      stopButton(fresh, '各成员将保留当前清单的私人副本，此后不再同步更新。')
    );
  }

  /* KV shares: invite by username, no links to pass around. */
  function renderKvCollab(fresh, section) {
    if (fresh.collab.role === 'member') {
      const owner = fresh.collab.ownerName || '清单创建者';
      section.append(el('div.card', { style: { padding: '16px' } },
        el('p.small.muted', {}, `由 ${owner} 共享。您的修改会与清单中的所有成员同步。`),
        leaveButton(fresh)
      ));
      return;
    }

    const input = el('input.input', {
      id: 'invite-name', placeholder: '本地用户名', autocomplete: 'off', autocapitalize: 'none',
    });
    const submit = el('button.btn.btn-primary', { type: 'submit' }, '邀请');
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!input.value.trim()) { input.focus(); return; }
        submit.disabled = true;
        try {
          const res = await store.inviteMember(fresh.id, input.value);
          if (res.fallback) {
            toast('当前暂不支持按用户名邀请，请改用邀请链接发送', { icon: 'link', duration: 6000 });
          } else {
            toast(`${res.member.name} 现在可以编辑此清单了`, { icon: 'users' });
          }
          render();
          body.querySelector('#invite-name')?.focus();
        } catch (err) {
          console.error(err);
          submit.disabled = false;
          toast(err.message || '无法发送邀请，请检查网络连接', { icon: 'alert' });
          input.focus();
        }
      },
    }, el('div.field', {},
      el('label', { for: 'invite-name' }, '通过本地用户名邀请'),
      el('div.row', {}, input, submit)
    ));

    section.append(
      el('p.small.muted', { style: { margin: '0 2px 8px' } },
        '受邀成员可以看到此清单中的所有任务，并能添加、编辑和完成任务，更改将实时同步。'),
      form,
      membersCard(fresh, {
        removeMessage: '对方将立即失去访问权限，并保留当前状态的私人副本。',
        emptyMessage: '暂无成员，输入本地用户名即可邀请协作。',
      }),
      stopButton(fresh, '所有成员将立即失去访问权限，并保留当前状态的私人副本。')
    );
  }

  function leaveButton(fresh) {
    return el('button.btn.btn-ghost.btn-block', {
      style: { marginTop: '12px', color: 'var(--danger)' },
      onclick: async () => {
        const ok = await confirmDialog({
          title: '退出此清单？',
          message: '此清单及其任务将从您的账号中移除，其他成员不受影响。',
          confirmLabel: '退出清单',
        });
        if (!ok) return;
        await store.leaveCollab(fresh.id);
        modal.close();
        location.hash = '#/lists';
        toast('您已退出该清单');
      },
    }, '退出清单');
  }

  function stopButton(fresh, message) {
    return el('button.btn.btn-ghost.btn-block', {
      style: { marginTop: '12px', color: 'var(--danger)' },
      onclick: async () => {
        const ok = await confirmDialog({ title: '停止协作？', message, confirmLabel: '停止协作' });
        if (!ok) return;
        await store.disableCollab(fresh.id);
        toast('已停止协作');
        render();
      },
    }, '停止协作');
  }

  /** Owner's member list, loaded from the store (manifest or live shares). */
  function membersCard(fresh, { removeMessage, emptyMessage }) {
    const membersHolder = el('div.card', { style: { marginTop: '12px' } },
      el('div.empty', { style: { padding: '14px' } }, el('div.spinner', { role: 'status', 'aria-label': '正在加载成员列表' })));
    store.collabMembers(fresh.id).then(({ members }) => {
      if (!membersHolder.isConnected) return;
      clear(membersHolder);
      membersHolder.append(el('div.setting-row', {},
        el('span.s-icon', { html: icon('user', 19) }),
        el('div.grow', {},
          el('div.s-label', {}, `${fresh.collab.memberId}（我）`),
          el('div.s-sub', {}, '创建者')
        )
      ));
      for (const m of members) {
        membersHolder.append(el('div.setting-row', {},
          el('span.s-icon', { html: icon('user', 19) }),
          el('div.grow', {},
            el('div.s-label', {}, m.name),
            el('div.s-sub', {}, '可编辑')
          ),
          el('button.icon-btn', {
            html: icon('x', 17), 'aria-label': `移除 ${m.name}`,
            onclick: async () => {
              const ok = await confirmDialog({
                title: `移除 ${m.name}？`,
                message: removeMessage,
                confirmLabel: '移除',
              });
              if (!ok) return;
              try {
                await store.removeMember(fresh.id, m.id);
                toast(`已移除 ${m.name}`);
              } catch (err) {
                console.error(err);
                toast('无法移除成员，请检查网络连接', { icon: 'wifiOff' });
              }
              render();
            },
          })
        ));
      }
      if (!members.length) {
        membersHolder.append(el('p.small.muted', { style: { padding: '0 16px 14px' } }, emptyMessage));
      }
    }).catch(() => {
      if (!membersHolder.isConnected) return;
      clear(membersHolder);
      membersHolder.append(el('p.small.muted', { style: { padding: '14px 16px' } },
        '无法加载成员列表，请检查网络连接。'));
    });
    return membersHolder;
  }

  /* ---------- read-only link ---------- */

  function renderReadonly(fresh) {
    const section = el('div');
    body.append(el('div.section-label', {}, '只读链接'), section);

    if (!fresh.shared) {
      section.append(el('div.card', { style: { padding: '16px' } },
        el('p.small.muted', { style: { marginBottom: '12px' } },
          '生成实时更新的只读副本链接，任何人无需登录即可查看，您可随时停止共享。'),
        el('button.btn.btn-ghost.btn-block', {
          html: icon('eye', 15, 2.2),
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await store.enableShare(fresh.id);
              toast('已开启共享', { icon: 'share' });
            } catch (err) {
              console.error(err);
              toast('无法生成链接，请检查网络连接', { icon: 'wifiOff' });
            }
            render();
          },
        }, ' 创建只读链接')
      ));
      return;
    }

    const linkInput = el('input.input', {
      id: 'share-link', value: fresh.shared.link, readonly: true,
      onclick: (e) => e.target.select(),
    });
    const previewLink = el('a.btn.btn-ghost', {
      href: fresh.shared.link, target: '_blank', rel: 'noopener',
      html: icon('external', 15, 2.2),
    }, ' 预览');

    section.append(
      el('p.small.muted', { style: { margin: '0 2px 8px' } },
        '展示实时更新的只读副本。链接有效期为一年，每次打开此面板都会自动续期。'),
      el('div.field', {},
        el('label', { for: 'share-link' }, '只读链接'),
        el('div.row', {},
          linkInput,
          el('button.icon-btn', {
            html: icon('copy', 17), 'aria-label': '复制链接',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(fresh.shared.link);
                toast('链接已复制');
              } catch {
                linkInput.select();
                toast('请按 Ctrl+C 复制', { icon: 'copy' });
              }
            },
          })
        )
      ),
      el('div.row', { style: { justifyContent: 'space-between', marginTop: '12px' } },
        el('button.btn.btn-ghost', {
          html: icon('x', 15, 2.2),
          onclick: async () => {
            const ok = await confirmDialog({
              title: '停止共享？',
              message: '停止后链接将立即失效，共享副本也会从云端移除。',
              confirmLabel: '停止共享',
            });
            if (!ok) return;
            await store.disableShare(fresh.id);
            toast('已停止共享');
            render();
          },
        }, ' 停止共享'),
        previewLink
      )
    );

    // Renew on open: rewrite the snapshot and mint a fresh year-long URL so
    // the link shown here is always far from expiry. Links copied earlier
    // keep their original expiry date.
    store.enableShare(fresh.id).then((shared) => {
      if (!shared || !linkInput.isConnected) return;
      if (document.activeElement !== linkInput) linkInput.value = shared.link;
      previewLink.href = shared.link;
    }).catch(() => {});
  }

  render();
  return modal;
}
