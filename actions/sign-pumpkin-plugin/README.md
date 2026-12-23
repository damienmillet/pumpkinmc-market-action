# Sign Pumpkin plugin

Signs a Pumpkin `.wasm` file in place with a version 1 Ed25519 envelope and the
`pumpkin.metadata` custom section. Existing trailing Pumpkin signing sections
are replaced. The action verifies the new signature before writing the file.

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/sign-pumpkin-plugin@v1
  with:
    plugin-name: MyPlugin
    version: 1.2.3
    wasm-file: dist/my-plugin.wasm
    developer-name: My Name
    signing-key: ${{ secrets.PLUGIN_SIGNING_KEY }}
```

The signing key is a 32-byte secret seed represented by 64 hexadecimal
characters. Store it in a protected GitHub secret and expose it only to the
release job. CI jobs that only need to test signing should generate an
ephemeral key instead. The derived public key is safe to publish.

If `<wasm-file>.sha256` already exists, it is refreshed with the signed bytes.
The action also returns `public-key`, `sha256`, and `issued-at` outputs.

This action does not upload anything to Market. Use
`../verify-pumpkin-plugin` to pin the signer and metadata, optionally produce a
clean component for Market's dynamic signing flow, and then publish that exact
file with the root Market action.
