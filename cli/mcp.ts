import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import type {Dataset} from '../src/model.ts';
import type {Provenance} from '../src/core/load.ts';
import {loadCatalogue, loadPrices} from '../src/core/load.ts';
import {createCatalogueTools} from '../src/core/tools.ts';
import {VERSION} from '../src/version.ts';

/** Construct an official SDK server around the shared browser-safe tool registry. */
export function createMcpServer(data: Dataset, provenance: Provenance, pricesSource?: string): McpServer {
  const server = new McpServer({name: 'cccc', version: VERSION}, {instructions:
    'Capture hardware evidence catalogue. Cite source URLs, observation dates and provenance. Unknown is not unsupported; claims are not measurements. Keep all capture constraints in one mode and price constraints in one offer. Historical prices are not live inventory. Price origins do not establish freshness. Contribution tools only draft and validate; submission uses Git.'});
  const tools = createCatalogueTools(data, provenance, {
    pricesSource, historySafe: true,
    ...(pricesSource ? {readPrices: () => loadPrices(pricesSource, new Set(data.devices.map(device => device.id)))} : {}),
  });
  for (const tool of tools) {
    server.registerTool(tool.name, {description: tool.description, inputSchema: tool.inputSchema,
      annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true,
        openWorldHint: tool.name === 'get_prices' && pricesSource !== undefined}}, async input => {
      try {
        const value = await tool.execute(input);
        return {structuredContent: value, content: [{type: 'text', text: JSON.stringify(value, null, 2)}]};
      } catch (error) {
        return {isError: true, content: [{type: 'text', text: error instanceof Error ? error.message : String(error)}]};
      }
    });
  }
  return server;
}

/** Serve one validated catalogue revision over stdio, with no listening port. */
export async function serveCatalogue(source: string, pricesSource?: string): Promise<void> {
  const {data, provenance} = await loadCatalogue(source);
  serveStdio(() => createMcpServer(data, provenance, pricesSource), {onerror: error => console.error(error.message)});
}
