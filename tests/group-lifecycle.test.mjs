import assert from 'node:assert/strict';
import test from 'node:test';

const moduleUrl = new URL('../shared/group-lifecycle.js', import.meta.url);
const lifecycle = await import(moduleUrl).catch(() => ({}));

const liveGroup = {
  nativeGroupId: 9, windowId: 4, title: 'Research', color: 'purple', collapsed: true,
  tabs: [
    { id: 91, url: 'https://one.example/', title: 'One' },
    { id: 92, url: 'https://two.example/', title: 'Two' },
  ],
};

test('saves a group snapshot before closing its native tabs', async () => {
  const calls = [];
  const inactiveStore = { saveInactiveGroup: async (snapshot) => { calls.push(['save', snapshot]); return { id: 'saved-1', ...snapshot }; } };
  const browserApi = { tabs: { remove: async (ids) => { calls.push(['remove', ids]); } } };

  await lifecycle.closeLiveGroup({ browserApi, inactiveStore, group: liveGroup });

  assert.deepEqual(calls, [
    ['save', { title: 'Research', color: 'purple', collapsed: true, tabs: [{ url: 'https://one.example/', title: 'One' }, { url: 'https://two.example/', title: 'Two' }] }],
    ['remove', [91, 92]],
  ]);
});

test('keeps the saved snapshot when Firefox rejects a close', async () => {
  let saved = false;
  const inactiveStore = { saveInactiveGroup: async (snapshot) => { saved = true; return { id: 'saved-1', ...snapshot }; } };
  const browserApi = { tabs: { remove: async () => { throw new Error('beforeunload cancelled'); } } };

  await assert.rejects(lifecycle.closeLiveGroup({ browserApi, inactiveStore, group: liveGroup }), /beforeunload/);

  assert.equal(saved, true);
});

test('restores all tabs, groups them, reapplies metadata, then removes the snapshot', async () => {
  const calls = [];
  const snapshot = { id: 'saved-1', title: 'Research', color: 'purple', collapsed: true, tabs: [{ url: 'https://one.example/', title: 'One' }, { url: 'https://two.example/', title: 'Two' }] };
  const inactiveStore = { removeInactiveGroup: async (id) => { calls.push(['removeSnapshot', id]); } };
  let nextTabId = 100;
  const browserApi = {
    tabs: {
      create: async (options) => { calls.push(['create', options]); return { id: nextTabId += 1 }; },
      group: async (options) => { calls.push(['group', options]); return 77; },
    },
    tabGroups: { update: async (id, options) => { calls.push(['update', id, options]); } },
  };

  await lifecycle.restoreInactiveGroup({ browserApi, inactiveStore, snapshot, windowId: 4 });

  assert.deepEqual(calls, [
    ['create', { url: 'https://one.example/', windowId: 4, active: false }],
    ['create', { url: 'https://two.example/', windowId: 4, active: false }],
    ['group', { tabIds: [101, 102], createProperties: { windowId: 4 } }],
    ['update', 77, { title: 'Research', color: 'purple', collapsed: true }],
    ['removeSnapshot', 'saved-1'],
  ]);
});

function restoreFixture() {
  const snapshot = { ...liveGroup, id: 'saved-1', tabs: liveGroup.tabs.map(({ url, title }) => ({ url, title })) };
  const saved = new Set([snapshot.id]);
  const inactiveStore = { removeInactiveGroup: async (id) => saved.delete(id) };
  const open = new Map([[90, snapshot.tabs[0].url]]);
  let nextId = 100;
  const browserApi = {
    tabs: {
      async create({ url }) {
        const id = ++nextId;
        open.set(id, url);
        return { id };
      },
      async group() { return 77; },
      async remove(ids) { for (const id of ids) open.delete(id); },
    },
    tabGroups: { update: async () => {} },
  };
  const restore = () => lifecycle.restoreInactiveGroup({ browserApi, inactiveStore, snapshot, windowId: 4 });
  return { browserApi, saved, open, restore };
}

test('a failed grouping leaves no duplicates on retry and preserves an existing tab with the same URL', async () => {
  const { browserApi, saved, open, restore } = restoreFixture();
  const group = browserApi.tabs.group;
  browserApi.tabs.group = async () => { throw new Error('grouping failed'); };

  await assert.rejects(restore(), /grouping failed/);
  assert.ok(saved.has('saved-1'));
  assert.deepEqual([...open.keys()], [90]);

  browserApi.tabs.group = group;
  await restore();
  assert.equal(saved.size, 0);
  assert.deepEqual([...open], [[90, 'https://one.example/'], [103, 'https://one.example/'], [104, 'https://two.example/']]);
});

test('a rejected second tab closes only the first created tab', async () => {
  const { browserApi, saved, open, restore } = restoreFixture();
  const create = browserApi.tabs.create;
  browserApi.tabs.create = async (options) => {
    if (options.url === 'https://two.example/') throw new Error('creation failed');
    return create(options);
  };
  await assert.rejects(restore(), /creation failed/);
  assert.deepEqual([...open.keys()], [90]);
  assert.ok(saved.has('saved-1'));
});

test('metadata failure cleans up grouped tabs even if one removal fails', async () => {
  const { browserApi, saved, open, restore } = restoreFixture();
  browserApi.tabGroups.update = async () => { throw new Error('update failed'); };
  browserApi.tabs.remove = async (ids) => {
    if (ids.includes(101)) throw new Error('close failed');
    for (const id of ids) open.delete(id);
  };
  await assert.rejects(restore(), /update failed/);
  assert.deepEqual([...open.keys()], [90, 101]);
  assert.ok(saved.has('saved-1'));
});
