# Third-party software

The browser uses `@corbet-labs/ccht` 0.2.10, licensed
`LGPL-3.0-only WITH LGPL-3.0-linking-exception`. Its Wasm, browser components and
conversation reducer are used without modification. Complete package source,
build instructions and notices are included in the [published package](https://registry.npmjs.org/@corbet-labs/ccht/-/ccht-0.2.10.tgz).
Upstream source is [corbet-foss/ccht](https://git.corbet.ch/corbet-foss/ccht).

The site serves the unmodified license and upstream dependency notices under
`/third-party/ccht/`. The application's FSL license does not replace those terms.

Other browser dependencies include Svelte/SvelteKit, AI SDK, marked and DOMPurify;
each retains its package license. The Python CLI depends on the official MCP
SDK, Typer, JMESPath, ruamel.yaml and jsonschema. Dependency installation does not
relicense them under the application's FSL license.
