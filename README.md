# Pumpkin MC Market Action

A GitHub Action that publishes a Pumpkin plugin release (`.wasm`) to its
[Pumpkin Market](https://market.pumpkinmc.org) listing, and updates the listing
metadata and media through the Market API.

Written in plain JavaScript for Node 24 with **zero dependencies** (`fetch` and
`FormData` are built in), so there is nothing to install or build.

## Features

- Publish a new version: uploads the `.wasm` file with its version, release
  track (`stable`, `beta` or `alpha`) and release notes.
- Verify an optional Ed25519 publisher signature, trusted public key, plugin
  name and version before any Market request.
- Update listing metadata: display name, category, descriptions (per locale),
  keywords, source and video links, early-access flag and commands, from
  direct inputs or a JSON `metadata-file` (`patch` or `full` validation mode).
- Generate listing metadata from canonical plugin JSON and a README with the
  companion `generate-market-metadata` action.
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

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `plugin-id` | No | | Numeric database ID or public ID of the listing; set this or `plugin-name`, but not both |
| `plugin-name` | No | | Exact listing name; set this or `plugin-id`, but not both |
| `version` | No | | Plugin version to publish, without a leading `v`; set together with `wasm-file` |
| `wasm-file` | No | | Path to the plugin `.wasm` file; set together with `version` |
| `expected-public-key` | No | | Trusted Ed25519 public key used to verify the signed WASM before any Market request |
| `expected-plugin-name` | No | | Expected signed plugin name; defaults to `plugin-name` and is required with `plugin-id` when verifying |
| `track` | No | `stable` | Release track: `stable`, `beta` or `alpha` |
| `release-notes` | No | `""` | Release notes included in the Market version metadata |
| `metadata-file` | No | | Path to a JSON object containing listing metadata; combined with direct inputs if needed |
| `display-name` | No | | Listing display name (metadata field `name`) |
| `description` | No | | Default en-US listing description; overrides that locale in `translated-descriptions` |
| `category` | No | | Listing category |
| `source-link` | No | | Listing source URL |
| `youtube-video-url` | No | | Listing YouTube video URL |
| `keywords` | No | | Comma-separated listing search keywords |
| `translated-descriptions` | No | | JSON object mapping locale codes to listing descriptions |
| `is-early-access` | No | | Whether the listing is marked as early access (`true` or `false`) |
| `commands` | No | | JSON array of listing commands (name, optional aliases, permission, localized descriptions, display order, IDs) |
| `update-mode` | No | `patch` | Metadata validation mode: `patch` or `full` (all fields required) |
| `icon-file` | No | | Path to the listing icon image (png, jpg, webp or gif); sent as `preview_image` with the metadata update |
| `screenshots` | No | | Newline-separated list of screenshot image paths to add to the listing (png, jpg, webp or gif) |
| `screenshots-mode` | No | `add` | Screenshot update mode: `add` appends without removing existing screenshots; `sync` fails explicitly because the Market API does not expose screenshot list/delete endpoints |
| `dry-run` | No | `false` | Validate inputs and resolve the listing without sending any write request (`PUT`, `POST`, `PATCH`, `DELETE`) |
| `api-token` | No | | Market API token (`plugins:update`, plus `plugins:versions:upload` to publish and `plugins:media:upload` for media); required unless `warn` is `true` |
| `api-url` | No | `https://market.pumpkinmc.org` | Market base URL; must use `https` (plain HTTP allowed on loopback for tests) |
| `warn` | No | `false` | Warn and skip instead of failing when the token or listing is unavailable |

At least one operation is required: `version` + `wasm-file` to publish a
release, or at least one metadata, `icon-file` or `screenshots` input.

## Outputs

| Output | Description |
| --- | --- |
| `listing-id` | Resolved numeric Market database ID |
| `listing-name` | Canonical Market listing name |
| `status` | Operation result: `success` or `skipped` |
| `published-version` | Version successfully published to the listing |
| `verified-public-key` | Verified Ed25519 public key when `expected-public-key` is set |
| `verified-issued-at` | Signing timestamp from the verified metadata |
| `wasm-sha256` | SHA-256 digest of the verified input bytes |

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
- [x] Sign and verify Pumpkin plugins with pinned Ed25519 public keys
- [x] Update listing metadata (category, descriptions, keywords, commands…)
- [x] Generate listing metadata from plugin information and README files
- [x] Media: listing icon and screenshots (add-only)
- [x] Dry-run validation mode (no write requests)
- [ ] Screenshot synchronization (`screenshots-mode: sync`) — blocked: the
  Market API does not expose screenshot list/delete endpoints

## Development

Requires Node 22+ (the action itself runs on Node 24). No dependencies to
install.

```sh
node --test tests/*.test.mjs
```

Tests use a mock Market server on `127.0.0.1` and run the real entrypoint in a
child process; no network access is needed.

## Releases

Releases are automated with [Release Please](https://github.com/googleapis/release-please)
and [Conventional Commits](https://www.conventionalcommits.org/): merging
commits into `main` opens a release PR that bumps `version.txt` and
[CHANGELOG](CHANGELOG.md); merging that PR creates the GitHub Release and an
immutable `vX.Y.Z` tag. The moving major tag (`v1`) is not managed by Release
Please and is never updated automatically. See [CHANGELOG](CHANGELOG.md) for
the release notes.

## License

[MIT](LICENSE)
