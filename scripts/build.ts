import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {loadCatalogue} from '../src/core/load.ts';
import {run} from './export.ts';
import {buildIndex} from '../src/slim.ts';
import {attachIndicators, readIndicatorFile} from '../prices/indicators-file.ts';

const catalogue = (await loadCatalogue('data')).data; // Validate before replacing published files.
// Static price indicators (prices/indicators.yaml) are validated against the catalogue and merged into every output.
const data = attachIndicators(catalogue, readIndicatorFile(new Set(catalogue.devices.map(device => device.id))));
const json = JSON.stringify(data, null, 2) + '\n';
const sha256 = createHash('sha256').update(json).digest('hex');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
// snapshots/ keeps only small historical baselines; every later revision is
// reproducible from Git, so the current snapshot is generated, never committed.
for (const file of existsSync('snapshots') ? readdirSync('snapshots') : []) {
  const content = readFileSync(`snapshots/${file}`);
  if (!/^[0-9a-f]{64}\.json$/.test(file) || createHash('sha256').update(content).digest('hex') !== file.slice(0, -5)) {
    throw new Error(`Invalid immutable snapshot: ${file}`);
  }
}
mkdirSync('.generated', {recursive: true});
writeFileSync('.generated/catalogue.json', json);
run({inputPath: '.generated/catalogue.json', outputDir: 'static'});
rmSync('static/api/v1/snapshots', {recursive: true, force: true});
mkdirSync('static/api/v1/snapshots', {recursive: true});
for (const file of existsSync('snapshots') ? readdirSync('snapshots') : []) copyFileSync(`snapshots/${file}`, `static/api/v1/snapshots/${file}`);
writeFileSync(`static/api/v1/snapshots/${sha256}.json`, json);
writeFileSync('static/devices.json', json);
// First visits load only the compact index; full records are fetched per device. Both are
// content-addressed (index by its own hash, device files by the dataset hash) and immutable.
const indexJson = JSON.stringify(buildIndex(data, sha256));
const indexSha256 = createHash('sha256').update(indexJson).digest('hex');
const devicesDir = sha256.slice(0, 16);
for (const dir of ['index', 'devices']) {
  rmSync(`static/api/v1/${dir}`, {recursive: true, force: true});
  mkdirSync(`static/api/v1/${dir}`, {recursive: true});
}
writeFileSync(`static/api/v1/index/${indexSha256}.json`, indexJson);
mkdirSync(`static/api/v1/devices/${devicesDir}`);
for (const device of data.devices) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(device.id)) throw new Error(`Device id is not a safe file name: ${device.id}`);
  writeFileSync(`static/api/v1/devices/${devicesDir}/${device.id}.json`, JSON.stringify(device));
}
copyFileSync('schema/catalogue.schema.json', 'static/api/v1/schema.json');
const dirty = !!execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {encoding: 'utf8'}).trim();
writeFileSync('static/api/v1/manifest.json', JSON.stringify({
  schema_version: 1,
  schema_url: '/api/v1/schema.json',
  source_revision: dirty ? null : revision,
  source_dirty: dirty,
  worktree_base_revision: revision,
  dataset_sha256: sha256,
  dataset_url: `/api/v1/snapshots/${sha256}.json`,
  index_sha256: indexSha256,
  index_url: `/api/v1/index/${indexSha256}.json`,
  devices_url: `/api/v1/devices/${devicesDir}/`,
  research_checked_at: data.metadata.checked_at,
  records: data.devices.length,
}, null, 2) + '\n');
console.log(`Prepared ${data.devices.length} catalogue records; snapshot ${sha256.slice(0, 12)}`);
