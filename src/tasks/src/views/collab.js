import { el, clear } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { parseJoinHash, parseConfirmHash, parseManifest } from '../lib/collab.js';

/**
 * The two halves of the collaboration handshake:
 *  #/join?m=…    opened by an invitee from the owner's invite link
 *  #/approve?d=… opened by the owner from the invitee's confirmation link
 */

function card(...children) {
  return el('div.card', { style: { maxWidth: '560px', margin: '32px auto 0' } },
    el('div.empty', { style: { padding: '28px 22px' } }, ...children));
}

function stateCard({ iconName = 'users', accent = false, title, message }) {
  return card(
    el('div.empty-icon', {
      html: icon(iconName, 26),
      style: accent ? { background: 'var(--accent-wash)', color: 'var(--accent)' } : null,
    }),
    el('h3', {}, title),
    el('p', {}, message)
  );
}

function copyRow(link, label) {
  const input = el('input.input', {
    value: link, readonly: true, 'aria-label': label,
    onclick: (e) => e.target.select(),
  });
  return el('div.row', { style: { width: '100%', marginTop: '14px' } },
    input,
    el('button.icon-btn', {
      html: icon('copy', 17), 'aria-label': `复制${label}`,
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(link);
          toast('链接已复制');
        } catch {
          input.select();
          toast('请按 Ctrl+C 复制', { icon: 'copy' });
        }
      },
    })
  );
}

/**
 * The confirmation link from a join that just happened, kept outside the
 * view. joinCollab saves the list, which re-renders the whole view while
 * its network calls are still in flight — so the instance that started
 * the join is detached by the time it can paint, and the fresh one would
 * otherwise show "you're already in" and swallow the link the handshake
 * depends on.
 */
let justJoined = null;
/** A join still running, so a view remounted mid-flight can wait for it. */
let joinInFlight = null;

export function joinView({ navigate }) {
  const root = el('div');
  const url = parseJoinHash(location.hash);
  if (!url) {
    root.append(stateCard({
      iconName: 'link',
      title: '邀请链接不完整',
      message: '请联系清单创建者重新发送邀请链接。',
    }));
    return root;
  }

  root.append(card(el('div.spinner', { role: 'status', 'aria-label': '正在加载邀请信息' })));
  load();
  return root;

  async function load() {
    let manifest;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      manifest = parseManifest(await res.text());
    } catch (err) {
      console.error(err);
      clear(root);
      root.append(stateCard({
        iconName: 'link',
        title: '该邀请链接已失效',
        message: '创建者可能已停止共享，或链接已过期。请向对方索取新的邀请链接。',
      }));
      return;
    }

    // This view can be remounted in the middle of its own join (the save
    // inside joinCollab re-renders while its network calls are still
    // running). Pick the handshake back up rather than reporting the
    // half-finished state as "you're already in".
    if (joinInFlight?.url === url) {
      try {
        const { list, confirm } = await joinInFlight.promise;
        renderJoined(list, confirm, manifest);
      } catch {
        renderPreview(manifest); // the originating view showed the error
      }
      return;
    }
    const existing = store.listById(manifest.listId);
    // A join from this session that has not been approved yet: the
    // confirmation link is still the one thing the user has to act on.
    if (justJoined?.listId === manifest.listId && existing?.collab && !existing.collab.approved) {
      renderJoined(existing, justJoined.confirmUrl, manifest);
      return;
    }
    if (existing?.collab) {
      clear(root);
      root.append(card(
        el('div.empty-icon', { html: icon('checkBig', 26), style: { background: 'var(--accent-wash)', color: 'var(--accent)' } }),
        el('h3', {}, `您已加入“${existing.name}”`),
        el('p', {}, existing.collab.approved
          ? '您的修改会与清单中的所有成员实时同步。'
          : '正在等待创建者审批通过。您可以从该清单的共享设置中重新发送确认链接给对方。'),
        el('button.btn.btn-primary', {
          style: { marginTop: '16px' },
          onclick: () => navigate(`#/list/${existing.id}`),
        }, '打开清单')
      ));
      return;
    }

    renderPreview(manifest);
  }

  function renderPreview(manifest) {
    const joinBtn = el('button.btn.btn-primary.btn-block', {
      style: { marginTop: '18px', padding: '12px' },
      onclick: async () => {
        joinBtn.disabled = true;
        const pending = store.joinCollab(url);
        joinInFlight = { url, promise: pending };
        try {
          const { list, confirm } = await pending;
          justJoined = { listId: list.id, confirmUrl: confirm };
          // A re-render may already have replaced this view; only the
          // mounted instance paints (the remount awaits the same promise).
          if (root.isConnected) renderJoined(list, confirm, manifest);
        } catch (err) {
          console.error(err);
          joinBtn.disabled = false;
          toast(err.message || '无法加入，请检查网络连接', { icon: 'wifiOff' });
        } finally {
          if (joinInFlight?.promise === pending) joinInFlight = null;
        }
      },
    }, '加入此清单');

    clear(root);
    root.append(card(
      el('span.l-icon', {
        html: icon(manifest.icon, 24), 'aria-hidden': 'true',
        style: {
          width: '52px', height: '52px', marginBottom: '4px',
          background: `color-mix(in srgb, var(--slot-${manifest.slot}) 14%, transparent)`,
          color: `var(--slot-${manifest.slot})`,
        },
      }),
      el('h3', { style: { fontSize: '19px' } }, manifest.name),
      el('p', {}, `${manifest.owner.name} 邀请您一起添加和编辑此清单中的任务。`),
      el('p.small.muted', { style: { marginTop: '10px' } },
        '加入后会生成一个确认链接供您发回给对方。对方打开审批后，您的修改就会与大家同步。'),
      joinBtn,
      el('button.btn.btn-ghost.btn-block', { style: { marginTop: '8px' }, onclick: () => navigate('#/') }, '暂不加入')
    ));
  }

  function renderJoined(list, confirmUrl, manifest) {
    clear(root);
    root.append(card(
      el('div.empty-icon', { html: icon('checkBig', 26), style: { background: 'var(--accent-wash)', color: 'var(--accent)' } }),
      el('h3', {}, `已加入“${list.name}”`),
      el('p', {}, `还差最后一步：将下方的确认链接发回给 ${manifest.owner.name}（通过刚才收到邀请的聊天即可）。对方打开审批后，您的修改就会开始同步。`),
      copyRow(confirmUrl, '确认链接'),
      el('button.btn.btn-primary.btn-block', {
        style: { marginTop: '16px' },
        onclick: () => navigate(`#/list/${list.id}`),
      }, '打开清单')
    ));
  }
}

export function approveView({ navigate }) {
  const root = el('div');
  const payload = parseConfirmHash(location.hash);

  if (!payload) {
    root.append(stateCard({
      iconName: 'link',
      title: '确认链接不完整',
      message: '请让申请加入的成员重新发送确认链接。',
    }));
    return root;
  }

  const list = store.listById(payload.listId);
  if (!list || list.collab?.role !== 'owner') {
    root.append(stateCard({
      iconName: 'users',
      title: '无可审批的内容',
      message: '此链接用于审批共享清单的协作成员，仅清单创建者可以打开。请确认您已登录正确的账号。',
    }));
    return root;
  }

  const approveBtn = el('button.btn.btn-primary.btn-block', {
    style: { marginTop: '18px', padding: '12px' },
    onclick: async () => {
      approveBtn.disabled = true;
      try {
        await store.approveMember(payload.listId, payload.member);
      } catch (err) {
        console.error(err);
        approveBtn.disabled = false;
        toast(err.message || '审批失败，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      clear(root);
      root.append(card(
        el('div.empty-icon', { html: icon('checkBig', 26), style: { background: 'var(--accent-wash)', color: 'var(--accent)' } }),
        el('h3', {}, `${payload.member.name} 现在可以编辑了`),
        el('p', {}, `对方对“${list.name}”的更改将与清单中的所有成员同步。`),
        el('button.btn.btn-primary', {
          style: { marginTop: '16px' },
          onclick: () => navigate(`#/list/${list.id}`),
        }, '打开清单')
      ));
    },
  }, '允许编辑');

  root.append(card(
    el('div.empty-icon', { html: icon('users', 26), style: { background: 'var(--accent-wash)', color: 'var(--accent)' } }),
    el('h3', {}, `允许 ${payload.member.name} 编辑“${list.name}”吗？`),
    el('p', {}, '对方将看到此清单中的所有任务，并可添加、编辑和完成任务。您可以随时在共享面板中移除成员。'),
    approveBtn,
    el('button.btn.btn-ghost.btn-block', { style: { marginTop: '8px' }, onclick: () => navigate(`#/list/${list.id}`) }, '暂不处理')
  ));
  return root;
}
