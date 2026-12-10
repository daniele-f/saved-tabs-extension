import { readFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const previous = read(process.argv[2]);
const manifest = read('manifest.json');
const id = 'saved-tab-groups-ux-playground@daniele-f';
if (manifest.browser_specific_settings.gecko.id !== id || previous.browser_specific_settings.gecko.id !== id) {
  throw new Error('Unexpected Firefox extension ID');
}
if (manifest.version !== read('package.json').version) {
  throw new Error('Update manifest.json and package.json to the same release version');
}

function parts(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected major.minor.patch');
  return version.split('.').map(Number);
}

const before = parts(previous.version);
const after = parts(manifest.version);
const changed = after.findIndex((value, i) => value !== before[i]);
if (changed !== -1 && after[changed] < before[changed]) throw new Error('Version decreased');
console.log(`publish=${changed !== -1}`);
