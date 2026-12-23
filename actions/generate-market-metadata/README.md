# Generate Pumpkin Market metadata

Generates a deterministic `metadata-file` from canonical plugin JSON and an
optional README. The root Market action can then apply direct inputs over the
generated file; direct inputs win.

```yaml
- uses: damienmillet/pumpkinmc-market-action/actions/generate-market-metadata@v1
  id: metadata
  with:
    plugin-info-file: .github/plugin-info.json
    readme-file: README.md
    readme-path: README.md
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

## Plugin information

```json
{
  "name": "MyPlugin",
  "description": "A useful administration plugin.",
  "translatedDescriptions": {
    "en-US": "A useful administration plugin.",
    "fr-FR": "Un plugin d’administration utile."
  },
  "commands": [
    {
      "name": "myplugin",
      "aliases": ["mp"],
      "permission": "myplugin.admin",
      "description": {
        "en-US": "Manage MyPlugin",
        "fr-FR": "Gérer MyPlugin"
      },
      "display_order": 0
    }
  ]
}
```

`name` and `description` are required. `translatedDescriptions` and `commands`
are optional. A command accepts `name` or `usage`, optional `id`, `aliases`,
`permission`, and `display_order`, plus a string or localized `description`.
String command descriptions use the selected `locale` (`en-US` by default).
The display order defaults to the command's array index.

## README processing

The README details are appended only to the selected locale. Generated
`docs:begin`/`docs:end` blocks, HTML comments, and `Installation`/`Commands`
sections are excluded. Headings inside fenced code blocks are ignored.

Relative links become repository `blob` URLs pinned to `release-tag`; relative
image links use `raw` URLs. Absolute and root-relative links are unchanged.
`readme-path` must be repository-relative and defaults to `readme-file`.

Outputs are `metadata-file`, `command-count`, and `locale-count`.
