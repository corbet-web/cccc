// Re-serialize YAML in the repository's file style (double-quoted keys/strings, no wrapping).
import {stringify} from 'npm:yaml@2.9.1';
export const styled = (value: unknown) => stringify(value, {defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'QUOTE_DOUBLE', lineWidth: 0, minContentWidth: 0});
