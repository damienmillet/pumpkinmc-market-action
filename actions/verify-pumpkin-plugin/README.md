# Verify Pumpkin plugin

Verifies a signed Pumpkin `.wasm` file against a trusted Ed25519 public key and
checks the exact plugin name and version in `pumpkin.metadata`. The public key
embedded in the file is never trusted on its own.

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/verify-pumpkin-plugin@v1
  with:
    wasm-file: dist/my-plugin.wasm
    expected-public-key: ${{ vars.PLUGIN_SIGNING_PUBLIC_KEY }}
    plugin-name: MyPlugin
    version: 1.2.3
```

Unsigned files, malformed WASM or metadata, invalid signatures, unexpected
signers, and name/version mismatches fail the step. The verifier accepts the
version 1 JSON envelope in `wasm_signature` or legacy `pumpkin.signature`
sections; raw signature bytes are not supported. Outputs include the signed
metadata, `public-key`, `issued-at`, and the input's `sha256` digest.

## Market component

The [public Market API](https://market.pumpkinmc.org/api/docs/) describes
plugin downloads as dynamically signed WASM.
To follow the publisher-signature flow used by the reference release workflow,
set `market-output-file` to write a second file containing the verified clean
component with trailing publisher signing sections removed. The output path
must differ from `wasm-file` so the signed artifact is preserved:

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/verify-pumpkin-plugin@v1
  id: verify
  with:
    wasm-file: dist/my-plugin-signed.wasm
    expected-public-key: ${{ vars.PLUGIN_SIGNING_PUBLIC_KEY }}
    plugin-name: MyPlugin
    version: 1.2.3
    market-output-file: ${{ runner.temp }}/my-plugin-market.wasm

- uses: damienmillet/pumpkinmc-market-action@v1
  with:
    plugin-id: ${{ vars.PUMPKIN_MARKET_PLUGIN_ID }}
    version: 1.2.3
    wasm-file: ${{ steps.verify.outputs.market-output-file }}
    api-token: ${{ secrets.PUMPKIN_MARKET_TOKEN }}
```

The root Market action always uploads the exact bytes it receives. Keep the
signed file for the GitHub release and pass only the cleaned output to this
Market flow. `market-sha256` identifies the cleaned bytes.
