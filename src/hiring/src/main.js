/** Entry point: authentication gate, backend selection, app boot. */
import './styles/main.css';
import { el, mount } from './lib/dom.js';
import { icon } from './lib/icons.js';
import { brandMark } from './ui/components.js';
import { createPuterBackend } from './core/backend.js';
import { createStore } from './core/store.js';
import { startApp } from './ui/app.js';
import { shouldOnboard, openOnboarding } from './ui/onboarding.js';
import { primeToastRegion, toast } from './ui/toast.js';

function authScreen({ puterAvailable }) {
  const signInButton = el(
    'button',
    {
      class: 'btn btn-primary',
      disabled: !puterAvailable,
      onClick: async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        button.textContent = '正在加载本地工作区…';
        try {
          await puter.auth.signIn();
        } catch {
          button.disabled = false;
          button.textContent = '登录';
          toast('已取消登录。', 'error');
          return;
        }
        try {
          await bootSignedIn();
        } catch (err) {
          // Signed in, but loading failed (a dropped connection mid-init).
          // The splash may have replaced this screen; render a fresh auth
          // screen so the user is never stranded without a button.
          console.error(err);
          authScreen({ puterAvailable: true });
          toast(err.message ?? '无法加载您的数据，请重试。', 'error');
        }
      },
    },
    '登录'
  );

  const feature = (iconName, text) =>
    el('div', { class: 'feature-item' }, icon(iconName, 19), el('span', {}, text));

  mount(
    document.body,
    el(
      'div',
      { class: 'auth-screen' },
      el(
        'div',
        { class: 'auth-card' },
        el('div', { class: 'auth-mark' }, brandMark(76)),
        el('h1', {}, '招聘管理'),
        el(
          'p',
          { class: 'tagline' },
          '职位发布页、候选人流程看板、面试安排、评分卡、录用 Offer 与入职管理，一站式轻松搞定。'
        ),
        el(
          'div',
          { class: 'feature-list' },
          feature('kanban', '按职位分阶段展示每位候选人的清晰招聘流程'),
          feature('calendar-check', '面试支持导出日历邀请并附带视频会议链接'),
          feature('signature', '自动生成录用 Offer 函并记录电子签名'),
          feature('cloud', '所有数据保存在您自己的本地存储中，不上传至外部服务器')
        ),
        signInButton,
        !puterAvailable
          ? el(
              'div',
              { class: 'form-error', style: { marginTop: '10px' } },
              icon('circle-alert', 15),
              '存储引擎加载失败，请检查网络连接并刷新页面。'
            )
          : null
      ),
      el(
        'p',
        { class: 'auth-footer' },
        '免费 · 无广告 · 由 ',
        el('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noreferrer' }, 'Puter'),
        ' 提供支持'
      )
    )
  );
  // Mounting replaced document.body's children; put the (empty) toast
  // region back before anything toasts, so the first one is announced.
  primeToastRegion();
}

async function bootSignedIn() {
  // Show the splash only when loading is actually slow; rendering it
  // unconditionally makes fast loads flash it for a frame or two.
  const splashTimer = setTimeout(() => splashScreen('正在加载您的招聘流程…'), 250);
  const backend = createPuterBackend();
  // Snapshots on: the app keeps its own copies of the whole dataset in the
  // user's drive, so a wipe, a mistaken restore, or a purge has something
  // behind it. Tests build stores without them.
  const store = createStore(backend, { snapshots: true });
  let user = null;
  try {
    [user] = await Promise.all([
      // A failed profile fetch is non-fatal: the sidebar shows a generic account.
      puter.auth.getUser().catch(() => null),
      store.init(),
    ]);
  } finally {
    clearTimeout(splashTimer);
  }
  // Inside Puter itself the platform owns the session, so the app must not
  // offer its own sign-out (https://docs.puter.com/Utils/env/).
  const canSignOut = puter.env !== 'app';
  const ctx = startApp({
    store,
    user,
    canSignOut,
    onSignOut: () => {
      puter.auth.signOut();
      location.hash = '';
      location.reload();
    },
  });
  // First run on an empty dataset: guided start (or sample data).
  if (shouldOnboard(store)) openOnboarding(store, ctx);
  // Yesterday's copy, taken now that the app is up. Deliberately not
  // awaited and deliberately quiet: a snapshot is insurance, and nothing
  // about it should delay or interrupt the work on screen.
  store.snapshotIfStale().catch((err) => console.error('Snapshot failed', err));
}

/** Resolves once document.body exists, regardless of load-event timing. */
function domReady() {
  if (document.body) return Promise.resolve();
  return new Promise((resolve) => {
    document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });
}

function splashScreen(message) {
  mount(
    document.body,
    el(
      'div',
      { class: 'auth-screen' },
      el(
        'div',
        { class: 'auth-card' },
        el('div', { class: 'auth-mark' }, brandMark(76)),
        el('h1', {}, '招聘管理'),
        el('p', { class: 'tagline' }, message)
      )
    )
  );
  primeToastRegion();
}

// Safety net: an action whose persistence fails outside a try/catch (a
// dropped connection mid-save, for example) must never fail silently.
window.addEventListener('unhandledrejection', (event) => {
  console.error(event.reason);
  if (!document.body) return;
  event.preventDefault();
  toast(event.reason?.message ?? '发生错误，请检查您的网络连接。', 'error');
});

async function boot() {
  await domReady();
  // Local development without a local session: `npm run dev` then open
  // http://localhost:5173/?mock — data persists in localStorage.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) {
    await import('../dev/puter-mock.js');
  }
  const puterAvailable = typeof globalThis.puter !== 'undefined';
  if (puterAvailable && (await Promise.resolve(puter.auth.isSignedIn()))) {
    await bootSignedIn();
  } else {
    authScreen({ puterAvailable });
  }
}

boot().catch((err) => {
  console.error(err);
  mount(
    document.body,
    el(
      'div',
      { class: 'auth-screen' },
      el(
        'div',
        { class: 'card auth-card' },
        el('h1', {}, '出了点问题'),
        el('p', { class: 'tagline' }, err.message ?? '未知错误'),
        el('button', { class: 'btn btn-primary', onClick: () => location.reload() }, '重新加载')
      )
    )
  );
});
