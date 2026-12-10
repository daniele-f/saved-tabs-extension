function snapshotFromLiveGroup(group) {
  return {
    title: group.title,
    color: group.color,
    collapsed: group.collapsed,
    tabs: group.tabs.map((tab) => ({ url: tab.url, title: tab.title })),
  };
}

export async function closeLiveGroup({ browserApi, inactiveStore, group }) {
  const snapshot = await inactiveStore.saveInactiveGroup(snapshotFromLiveGroup(group));
  await browserApi.tabs.remove(group.tabs.map((tab) => tab.id));
  return snapshot;
}

export async function restoreInactiveGroup({ browserApi, inactiveStore, snapshot, windowId }) {
  const tabIds = [];
  try {
    for (const { url } of snapshot.tabs) {
      const tab = await browserApi.tabs.create({ url, windowId, active: false });
      tabIds.push(tab.id);
    }
    const nativeGroupId = await browserApi.tabs.group({
      tabIds,
      createProperties: { windowId },
    });
    await browserApi.tabGroups.update(nativeGroupId, {
      title: snapshot.title,
      color: snapshot.color,
      collapsed: snapshot.collapsed,
    });
  } catch (error) {
    // A missing or unclosable tab must not prevent cleanup of the others.
    await Promise.allSettled(tabIds.map(async (id) => browserApi.tabs.remove([id])));
    throw error;
  }
  await inactiveStore.removeInactiveGroup(snapshot.id);
}
