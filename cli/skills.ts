import {readFile} from 'node:fs/promises';

/** Canonical skills distributed alongside the JSR module; no checkout is needed. */
export const SKILL_NAMES: readonly string[] = ['cccc-contribute', 'cccc-query'];

/** Read a bundled skill from a local module or its registry asset URL. */
export async function readSkill(name: string): Promise<string> {
  if (!SKILL_NAMES.includes(name)) throw new Error(`Unknown skill: ${name}`);
  const url = new URL(`../skills/${name}/SKILL.md`, import.meta.url);
  if (url.protocol === 'file:') return await readFile(url, 'utf8');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot read bundled skill: HTTP ${response.status}`);
  return await response.text();
}
