# Changelog

All notable changes to this project are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0](https://github.com/damienmillet/pumpkinmc-market-action/compare/v1.0.0...v1.1.0) (2026-12-23)


### Features

* add dry-run validation and screenshots-mode input ([#23](https://github.com/damienmillet/pumpkinmc-market-action/issues/23)) ([d1ebaf6](https://github.com/damienmillet/pumpkinmc-market-action/commit/d1ebaf6c24d1b6f32db45e2942e81afce0547dbd))
* add Market metadata generator ([#19](https://github.com/damienmillet/pumpkinmc-market-action/issues/19)) ([4b6fa2e](https://github.com/damienmillet/pumpkinmc-market-action/commit/4b6fa2e6221efefd5bbe66452e7bb0372e62eb3e))
* add multi-plugin release manifest support ([#25](https://github.com/damienmillet/pumpkinmc-market-action/issues/25)) ([cfc99dd](https://github.com/damienmillet/pumpkinmc-market-action/commit/cfc99dd31826cd261495e771cdbd4a656fd5168c)), refs [#17](https://github.com/damienmillet/pumpkinmc-market-action/issues/17)
* add Pumpkin plugin signing and verification ([#20](https://github.com/damienmillet/pumpkinmc-market-action/issues/20)) ([b496a8c](https://github.com/damienmillet/pumpkinmc-market-action/commit/b496a8cacd808e3c83a7a6bb50997875c4abd885))
* add recoverable release workflow templates ([#27](https://github.com/damienmillet/pumpkinmc-market-action/issues/27)) ([a7646c5](https://github.com/damienmillet/pumpkinmc-market-action/commit/a7646c5841bc1a98f38e0d1819e0c900d9ff10c3)), refs [#14](https://github.com/damienmillet/pumpkinmc-market-action/issues/14)
* add release-notes-file input for file-based release notes ([#22](https://github.com/damienmillet/pumpkinmc-market-action/issues/22)) ([3c2eb4d](https://github.com/damienmillet/pumpkinmc-market-action/commit/3c2eb4dc40d8171eb183cbdd6e28670fbcf1bdae))
* add test-pumpkin-plugin smoke-test action ([#26](https://github.com/damienmillet/pumpkinmc-market-action/issues/26)) ([8501026](https://github.com/damienmillet/pumpkinmc-market-action/commit/85010261fc84308785ba5e2d5cf2e0bcbbfb5dd7)), refs [#15](https://github.com/damienmillet/pumpkinmc-market-action/issues/15)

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
