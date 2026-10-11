import {createHash} from 'node:crypto';
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, basename, extname} from 'node:path';
import {httpURL, parseYaml, validateData} from './catalogue.ts';
import {publicPricesSnapshot} from './prices.ts';
import type {Dataset} from '../model.ts';
import type {PriceSnapshot} from '../prices.ts';
import {VERSION} from '../version.ts';

export interface Provenance {
  [key: string]: unknown;
  source: string;
  source_revision: string | null;
  source_dirty: boolean | null;
  dataset_url: string | null;
  dataset_sha256: string | null;
  content_sha256: string | null;
}
export interface LoadedCatalogue {data: Dataset; provenance: Provenance}
export interface LoadOptions {fetcher?: typeof fetch}
export interface PriceLoadOptions extends LoadOptions {now?: number; historySafe?: boolean}

function sha256(bytes: Uint8Array | string): string {return createHash('sha256').update(bytes).digest('hex');}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]));
  return value;
}
async function pathKind(path: string): Promise<'directory' | 'file' | null> {
  try {const info = await stat(path); return info.isDirectory() ? 'directory' : info.isFile() ? 'file' : null;} catch (error) {
    if ((error as {code?: string}).code === 'ENOENT' || (error as {code?: string}).code === 'ENOTDIR') return null;
    throw error;
  }
}
async function fetchBytes(url: string, fetcher: typeof fetch): Promise<Uint8Array> {
  httpURL(url, 'Catalogue source');
  const response = await fetcher(url, {headers: {Accept: 'application/json', 'User-Agent': `cccc/${VERSION}`}, signal: AbortSignal.timeout(20000)});
  if (!response.ok) throw new Error(`Cannot read source: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
function json(bytes: Uint8Array): unknown {
  try {return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));}
  catch {throw new Error('Invalid UTF-8 JSON source');}
}
async function readYaml(path: string): Promise<unknown> {return parseYaml(await readFile(path, 'utf8'), path);}

export async function loadCatalogue(source: string, options: LoadOptions = {}): Promise<LoadedCatalogue> {
  const provenance: Provenance = {source, source_revision: null, source_dirty: null, dataset_url: null, dataset_sha256: null, content_sha256: null};
  const fetcher = options.fetcher ?? fetch;
  async function manifestData(manifestURL: string, value: unknown): Promise<unknown> {
    if (!value || typeof value !== 'object') throw new Error('Invalid catalogue manifest');
    const manifest = value as Record<string, unknown>;
    if (manifest.schema_version !== 1) throw new Error('Unsupported catalogue schema version');
    if (typeof manifest.dataset_url !== 'string' || typeof manifest.dataset_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.dataset_sha256)) throw new Error('Manifest requires a snapshot URL and SHA-256');
    const snapshot = new URL(manifest.dataset_url, manifestURL); httpURL(snapshot.href, 'Snapshot');
    if (snapshot.origin !== new URL(manifestURL).origin) throw new Error("Snapshot URL must use the catalogue's origin");
    const raw = await fetchBytes(snapshot.href, fetcher);
    if (sha256(raw) !== manifest.dataset_sha256) throw new Error("Snapshot does not match the manifest's SHA-256");
    if (manifest.source_revision != null && typeof manifest.source_revision !== 'string' || manifest.source_dirty != null && typeof manifest.source_dirty !== 'boolean') throw new Error('Invalid source provenance');
    Object.assign(provenance, {dataset_url: snapshot.href, dataset_sha256: manifest.dataset_sha256, source_revision: manifest.source_revision ?? null, source_dirty: manifest.source_dirty ?? null});
    return json(raw);
  }
  let data: unknown;
  const kind = await pathKind(source);
  if (kind === 'directory') {
    const directory = join(source, 'devices');
    if (await pathKind(directory) !== 'directory') throw new Error(`${directory}: required devices directory is missing`);
    const files = (await readdir(directory)).filter(file => /\.ya?ml$/.test(file)).sort();
    const devices = await Promise.all(files.map(async file => {
      const record = await readYaml(join(directory, file));
      if (!record || typeof record !== 'object' || (record as {id?: unknown}).id !== basename(file, extname(file))) throw new Error(`${file}: filename must match the device id`);
      return record;
    }));
    const [metadata, suppliers, search_log] = await Promise.all(['metadata.yaml', 'suppliers.yaml', 'search-log.yaml'].map(file => readYaml(join(source, file))));
    data = {metadata, devices, suppliers, search_log};
  } else if (kind === 'file') {
    const raw = await readFile(source); data = json(raw); provenance.dataset_sha256 = sha256(raw);
  } else if (/^https?:\/\//.test(source)) {
    const url = new URL(httpURL(source));
    if (url.pathname.endsWith('.json')) {
      const raw = await fetchBytes(url.href, fetcher), digest = /\/([a-f0-9]{64})\.json$/.exec(url.pathname)?.[1];
      if (digest && sha256(raw) !== digest) throw new Error('Snapshot does not match the SHA-256 in its filename');
      const payload = json(raw);
      if (payload && typeof payload === 'object' && 'devices' in payload) {data = payload; provenance.dataset_url = url.href; provenance.dataset_sha256 = sha256(raw);}
      else data = await manifestData(url.href, payload);
    } else {
      const manifestURL = `${source.replace(/\/$/, '')}/api/v1/manifest.json`;
      data = await manifestData(manifestURL, json(await fetchBytes(manifestURL, fetcher)));
    }
  } else throw new Error(`Catalogue source not found: ${source}`);
  const validated = validateData(data); provenance.content_sha256 = sha256(JSON.stringify(canonical(validated)));
  return {data: validated, provenance};
}
export async function loadPrices(source: string, knownIds: ReadonlySet<string>, options: PriceLoadOptions = {}): Promise<PriceSnapshot> {
  const raw = await pathKind(source) === 'file' ? await readFile(source) : await fetchBytes(source, options.fetcher ?? fetch);
  return publicPricesSnapshot(json(raw), knownIds, options.now ?? Date.now(), options.historySafe ?? false);
}
