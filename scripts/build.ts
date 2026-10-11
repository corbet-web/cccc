import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {loadCatalogue} from './catalogue.ts';
import {run} from './export.ts';

execFileSync('uv', ['run', 'cccc', 'validate', '--source', 'data'], {stdio: 'inherit'});
const data = loadCatalogue(); // Validate before replacing published files.
const json = JSON.stringify(data, null, 2) + '\n';
const sha256 = createHash('sha256').update(json).digest('hex');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
mkdirSync('snapshots', {recursive: true});
// Check retained archives before replacing any exported files.
for (const file of readdirSync('snapshots')) {
  const content = readFileSync(`snapshots/${file}`);
  if (!/^[0-9a-f]{64}\.json$/.test(file) || createHash('sha256').update(content).digest('hex') !== file.slice(0, -5)) {
    throw new Error(`Invalid immutable snapshot: ${file}`);
  }
}
if (existsSync('static/api/v1/snapshots')) {
  for (const file of readdirSync('static/api/v1/snapshots')) {
    if (!existsSync(`snapshots/${file}`) && file !== `${sha256}.json`) {
      throw new Error(`Unarchived generated snapshot: ${file}; retain its verified bytes in snapshots before publishing`);
    }
  }
}
writeFileSync(`snapshots/${sha256}.json`, json);
mkdirSync('.generated', {recursive: true});
writeFileSync('.generated/catalogue.json', json);
run({inputPath: '.generated/catalogue.json', outputDir: 'static'});
mkdirSync('static/api/v1/snapshots', {recursive: true});
for (const file of readdirSync('snapshots')) copyFileSync(`snapshots/${file}`, `static/api/v1/snapshots/${file}`);
writeFileSync('static/devices.json', json);
copyFileSync('cli/cccc/schema.json', 'static/api/v1/schema.json');
const dirty = !!execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {encoding: 'utf8'}).trim();
writeFileSync('static/api/v1/manifest.json', JSON.stringify({
  schema_version: 1,
  schema_url: '/api/v1/schema.json',
  source_revision: dirty ? null : revision,
  source_dirty: dirty,
  worktree_base_revision: revision,
  dataset_sha256: sha256,
  dataset_url: `/api/v1/snapshots/${sha256}.json`,
  research_checked_at: data.metadata.checked_at,
  records: data.devices.length,
}, null, 2) + '\n');
console.log(`Prepared ${data.devices.length} catalogue records; snapshot ${sha256.slice(0, 12)}`);
