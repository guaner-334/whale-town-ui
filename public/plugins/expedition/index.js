// 鲸鲸小镇 · 远洋刷塔直播间插件（Expedition Live Theater）
// Uses the core plugin mountable fullscreen overlay API (api.ui.openOverlay) and
// strictly read-only /local/expedition-status + /local/subusers endpoints.
// Recording & replay archive stay 100% client-side (browser IndexedDB + JSON import/export).

import { ExpeditionTheater } from './theater.js';
import { createReplayStorage, exportReplayJson, importReplayFile } from './storage.js';
import { BrowserExpeditionRecorder } from './recorder.js';

function meIndicatesExpedition(me) {
  if (!me || typeof me !== 'object') return false;
  if (me.in_expedition === true) return true;
  if (me.expedition && typeof me.expedition === 'object' && me.expedition.in_expedition === true) return true;
  return Boolean(me.active_expedition_id || me.expedition_run_id);
}

export default {
  id: 'expedition',
  name: '远洋刷塔直播间',
  local: ['expedition-status', 'subusers'],

  setup(api) {
    api.ui.addStylesheet('./style.css');

    const storage = createReplayStorage();
    let activeTheater = null;
    let activeOverlay = null;
    let cachedSubusers = null;

    const toolbar = api.ui.addToolbarButton({
      label: '远征直播',
      title: '打开远洋刷塔直播与录像回放',
      onClick: () => openTheater(),
    });

    const recorder = new BrowserExpeditionRecorder({
      onArchive(finishedRun) {
        storage.save(finishedRun).then(() => {
          api.ui.toast(`已归档远征录像：${finishedRun.title}`, 4500);
          activeTheater?.refreshReplays();
        }).catch((err) => api.log('保存录像失败', err));
      },
    });

    // Zero extra network requests while closed: piggyback on core /local/me updates for live badge hint.
    api.on('me', (me) => {
      if (!activeTheater) toolbar.setBadge(meIndicatesExpedition(me));
    });

    async function pollExpedition(initial = false) {
      if (!activeTheater) return;
      if (api.env.disableLocal || !api.state.local?.has_agent) {
        await activeTheater.applyStatusSnapshot(null, null, initial);
        return;
      }
      const [status, subs] = await Promise.all([
        api.local.get('expedition-status'),
        cachedSubusers && !initial ? Promise.resolve(cachedSubusers) : api.local.get('subusers'),
      ]);
      if (subs) cachedSubusers = subs;
      const res = recorder.ingest(status, cachedSubusers);
      toolbar.setBadge(res.live);
      if (res.archived) {
        await activeTheater.refreshReplays();
      }
      await activeTheater.applyStatusSnapshot(res.live ? res.run : null, cachedSubusers, initial);
    }

    function openTheater() {
      if (activeOverlay?.open) return;
      toolbar.setBadge(false);
      activeOverlay = api.ui.openOverlay({
        title: '远洋刷塔直播间',
        subtitle: '准备载入远洋高清海图…',
        mount(el, ov) {
          const theater = new ExpeditionTheater(el, {
            escapeHtml: api.html.escape,
            getResidentName: () => api.state.me?.nickname || api.state.local?.nickname || '',
            setSubtitle: (sub) => ov.setTitle('远洋刷塔直播间', sub || ''),
            toast: (msg, ms) => api.ui.toast(msg, ms),
            storage,
            exportReplayJson,
            importReplayFile,
            onRequestLivePoll: (force) => pollExpedition(force),
          });
          activeTheater = theater;
          theater.start();
          // Only poll while the overlay is open; api.poll respects hidden tabs, backoff, and refresh modes.
          let firstPoll = true;
          const stopPoll = api.poll(async () => {
            const init = firstPoll;
            firstPoll = false;
            await pollExpedition(init);
          }, 5000);

          return () => {
            stopPoll();
            theater.destroy();
            if (activeTheater === theater) activeTheater = null;
          };
        },
        onKey(e) {
          activeTheater?.handleKey(e);
        },
        onClose() {
          activeOverlay = null;
        },
      });
    }
  },
};
