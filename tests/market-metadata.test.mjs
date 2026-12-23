import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { generateMarketMetadata } from '../src/market-metadata.mjs';
import { buildMetadata } from '../src/metadata.mjs';
import { makeTempDir } from './helpers.mjs';

function pluginInfo(overrides = {}) {
    return {
        name: 'MyPlugin',
        description: 'A useful plugin.',
        translatedDescriptions: {
            'en-US': 'A useful plugin.',
            'fr-FR': 'Un plugin utile.',
        },
        commands: [
            {
                usage: '/myplugin',
                aliases: ['mp'],
                permission: 'myplugin.admin',
                description: 'Manage MyPlugin',
            },
            {
                name: 'myplugin reload',
                description: { 'en-US': 'Reload', 'fr-FR': 'Recharger' },
                display_order: 4,
            },
        ],
        ...overrides,
    };
}

function options(overrides = {}) {
    return {
        info: pluginInfo(),
        readme: '',
        locale: 'en-US',
        repositoryUrl: 'https://github.com/example/myplugin',
        releaseTag: 'v1.2.3',
        readmePath: 'docs/README.md',
        ...overrides,
    };
}

test('generates deterministic localized metadata and commands', () => {
    const first = generateMarketMetadata(options());
    const second = generateMarketMetadata(options());
    assert.deepEqual(first, second);
    assert.equal(JSON.stringify(first), JSON.stringify(second));
    assert.equal(first.name, 'MyPlugin');
    assert.deepEqual(first.translatedDescriptions, {
        'en-US': 'A useful plugin.',
        'fr-FR': 'Un plugin utile.',
    });
    assert.deepEqual(first.commands, [
        {
            name: 'myplugin',
            aliases: ['mp'],
            permission: 'myplugin.admin',
            description: { 'en-US': 'Manage MyPlugin' },
            display_order: 0,
        },
        {
            name: 'myplugin reload',
            description: { 'en-US': 'Reload', 'fr-FR': 'Recharger' },
            display_order: 4,
        },
    ]);
});

test('appends README details only to the selected locale', () => {
    const metadata = generateMarketMetadata(
        options({ readme: '# MyPlugin\n\nReadable details.\n', locale: 'en-US' }),
    );
    assert.equal(metadata.translatedDescriptions['en-US'], 'A useful plugin.\n\nReadable details.');
    assert.equal(metadata.translatedDescriptions['fr-FR'], 'Un plugin utile.');
});

test('removes generated blocks and excluded sections', () => {
    const readme = [
        '# MyPlugin',
        '',
        'Visible introduction.',
        '<!-- docs:begin reference -->',
        'Generated reference.',
        '<!-- docs:end reference -->',
        '<!-- docs:begin -->',
        'Generated unnamed block.',
        '<!-- docs:end -->',
        '## Installation',
        'Install hidden.',
        '### Linux',
        'Linux hidden.',
        '## Commands',
        'Commands hidden.',
        '## Usage',
        'Visible usage.',
        '',
    ].join('\n');
    const metadata = generateMarketMetadata(options({ readme }));
    const description = metadata.translatedDescriptions['en-US'];
    assert.match(description, /Visible introduction/);
    assert.match(description, /## Usage\n\nVisible usage/);
    assert.doesNotMatch(description, /Generated reference|Generated unnamed|Install hidden|Linux hidden|Commands hidden/);
});

test('keeps heading-like text inside fenced code blocks', () => {
    const readme = '# MyPlugin\n\n```md\n## Installation\n```\n\n## Usage\n\nVisible.\n';
    const metadata = generateMarketMetadata(options({ readme }));
    assert.match(metadata.translatedDescriptions['en-US'], /```md\n## Installation\n```/);
});

test('rewrites relative links and images at the release tag', () => {
    const readme = [
        '[Guide](guide.md)',
        '![Icon](../assets/icon.png)',
        '[Absolute](https://example.com/docs)',
        '[Root](/root)',
    ].join('\n');
    const metadata = generateMarketMetadata(options({ readme }));
    const description = metadata.translatedDescriptions['en-US'];
    assert.match(description, /https:\/\/github\.com\/example\/myplugin\/blob\/v1\.2\.3\/docs\/guide\.md/);
    assert.match(description, /https:\/\/github\.com\/example\/myplugin\/raw\/v1\.2\.3\/assets\/icon\.png/);
    assert.match(description, /\[Absolute\]\(https:\/\/example\.com\/docs\)/);
    assert.match(description, /\[Root\]\(\/root\)/);
});

test('direct Market inputs override generated metadata', () => {
    const dir = makeTempDir();
    const generated = generateMarketMetadata(options());
    const file = path.join(dir, 'metadata.json');
    fs.writeFileSync(file, JSON.stringify(generated));
    const metadata = buildMetadata({
        metadataFile: file,
        displayName: 'Override name',
        description: 'Override description',
        category: '',
        sourceLink: '',
        youtubeVideoUrl: '',
        keywords: '',
        translatedDescriptions: '',
        isEarlyAccess: '',
        commands: '[{"name":"override"}]',
        updateMode: 'patch',
    });
    assert.equal(metadata.name, 'Override name');
    assert.equal(metadata.translatedDescriptions['en-US'], 'Override description');
    assert.equal(metadata.translatedDescriptions['fr-FR'], 'Un plugin utile.');
    assert.deepEqual(metadata.commands, [{ name: 'override' }]);
});

test('validates plugin information and commands', () => {
    assert.throws(() => generateMarketMetadata(options({ info: pluginInfo({ name: '' }) })), /name must be/);
    assert.throws(() => generateMarketMetadata(options({ info: pluginInfo({ description: '' }) })), /description must be/);
    assert.throws(
        () => generateMarketMetadata(options({ info: pluginInfo({ translatedDescriptions: { 'en-US': 1 } }) })),
        /translatedDescriptions must be an object of strings/,
    );
    assert.throws(
        () => generateMarketMetadata(options({ info: pluginInfo({ commands: [{ name: 'x', aliases: [1], description: 'x' }] }) })),
        /aliases must be an array of strings/,
    );
    assert.throws(
        () => generateMarketMetadata(options({ info: pluginInfo({ commands: [{ name: 'x', description: null }] }) })),
        /description must be a string or an object/,
    );
    assert.throws(
        () => generateMarketMetadata(options({ info: pluginInfo({ commands: [{ name: 'x', description: 'x', display_order: -1 }] }) })),
        /display_order must be a non-negative integer/,
    );
});

test('validates generated documentation markers', () => {
    assert.throws(
        () => generateMarketMetadata(options({ readme: '<!-- docs:begin reference -->\nhidden\n' })),
        /unclosed docs:begin/,
    );
    assert.throws(() => generateMarketMetadata(options({ readme: '<!-- docs:end reference -->' })), /unmatched docs:end/);
    assert.throws(
        () =>
            generateMarketMetadata(
                options({ readme: '<!-- docs:begin a -->\n<!-- docs:begin b -->\n<!-- docs:end b -->\n<!-- docs:end a -->' }),
            ),
        /nested docs:begin/,
    );
});

test('validates README link options', () => {
    assert.throws(() => generateMarketMetadata(options({ readme: 'text', repositoryUrl: '' })), /repository-url is required/);
    assert.throws(() => generateMarketMetadata(options({ readme: 'text', releaseTag: '' })), /release-tag is required/);
    assert.throws(() => generateMarketMetadata(options({ readme: 'text', repositoryUrl: 'http://example.com/repo' })), /must use https/);
    assert.throws(() => generateMarketMetadata(options({ readme: 'text', readmePath: '/README.md' })), /repository-relative/);
    assert.throws(() => generateMarketMetadata(options({ readme: 'text', readmePath: '../README.md' })), /repository-relative/);
});
