# Contributing

Use your existing GitLab identity to fork [corbet-web/cccc](https://gitlab.com/corbet-web/cccc), edit files and submit a merge request there. The canonical repository is [corbet-web/cccc on Forgejo](https://git.corbet.ch/corbet-web/cccc). You do not need an account on the catalogue website. Maintainers review external requests and preserve author commits when incorporating them; mirrors do not automatically merge contributions.

## Correct or add a device

1. Find the exact device/revision in `data/devices/`. Edit its YAML file; for a new record, copy a similar existing record and change every value that differs or is unknown. The filename must equal its unique `id`.
2. Record URLs in `sources`, then reference those URLs from modes, offers and chipset/HDCP claims. Include observation dates and variant, OS, app or firmware conditions where known; a limit that applies to one capture mode belongs in that mode's `conditions` text. List the device's video inputs in `specs.input_interfaces`, and give each mode an `input` when the device has more than one. Describe the claim in your own words rather than copying a whole vendor page.
3. Preserve unknowns using `null` or omission. Do not invent dimensions, frame rates, prices, encoding paths or defaults. A product's independent maxima do not establish simultaneous capture. A successful observation belongs to its exact device, revision, input and recording path.
4. Run `deno task cli validate --source data`. For code/filter changes, run `deno task verify` as well. Explain the changed evidence in the request. If you cannot run checks, say so; the maintainer must validate before publication.

Use spaces, readable named fields and ordinary lists. Quote text, dates and identifiers. Do not use duplicate keys, YAML anchors/aliases, custom tags or includes. Extra research fields are preserved; required fields and known structured values follow `cccc schema`. The schema intentionally allows new descriptive fields rather than deleting useful evidence.

Edit YAML, not generated JSON/CSV/SQLite. Maintainers generate new `snapshots/<sha256>.json` archives during publication, retain all previously published archives, commit inputs and the archive, then rebuild from a clean commit. Git blame shows who supplied each line; sources establish where the assertion originated.

## Contributor agreement

Every external contribution must include this exact affirmation in its pull/merge request description:

> I have read and agree to version 1.0 of the Individual Contributor License
> Agreement at
> https://github.com/corbet-web/.github/blob/cla-v1.0/CLA.md.

That immutable agreement is incorporated here. The request record, including identity, affirmation, timestamp and contribution, is the acceptance record. Maintainers must retain it and must not merge without the affirmation. Contributors retain copyright. Identify the source and license of third-party material, omit secrets/personal data, and obtain employer permission when necessary.
