import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {isAlias, isScalar, parseDocument, visit} from 'yaml';
import {validateDataset} from './export.ts';
import type {Dataset} from '../src/model.ts';

export function readYaml(path: string): unknown {
  const document = parseDocument(readFileSync(path, 'utf8'), {uniqueKeys: true, version: '1.2'});
  const diagnostics = [...document.errors, ...document.warnings];
  if (diagnostics.length) throw new Error(`${path}: ${diagnostics.map(e => e.message).join('; ')}`);
  visit(document, (_, node) => {
    if (isAlias(node) || node && typeof node === 'object' && 'anchor' in node && node.anchor) {
      throw new Error(`${path}: anchors and aliases are not part of the catalogue format`);
    }
    if (isScalar(node) && typeof node.value === 'number' &&
        (!Number.isFinite(node.value) || Number.isInteger(node.value) && !Number.isSafeInteger(node.value))) {
      throw new Error(`${path}: nonfinite or unsafe numbers must not enter the catalogue; use a quoted string for identifiers`);
    }
  });
  return document.toJS({maxAliasCount: 0});
}

export function loadCatalogue(directory = 'data'): Dataset {
  const deviceDirectory = join(directory, 'devices');
  const files = readdirSync(deviceDirectory).filter(file => /\.ya?ml$/.test(file)).sort();
  if (!files.length) throw new Error(`${deviceDirectory}: a catalogue must contain at least one device`);
  const devices = files.map(file => {
    const record = readYaml(join(deviceDirectory, file)) as Dataset['devices'][number];
    if (record?.id !== file.replace(/\.ya?ml$/, '')) throw new Error(`${file}: filename must match the device id`);
    return record;
  });
  const dataset = {
    metadata: readYaml(join(directory, 'metadata.yaml')),
    devices,
    suppliers: readYaml(join(directory, 'suppliers.yaml')),
    search_log: readYaml(join(directory, 'search-log.yaml')),
  };
  validateDataset(dataset);
  return dataset as Dataset;
}
