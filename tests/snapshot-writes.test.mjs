import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { closeLiveGroup, restoreInactiveGroup } from '../shared/group-lifecycle.js';
import { extensionInactiveGroupStore } from '../shared/inactive-group-store.js';

const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));

function liveGroup(id, title) {
  return {
    title, color: 'blue', collapsed: false,
    tabs: [{ id, url: `https://example.test/${id}`, title }],
  };
}

async function setup(t, { failFirstWrite = false } = {}) {
  let data = {};
  let listener;
  let nextTabId = 100;
  const closed = [];
  const restored = [];
  const browserApi = {
    storage: {
      local: {
        async get(key) { return { [key]: structuredClone(data[key]) }; },
        async set(values) {
          if (failFirstWrite) {
            failFirstWrite = false;
            throw new Error('storage unavailable');
          }
          data = { ...data, ...structuredClone(values) };
        },
      },
    },
    runtime: {
      onMessage: { addListener(callback) { listener = callback; } },
      async sendMessage(message) { return listener?.(structuredClone(message)); },
    },
    tabs: {
      async remove(ids) { closed.push(...ids); },
      async create({ url }) { restored.push(url); return { id: nextTabId++ }; },
      async group() { return 100; },
    },
    tabGroups: { async update() {} },
  };
  const oldBrowser = globalThis.browser;
  globalThis.browser = browserApi;
  t.after(() => {
    if (oldBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = oldBrowser;
  });
  for (const script of manifest.background?.scripts ?? []) {
    const url = new URL(`../${script}`, import.meta.url);
    url.searchParams.set('test', t.name);
    await import(url);
  }
  const popup = extensionInactiveGroupStore();
  const sidebar = extensionInactiveGroupStore();
  return { popup, sidebar, closed, restored, browserApi };
}

test('overlapping Save & Hide actions preserve both groups for independent restore', async (t) => {
  const { popup, sidebar, closed, restored, browserApi } = await setup(t);
  await Promise.all([
    closeLiveGroup({ browserApi, inactiveStore: popup, group: liveGroup(1, 'First') }),
    closeLiveGroup({ browserApi, inactiveStore: sidebar, group: liveGroup(2, 'Second') }),
  ]);

  assert.deepEqual(closed.sort(), [1, 2]);
  const snapshots = await sidebar.listInactiveGroups();
  assert.deepEqual(snapshots.map(({ title }) => title).sort(), ['First', 'Second']);
  for (const snapshot of snapshots) {
    await restoreInactiveGroup({ browserApi, inactiveStore: popup, snapshot, windowId: 1 });
  }
  assert.deepEqual(restored.sort(), ['https://example.test/1', 'https://example.test/2']);
  assert.deepEqual(await popup.listInactiveGroups(), []);
});

test('overlapping save and snapshot removal preserve the new snapshot without reviving the old one', async (t) => {
  const { popup, sidebar } = await setup(t);
  const { id } = await popup.saveInactiveGroup(liveGroup(1, 'Old'));
  await Promise.all([
    sidebar.removeInactiveGroup(id),
    popup.saveInactiveGroup(liveGroup(2, 'New')),
  ]);
  assert.deepEqual((await popup.listInactiveGroups()).map(({ title }) => title), ['New']);
});

test('a failed save leaves its tabs open and does not block the next save', async (t) => {
  const { popup, sidebar, closed, browserApi } = await setup(t, { failFirstWrite: true });
  const first = closeLiveGroup({ browserApi, inactiveStore: popup, group: liveGroup(1, 'First') });
  const second = closeLiveGroup({ browserApi, inactiveStore: sidebar, group: liveGroup(2, 'Second') });
  await Promise.all([assert.rejects(first, /storage unavailable/), second]);

  assert.deepEqual(closed, [2]);
  assert.deepEqual((await popup.listInactiveGroups()).map(({ title }) => title), ['Second']);
});
