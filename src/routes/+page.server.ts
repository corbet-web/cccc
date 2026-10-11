import {loadCatalogue} from '../core/load.ts';

export async function load() {
  return {catalogue: (await loadCatalogue('data')).data};
}
