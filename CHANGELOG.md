# Changelog

All notable changes to this project are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-23

First stable release of the action.

### Added

- Publish a plugin release to an existing Pumpkin Market listing: `.wasm`
  upload with version, release track (`stable`, `beta`, `alpha`) and release
  notes, through `PUT /api/plugins/{id}`.
- Listing resolution by numeric/public ID (`plugin-id`) or exact name
  (`plugin-name`).
- Idempotent publish: the upload is skipped when the listing already has the
  requested version, so retried release jobs are safe.
- Listing metadata updates: display name, category, localized descriptions,
  keywords, source and video links, early-access flag and commands, from
  direct inputs or a JSON `metadata-file`, in `patch` or `full` validation
  mode.
- Media updates: listing icon (`icon-file`, sent as `preview_image`) and
  screenshots (`screenshots`, add-only).
- Publish, metadata and media updates can be combined in a single run, or used
  independently.
- `warn` mode, step summaries, outputs, bounded API responses and token
  redaction in error messages.
- Zero-dependency Node 24 implementation with unit and end-to-end tests
  (59 tests) running in CI.

[1.0.0]: https://github.com/damienmillet/pumpkinmc-market-action/releases/tag/v1.0.0
