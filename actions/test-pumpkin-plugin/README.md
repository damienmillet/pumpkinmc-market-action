# Test Pumpkin plugin

Loads a built Pumpkin `.wasm` plugin on a real Pumpkin server in a temporary
directory and runs smoke tests against it. Use this action to verify a plugin
loads and responds to console commands before publishing a release.

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/test-pumpkin-plugin@v1
  with:
    wasm-file: target/wasm32-wasip2/release/my_plugin.wasm
    commands: |
      list
      plugins
```

## How it works

1. Downloads the pinned Pumpkin release binary (SHA-256 verified) into a cache,
   or uses `PUMPKIN_BIN` when set.
2. Creates a temporary server directory with free loopback ports, a
   `pumpkin.toml` that binds to `127.0.0.1` only (no LAN broadcast, no
   telemetry, no permission prompts), and copies the plugin into `plugins/`.
3. Starts the server and waits for the ready log pattern.
4. Runs the optional console commands.
5. Fails on unexpected `ERROR` log lines (configurable).
6. Always stops the server and removes the temporary directory.

The server binds only to loopback addresses. No port is exposed publicly.

## Tested combination

| Component | Version |
| --- | --- |
| Pumpkin | `0.2.1+26.3-26.51` |
| Plugin API | `0.1.0` |
| WASI | `0.2` |

The pinned Pumpkin release and its SHA-256 checksums live in
[`src/pumpkin-version.mjs`](src/pumpkin-version.mjs). Update them together when
bumping the tested combination.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `wasm-file` | Yes |  | Path to the built plugin .wasm file to load on the test server |
| `ready-pattern` | No |  | Regex pattern to wait for in the server log before running commands; defaults to "Server is now running" |
| `ready-timeout-ms` | No |  | How long to wait for the ready pattern in milliseconds; defaults to 90000 |
| `commands` | No |  | Newline-separated console commands to run after the server is ready |
| `fail-on-error` | No | true | Fail the action when the server logs ERROR lines; defaults to true |
| `log-level` | No | `info` | RUST_LOG level for the server (info, debug or trace); defaults to info |
| `config-overrides` | No |  | JSON object merged into the generated pumpkin.toml |
| `seed-files` | No |  | JSON object mapping relative file paths to string content, created before startup |

## Outputs

| Output | Description |
| --- | --- |
| `status` | Test result (success) |
| `pumpkin-version` | Pumpkin release tested against |
| `java-port` | Loopback port the Java edition listened on |
| `bedrock-port` | Loopback port the Bedrock edition listened on |

## Environment variables

| Variable | Effect |
| --- | --- |
| `PUMPKIN_BIN` | Use this binary instead of downloading the pinned release |
| `PUMPKIN_CACHE_DIR` | Where downloaded binaries are cached |
| `PUMPKIN_KEEP_DIR=1` | Keep each test server directory for inspection |
| `PUMPKIN_TEST_LOG_DIR` | Save each test server's full log here |

## Example: test before publishing

```yaml
jobs:
    release:
        runs-on: ubuntu-latest
        steps:
            - uses: actions/checkout@v4

            - name: Build the plugin
              run: cargo build --release --target wasm32-wasip2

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

The action reuses the build artifact; it does not rebuild the plugin.
