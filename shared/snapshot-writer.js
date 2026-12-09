import { createInactiveGroupStore, SNAPSHOT_WRITE } from './inactive-group-store.js';

const store = createInactiveGroupStore({ storage: browser.storage.local });
let pending = Promise.resolve();

browser.runtime.onMessage.addListener((message) => {
  if (message?.type !== SNAPSHOT_WRITE) return undefined;

  // Serialize the entire read/modify/write across popup and sidebar.
  const write = pending.then(async () => {
    switch (message.operation) {
      case 'save': return { result: await store.saveInactiveGroup(message.value) };
      case 'remove': return { result: await store.removeInactiveGroup(message.value) };
      default: throw new Error('Unknown saved group operation.');
    }
  });

  // Report errors to the caller without leaving later writes blocked.
  pending = write.catch(() => {});
  return write;
});
