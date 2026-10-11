# Changelog

## 0.3.0

- Move the CLI, MCP server and build to TypeScript/Deno; publish `@corbet-labs/cccc` on JSR with the `cccc` command.
- Share validation, queries, contribution drafts and AI tool definitions between the browser, CLI and MCP.
- Preserve all catalogue records and historical offers; verify immutable remote snapshots before use.
- Bundle portable query/contribution skills and exclude restricted or expiring prices from persistent chat history.
- Remove the Python package and duplicate validator. Price hosting and OpenCode browser transport remain pending; CI/CD is unchanged.

## 0.2.0

- Package the Python CLI with stdio MCP, catalogue provenance, contribution drafts and bundled query/contribution skills.
- Add a separate price-observation store and API contract, including availability, affiliate links and source-specific publication permissions.
- Add browser ccht integration, local history and catalogue tools. OpenCode Free transport remains pending because the upstream endpoint blocks direct browser requests.
- Compact the catalogue interface and improve narrow-screen controls. Production price storage and merchant collectors remain unconfigured.

## 0.1.0

- Introduce the Git YAML catalogue, Svelte explorer, comparison filters and Python CLI.
- Publish validated JSON, CSV and SQLite exports with immutable snapshots.
