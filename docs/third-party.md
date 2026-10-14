# Third-party software

The browser uses `@corbet-labs/ccht` 0.3.2, licensed
`LGPL-3.0-only WITH LGPL-3.0-linking-exception`. Its browser agent, providers and Svelte components
(assistant panel, accounts button and panel) are used without modification. Complete package source,
build instructions and notices are included in the [published package](https://registry.npmjs.org/@corbet-labs/ccht/-/ccht-0.3.2.tgz).
Upstream source is [corbet-foss/ccht](https://git.corbet.ch/corbet-foss/ccht).

The site serves the unmodified license and upstream dependency notices under
`/third-party/ccht/`. The application's FSL license does not replace those terms.

Other browser dependencies include Svelte/SvelteKit, AI SDK, marked and DOMPurify;
each retains its package license. The TypeScript CLI and shared
core depend on the official MCP SDK, Commander, JMESPath, YAML, Ajv, Zod and diff. Dependency installation does not
relicense them under the application's FSL license.
