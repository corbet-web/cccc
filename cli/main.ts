import {Command} from 'commander';
import {VERSION} from '../src/version.ts';
import {queryDevices, schemaValue, selectedDevices} from '../src/core/catalogue.ts';
import {loadCatalogue} from '../src/core/load.ts';
import type {Dataset} from '../src/model.ts';
import {serveCatalogue} from './mcp.ts';
import {readSkill, SKILL_NAMES} from './skills.ts';

const DEFAULT_SOURCE = 'https://cccc.corbet.ch';

function emit(value: unknown): void {process.stdout.write(JSON.stringify(value, null, 2) + '\n');}
function source(command: Command): Command {return command.option('--source <source>', 'Site URL, JSON snapshot, or repository data directory.', DEFAULT_SOURCE);}
function table(value: unknown): string {
  if (!Array.isArray(value) || !value.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    throw new Error('Table output requires a query returning device objects');
  }
  const fields = ['id', 'brand', 'model', 'research_status'];
  const rows = [['ID', 'Brand', 'Model', 'Research status'], ...value.map(row => fields.map(field => String(row[field] ?? '')))];
  const widths = fields.map((_, index) => Math.max(...rows.map(row => row[index].length)));
  return rows.map(row => row.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd()).join('\n') + '\n';
}
function csv(data: Dataset): string {
  const fields = ['id', 'brand', 'model', 'category', 'research_status'];
  const quote = (value: string): string => '"' + value.replaceAll('"', '""') + '"';
  const rows = [fields.concat('details_json'), ...data.devices.map(device => [
    ...fields.map(field => {const value = String(device[field] ?? ''); return /^[=+\-@]/.test(value) ? "'" + value : value;}),
    JSON.stringify(device),
  ])];
  return rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

/** Build the human/agent command interface without starting a process. */
export function createCLI(): Command {
  const program = new Command('cccc').description('Capture Card Comparison Catalogue. JSON output by default.').version(VERSION);
  source(program.command('list').description('Query original device records with local JMESPath.'))
    .option('--query <expression>', 'JMESPath expression over the device array.', '@').option('--table', 'Render a readable table.')
    .action(async options => {
      const {data} = await loadCatalogue(options.source);
      const result = queryDevices(data, options.query);
      if (options.table) process.stdout.write(table(result)); else emit(result);
    });
  source(program.command('show').description('Show every recorded field, offer and source.').argument('<device_id>'))
    .action(async (id: string, options) => {emit(selectedDevices((await loadCatalogue(options.source)).data, [id])[0]);});
  source(program.command('compare').description('Return selected complete devices in argument order.').argument('<device_ids...>'))
    .action(async (ids: string[], options) => {emit(selectedDevices((await loadCatalogue(options.source)).data, ids));});
  source(program.command('export').description('Export the full catalogue or CSV with lossless device JSON.'))
    .option('--format <format>', 'json or csv.', 'json').action(async options => {
      if (!['json', 'csv'].includes(options.format)) throw new Error('Format must be json or csv');
      const {data} = await loadCatalogue(options.source);
      if (options.format === 'csv') process.stdout.write(csv(data)); else emit(data);
    });
  program.command('schema').description('Print the contribution schema shared by all clients.').action(() => {emit(schemaValue());});
  source(program.command('validate').description('Validate syntax, schema, IDs, evidence, dates and price ranges.'))
    .action(async options => {
      const {data} = await loadCatalogue(options.source);
      emit({valid: true, devices: data.devices.length, suppliers: data.suppliers.length});
    });
  const skills = program.command('skills').description('Read the bundled provider-neutral AI skills.');
  skills.command('list').description('List bundled skill names.').action(() => {emit(SKILL_NAMES);});
  skills.command('show').description('Print one bundled SKILL.md.').argument('<name>').action(async (name: string) => {process.stdout.write(await readSkill(name));});
  source(program.command('mcp').description('Serve read-only catalogue tools and contribution drafts over MCP stdio.'))
    .option('--prices-source <source>', 'Optional public prices API URL or saved JSON snapshot.')
    .action(async options => {await serveCatalogue(options.source, options.pricesSource);});
  return program;
}

/** Run the CLI using a complete executable-style argument vector. */
export async function runCLI(argv: readonly string[] = process.argv): Promise<void> {await createCLI().parseAsync([...argv]);}

if (import.meta.main) {
  try {await runCLI();}
  catch (error) {console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;}
}
