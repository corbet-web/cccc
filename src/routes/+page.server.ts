import {loadCatalogue} from '../../scripts/catalogue.ts';

export function load() {
  return {catalogue: loadCatalogue()};
}
