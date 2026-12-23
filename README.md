# Pumpkin MC Market Action

A GitHub Action that publishes a Pumpkin plugin release (`.wasm`) to its
[Pumpkin Market](https://market.pumpkinmc.org) listing, and updates the listing
metadata and media through the Market API.

Written in plain JavaScript for Node 24 with **zero dependencies** (`fetch` and
`FormData` are built in), so there is nothing to install or build.

## Features

- Publish a new version: uploads the `.wasm` file with its version, release
  track (`stable`, `beta` or `alpha`) and release notes.
- Publish several plugins from a single step with a JSON `manifest-file`,
  with per-plugin validation, outputs and a step summary.
- Verify an optional Ed25519 publisher signature, trusted public key, plugin
  name and version before any Market request.
- Update listing metadata: display name, category, descriptions (per locale),
  keywords, source and video links, early-access flag and commands, from
  direct inputs or a JSON `metadata-file` (`patch` or `full` validation mode).
- Generate listing metadata from canonical plugin JSON and a README with the
  companion `generate-market-metadata` action.
- Smoke-test a built plugin on a real Pumpkin server with the companion
  `test-pumpkin-plugin` action before publishing.
- Update media: listing icon (`icon-file`) and screenshots (`screenshots`,
  add-only by default; `screenshots-mode: sync` is rejected because the Market
  API does not expose screenshot list/delete endpoints).
- `dry-run: true` validates local inputs and resolves the listing without
  sending any write request (`PUT`, `POST`, `PATCH`, `DELETE`).
- Publish, update metadata and update media in a single run, or each
  independently.
- Resolves the listing by numeric/public ID (`plugin-id`) or by exact name
  (`plugin-name`).
- **Idempotent**: if the listing already has the requested version, the upload
  is skipped, so retried release jobs are safe.
- `warn: true` turns missing credentials or listing into a warning and a
  `skipped` status instead of a failure.
- Step summary, outputs, bounded API responses and token redaction in error
  messages.

## Prerequisites

1. Create the plugin listing on [market.pumpkinmc.org](https://market.pumpkinmc.org)
   (the API publishes to an existing listing; it does not create one).
2. Generate a Market API token in your account settings with the
   `plugins:update` scope, plus `plugins:versions:upload` to publish releases
   and `plugins:media:upload` to update the icon and screenshots.
3. Store the token as a GitHub Actions secret, e.g. `PUMPKIN_MARKET_TOKEN`.

## Usage

```yaml
steps:
    - uses: actions/checkout@v4

    - name: Build the plugin
      run: cargo build --release --target wasm32-wasip2

    - name: Publish to Pumpkin Market
      uses: damienmillet/pumpkinmc-market-action@v1
      with:
          plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
          version: ${{ github.ref_name }} # or any version string, without a leading v
          wasm-file: target/wasm32-wasip2/release/my_plugin.wasm
          track: stable
          release-notes: |
              ## Changes
              - Fix plugin behavior
          api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

Pin the action to a full-length commit SHA or a version tag in real workflows.

### Read release notes from a file

Use `release-notes-file` to read release notes from a UTF-8 file instead of
inlining them in the workflow. The file must contain only the desired notes
(no automatic changelog section extraction). The direct `release-notes` input
wins when both are set. The file content is sent unchanged in the Market
version metadata.

```yaml
- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    version: 1.2.3
    wasm-file: dist/my-plugin.wasm
    release-notes-file: ${{ runner.temp }}/release-notes.md
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

Validation errors are raised for a missing file, an empty or whitespace-only
file, invalid UTF-8, or a file exceeding the 64 KiB size limit.

### Verify a signed release before publishing

Set `expected-public-key` to pin the trusted Ed25519 signer. The action checks
the signature, exact plugin name and version before any Market request. The
expected name defaults to `plugin-name`; set `expected-plugin-name` explicitly
when selecting the listing by `plugin-id`.

```yaml
- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    expected-plugin-name: MyPlugin
    expected-public-key: ${{ vars.PLUGIN_SIGNING_PUBLIC_KEY }}
    version: 1.2.3
    wasm-file: dist/my-plugin-signed.wasm
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

The root action uploads the exact bytes it receives. For the flow where the
GitHub release keeps the publisher-signed artifact and Market receives a clean
component for dynamic signing, use the companion
[`verify-pumpkin-plugin`](actions/verify-pumpkin-plugin/README.md) action with
`market-output-file`, then pass that output to the root action. The companion
[`sign-pumpkin-plugin`](actions/sign-pumpkin-plugin/README.md) action creates
the signed artifact and refreshes an adjacent checksum.

### Publish several plugins with a manifest

Set `manifest-file` to a JSON file describing every plugin to release. Each
entry supports the same fields as the single-plugin inputs (`plugin-id` or
`plugin-name`, `version`, `wasm-file`, `track`, `release-notes`,
`expected-public-key`, `expected-plugin-name`, `metadata`, `icon-file`,
`screenshots`, `update-mode`). The manifest is either a JSON array of entries
or an object with a `plugins` array.

```yaml
- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    manifest-file: .github/market-manifest.json
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
    fail-fast: false
```

```json
[
  {
    "plugin-id": "123",
    "version": "1.2.3",
    "wasm-file": "dist/plugin-a.wasm",
    "track": "stable",
    "release-notes": "## Changes\n- Fix plugin behavior",
    "metadata": { "category": "tools" }
  },
  {
    "plugin-name": "PluginB",
    "version": "2.0.0",
    "wasm-file": "dist/plugin-b.wasm",
    "track": "beta",
    "icon-file": "assets/plugin-b-icon.png",
    "screenshots": ["assets/plugin-b-1.png", "assets/plugin-b-2.png"]
  }
]
```

The entire manifest and all local files are validated **before any remote
write**: duplicate listing selectors, conflicting `plugin-id`/`plugin-name`,
missing WASM/icon/screenshot files, invalid tracks and invalid metadata all
fail the step before the first API call.

Entries are processed sequentially. Remote publication is **not atomic**: an
entry that already succeeded stays published even if a later entry fails.

- `fail-fast: true` (default) stops on the first failed entry; remaining
  entries are reported as `skipped`.
- `fail-fast: false` processes every entry and reports each result
  individually; the step fails at the end if any entry failed.

Per-entry outputs are prefixed with the entry index: `plugin-0-status`,
`plugin-0-listing-id`, `plugin-0-listing-name`, `plugin-0-published-version`,
`plugin-0-error`, and so on. Aggregate outputs (`manifest-total`,
`manifest-succeeded`, `manifest-skipped`, `manifest-failed`,
`manifest-results`) and a step summary table report the outcome of every
entry. When `manifest-file` is not set, single-plugin inputs work exactly as
before.

### Smoke-test on a real Pumpkin server

The companion [`test-pumpkin-plugin`](actions/test-pumpkin-plugin/README.md)
action loads a built plugin on a real Pumpkin server in a temporary directory
before publishing. It downloads a pinned Pumpkin release (SHA-256 verified),
starts the server on loopback-only free ports, waits for a configurable
readiness log, optionally runs console commands, fails on unexpected errors,
and always stops the server and cleans up.

```yaml
- name: Smoke-test on a real Pumpkin server
  uses: damienmillet/pumpkinmc-market-action/actions/test-pumpkin-plugin@v1
  with:
    wasm-file: target/wasm32-wasip2/release/my_plugin.wasm
    commands: |
      list
      plugins

- name: Publish to Pumpkin Market
  uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    version: ${{ github.ref_name }}
    wasm-file: target/wasm32-wasip2/release/my_plugin.wasm
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

The action reuses the build artifact; it does not rebuild the plugin. See the
[action README](actions/test-pumpkin-plugin/README.md) for the tested
Pumpkin/API/WASI combination and all configuration options.

### Update listing metadata only

```yaml
steps:
    - name: Update the Market listing
      uses: damienmillet/pumpkinmc-market-action@v1
      with:
          plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
          category: tools
          description: |
              A useful administration plugin.
          keywords: admin, tools
          commands: |
              [
                {"name": "myplugin", "aliases": ["mp"], "permission": "myplugin.admin"}
              ]
          api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

Metadata can also come from a JSON file (`metadata-file`), combined with the
direct inputs above (direct inputs win). `update-mode: full` requires every
metadata field (`name`, `category`, `sourceLink`, `youtubeVideoUrl`,
`keywords`, `translatedDescriptions`, `isEarlyAccess`, `commands`); the default
`patch` mode updates only the provided fields. Publishing a release and
updating metadata can be combined in one step: the action then performs the
upload first, then the metadata update.

### Generate metadata from plugin information

The companion [`generate-market-metadata`](actions/generate-market-metadata/README.md)
action builds a deterministic `metadata-file` from canonical plugin JSON and an
optional README. It generates localized descriptions and commands, removes
generated documentation and `Installation`/`Commands` sections, and rewrites
relative README links to the release tag.

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/generate-market-metadata@v1
  id: metadata
  with:
    plugin-info-file: .github/plugin-info.json
    readme-file: README.md
    repository-url: https://github.com/${{ github.repository }}
    release-tag: ${{ github.ref_name }}
    output-file: ${{ runner.temp }}/market-metadata.json

- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    metadata-file: ${{ steps.metadata.outputs.metadata-file }}
    description: An optional explicit override
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

Direct inputs such as `description`, `display-name`, and `commands` override
the generated values. Existing manually authored `metadata-file` workflows are
unchanged.

### Update media

```yaml
steps:
    - name: Update the Market listing media
      uses: damienmillet/pumpkinmc-market-action@v1
      with:
          plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
          icon-file: assets/icon.png
          screenshots: |
              assets/screenshot-1.png
              assets/screenshot-2.png
          api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

The icon is sent as `preview_image` together with the metadata update (or on
its own when no metadata input is set). Screenshots are **added** to the
listing (`POST /api/plugins/{id}/screenshots`); existing screenshots are never
removed. Supported image formats: png, jpg, jpeg, webp, gif. All operations
(publish, metadata, icon, screenshots) can be combined in a single step.

### Dry-run validation

Set `dry-run: true` to validate local inputs (files, metadata, signature,
image formats) and resolve the listing, without sending any write request.
The action reports which operations would have been performed and sets the
`status` output to `success`. Permissions that cannot be verified without a
write (for example, whether the token can actually upload) are not checked.

```yaml
- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    version: 1.2.3
    wasm-file: dist/my-plugin.wasm
    dry-run: true
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

### Screenshot synchronization (not yet supported)

`screenshots-mode` accepts `add` (the default) or `sync`. The Market API does
not currently expose endpoints to list or delete existing screenshots, so
`screenshots-mode: sync` fails with an explicit error instead of silently
doing nothing. Use the default `add` mode to append screenshots.

## Recoverable release workflow templates

This repository provides two workflow templates that implement a recoverable,
idempotent release pipeline for Pumpkin plugins. Copy them into your plugin
repository and adapt the marked sections.

### `publish-release.yml` — reusable publish workflow

A `workflow_call` workflow that publishes a plugin release from a tag. It:

- Verifies the tag points to the expected commit **before any write** (fails fast on mismatch).
- Detects partial `.wasm` / `.sha256` asset pairs and immutable releases, with actionable errors.
- Reuses existing release assets instead of rebuilding when already present.
- Downloads existing assets or builds from source when assets are missing.
- Publishes to Pumpkin Market idempotently (skips when the listing already has the version).
- Preserves diagnostic artifacts on failure for post-mortem analysis.

See [`.github/workflows/publish-release.yml`](.github/workflows/publish-release.yml)
for the full template. Adapt the **BUILD SECTION** placeholder with your
plugin's build command and pin the action references to a full-length commit
SHA or version tag.

### `recover-release.yml` — manual recovery workflow

A `workflow_dispatch` workflow that finishes an incomplete release from an
existing tag. It:

- Requires running from the default branch.
- Serializes concurrent recovery runs per tag (`release-recovery-<tag>` concurrency group).
- Delegates all safety checks to `publish-release.yml`.

Use it when a release run failed after tagging, a GitHub release is missing
assets, or the Market publication did not complete. See
[`.github/workflows/recover-release.yml`](.github/workflows/recover-release.yml).

### Setup

1. Copy both workflow files into your plugin repository's `.github/workflows/`.
2. In `publish-release.yml`, replace the **BUILD SECTION** placeholder with
   your build command (e.g. `cargo build --release --target wasm32-wasip2`).
3. Pin `damienmillet/pumpkinmc-market-action@v1` to a full-length commit SHA
   or version tag in both workflows.
4. Add the `PUMPKIN_MARKET_TOKEN` secret (and optionally `PLUGIN_SIGNING_KEY`
   for signed releases) to your repository.
5. Call `publish-release.yml` from your release orchestration workflow, or
   dispatch `recover-release.yml` manually from the Actions tab.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `manifest-file` | No |  | Path to a JSON manifest for multi-plugin releases; when set, all other per-plugin inputs are ignored except api-token, api-url, warn and fail-fast |
| `fail-fast` | No | true | In manifest mode, stop on the first failed entry (true) or process all entries and report every result (false) |
| `plugin-id` | No |  | Numeric database ID or public ID of the Market listing; set this or plugin-name, but not both |
| `plugin-name` | No |  | Exact listing name; set this or plugin-id, but not both |
| `version` | No |  | Plugin version to publish, without a leading v; set together with wasm-file |
| `wasm-file` | No |  | Path to the plugin .wasm file; set together with version |
| `expected-public-key` | No |  | Trusted Ed25519 public key used to verify the signed WASM before any Market request |
| `expected-plugin-name` | No |  | Expected signed plugin name; defaults to plugin-name and is required with plugin-id when verifying |
| `track` | No | `stable` | Release track (stable, beta or alpha) |
| `release-notes` | No | "" | Release notes to include in Market version metadata; overrides release-notes-file when both are set |
| `release-notes-file` | No |  | Path to a UTF-8 file containing the release notes (used when release-notes is empty); the file must contain only the desired notes |
| `metadata-file` | No |  | Path to a JSON object containing listing metadata; combined with direct inputs if needed |
| `display-name` | No |  | Listing display name (metadata field name) |
| `description` | No |  | Default en-US listing description; overrides that locale in translated-descriptions |
| `category` | No |  | Listing category |
| `source-link` | No |  | Listing source URL |
| `youtube-video-url` | No |  | Listing YouTube video URL |
| `keywords` | No |  | Comma-separated listing search keywords |
| `translated-descriptions` | No |  | JSON object mapping locale codes to listing descriptions |
| `is-early-access` | No |  | Whether the listing is marked as early access (true or false) |
| `commands` | No |  | JSON array of listing commands with names, optional aliases and permissions, localized descriptions, display order, and IDs |
| `update-mode` | No | `patch` | Metadata validation mode, patch or full; full requires all listing metadata fields |
| `icon-file` | No |  | Path to the listing icon image (png, jpg, webp or gif); sent as preview_image with the metadata update |
| `screenshots` | No |  | Newline-separated list of screenshot image paths to add to the listing (png, jpg, webp or gif) |
| `screenshots-mode` | No | `add` | Screenshot update mode, add or sync; sync is not yet supported by the Market API and fails explicitly |
| `dry-run` | No | false | Validate inputs and resolve the listing without performing any write requests (PUT, POST, PATCH, DELETE) |
| `api-token` | No |  | Market API token with plugins:update scope (plus plugins:versions:upload to publish, plugins:media:upload for media); required unless warn is true |
| `api-url` | No | `https://market.pumpkinmc.org` | Pumpkin Market base URL; must use https |
| `warn` | No | false | Warn instead of failing when credentials or the Market listing are unavailable |

At least one operation is required: `version` + `wasm-file` to publish a
release, or at least one metadata, `icon-file` or `screenshots` input.

## Outputs

| Output | Description |
| --- | --- |
| `listing-id` | Resolved numeric Market database ID |
| `listing-name` | Canonical Market listing name |
| `status` | Operation result (success, skipped or failure) |
| `published-version` | Version successfully published to the listing |
| `verified-public-key` | Verified Ed25519 public key when expected-public-key is set |
| `verified-issued-at` | Signing timestamp from the verified metadata |
| `wasm-sha256` | SHA-256 digest of the verified input bytes |
| `manifest-total` | In manifest mode, total number of entries processed |
| `manifest-succeeded` | In manifest mode, number of entries that succeeded |
| `manifest-skipped` | In manifest mode, number of entries that were skipped |
| `manifest-failed` | In manifest mode, number of entries that failed |
| `manifest-results` | In manifest mode, JSON array with the per-entry result (name, status, listingId, listingName, publishedVersion, message) |

## Market API endpoints used

The public REST API is documented at
[market.pumpkinmc.org/api/docs](https://market.pumpkinmc.org/api/docs/) but
only covers read endpoints. The write endpoints below are derived from the
official [Market-Frontend](https://github.com/Pumpkin-MC/Market-Frontend) code
and from probing the API:

- `GET /api/v1/rest/plugins/{id}` — resolve a listing by ID (404 when absent).
- `GET /api/v1/rest/plugins?q={name}&limit=20&page={n}` — fuzzy search, paged
  until an exact case-insensitive name match is found (up to 10 pages).
- `PUT /api/plugins/{id}` — multipart update, authenticated with
  `Authorization: Bearer <token>`:
  - release publication: a `wasm` file part (`application/wasm`) and a
    `metadata` JSON part (`{version, track, releaseNotes}`);
  - metadata update: a `metadata` JSON part only (listing fields such as
    `name`, `category`, `translatedDescriptions`, `commands`…);
  - icon update: a `preview_image` file part, alone or with `metadata`.
- `POST /api/plugins/{id}/screenshots` — multipart with one `screenshots`
  file part per image (add-only).

### Verified API contract and limitations

- The public `ExternalPluginMetadata` schema exposed by
  `GET /api/v1/rest/plugins/{id}` does **not** include screenshots, commands,
  or description fields. Readback assertions are therefore limited to the
  fields the API actually returns (`id`, `name`, `category`, `version`, …).
- No documented endpoint lists or deletes existing screenshots.
  `screenshots-mode: sync` is rejected with an explicit error rather than
  pretending to synchronize.
- The API does not document which token scope is required for metadata-only
  updates; the action requests `plugins:update` and surface API errors
  verbatim (with the token redacted).

## Roadmap

- [x] Publish a release (`.wasm`, version, track, release notes)
- [x] Publish several plugins from a single step with a JSON manifest
- [x] Sign and verify Pumpkin plugins with pinned Ed25519 public keys
- [x] Smoke-test a built plugin on a real Pumpkin server before publishing
- [x] Update listing metadata (category, descriptions, keywords, commands…)
- [x] Generate listing metadata from plugin information and README files
- [x] Media: listing icon and screenshots (add-only)
- [x] Dry-run validation mode (no write requests)
- [ ] Screenshot synchronization (`screenshots-mode: sync`) — blocked: the
  Market API does not expose screenshot list/delete endpoints
- [x] Recoverable release workflow templates (publish + manual recovery)

## Development

Requires Node 22+ (the action itself runs on Node 24). No dependencies to
install.

```sh
node --test tests/*.test.mjs
```

Tests use a mock Market server on `127.0.0.1` and run the real entrypoint in a
child process; no network access is needed.

### Repository scripts

```sh
# Generate README input/output tables from action.yml files
node scripts/generate-readme-tables.mjs

# Check that generated README tables are not stale (used in CI)
node scripts/generate-readme-tables.mjs --check

# Validate release-please config, manifest, and version.txt consistency
node scripts/check-release-config.mjs
```

## CI checks

The CI workflow (`.github/workflows/test.yml`) runs these jobs on every push
to `main` and every pull request:

| Job | What it checks |
| --- | --- |
| `actionlint` | Validates all workflow YAML files with [actionlint](https://github.com/rhysd/actionlint). Invalid workflow syntax fails CI. |
| `test` | Runs the full test suite with `node --test tests/*.test.mjs`. |
| `readme-tables` | Regenerates README input/output tables from `action.yml` and fails if the committed tables are stale. |
| `release-config` | Validates that `release-please-config.json`, `.release-please-manifest.json`, and `version.txt` are consistent. |
| `external-consumer` | Exercises the action through its public GitHub Actions interface on Ubuntu, macOS, and Windows runners, verifying it executes correctly outside the repository context. |

All third-party actions in workflows are pinned to full-length commit SHAs
with version comments (e.g. `actions/checkout@11d5960… # v4`).

## Releases

Releases are automated with [Release Please](https://github.com/googleapis/release-please)
and [Conventional Commits](https://www.conventionalcommits.org/): merging
commits into `main` opens a release PR that bumps `version.txt` and
[CHANGELOG](CHANGELOG.md); merging that PR creates the GitHub Release and an
immutable `vX.Y.Z` tag. See [CHANGELOG](CHANGELOG.md) for the release notes.

### Release PR CI behavior

Release Please uses the default `GITHUB_TOKEN` to open and update release PRs.
Workflows triggered by `GITHUB_TOKEN` do **not** start new workflow runs by
design (to prevent recursive workflow triggers). This means:

- The release PR created by Release Please does **not** trigger the CI
  workflow automatically.
- The commits being released have already passed CI on `main` before the
  release PR was created, so this is safe.
- The release PR only contains version bumps and changelog updates generated
  by Release Please — no source code changes.

If you need CI to run on release PRs, use a GitHub App token or a personal
access token instead of `GITHUB_TOKEN` in the Release Please workflow.

### Major version tag strategy

The moving major tag (`v1`) is **not** managed by Release Please and is
**never updated automatically**. Release Please only creates immutable
`vX.Y.Z` tags.

Consumers should pin to one of:

- **Exact version tags** (recommended): `damienmillet/pumpkinmc-market-action@v1.0.0`
- **Full-length commit SHAs** (most secure): `damienmillet/pumpkinmc-market-action@<sha>`

The `v1` tag exists for convenience but may point to any v1.x.y release. It is
updated manually when a new major version is released. Do not rely on it for
reproducible builds.

## License

[MIT](LICENSE)
