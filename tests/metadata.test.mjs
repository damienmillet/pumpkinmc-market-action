import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildMetadata } from '../src/metadata.mjs';
import { makeTempDir } from './helpers.mjs';

function inputs(overrides = {}) {
    return {
        metadataFile: '',
        displayName: '',
        description: '',
        category: '',
        sourceLink: '',
        youtubeVideoUrl: '',
        keywords: '',
        translatedDescriptions: '',
        isEarlyAccess: '',
        commands: '',
        updateMode: 'patch',
        ...overrides,
    };
}

test('returns null when no metadata input is provided', () => {
    assert.equal(buildMetadata(inputs()), null);
});

test('maps direct inputs to metadata fields', () => {
    const metadata = buildMetadata(
        inputs({
            displayName: 'MyPlugin',
            category: 'tools',
            sourceLink: 'https://github.com/example/myplugin',
            youtubeVideoUrl: 'https://youtube.com/watch?v=1',
            keywords: 'admin, tools',
            isEarlyAccess: 'true',
            commands: '[{"name":"myplugin","aliases":["mp"],"permission":"myplugin.admin","display_order":0}]',
        }),
    );
    assert.deepEqual(metadata, {
        name: 'MyPlugin',
        category: 'tools',
        sourceLink: 'https://github.com/example/myplugin',
        youtubeVideoUrl: 'https://youtube.com/watch?v=1',
        keywords: 'admin, tools',
        isEarlyAccess: true,
        commands: [{ name: 'myplugin', aliases: ['mp'], permission: 'myplugin.admin', display_order: 0 }],
    });
});

test('description creates the en-US translated description', () => {
    const metadata = buildMetadata(inputs({ description: 'A useful plugin' }));
    assert.deepEqual(metadata, { translatedDescriptions: { 'en-US': 'A useful plugin' } });
});

test('description merges with translated-descriptions and overrides en-US', () => {
    const metadata = buildMetadata(
        inputs({
            translatedDescriptions: '{"en-US":"Old","fr-FR":"Bonjour"}',
            description: 'New',
        }),
    );
    assert.deepEqual(metadata.translatedDescriptions, { 'en-US': 'New', 'fr-FR': 'Bonjour' });
});

test('description rejects a non-record translatedDescriptions', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'metadata.json');
    fs.writeFileSync(file, JSON.stringify({ translatedDescriptions: 'a plain string' }));
    assert.throws(() => buildMetadata(inputs({ metadataFile: file, description: 'New' })), /object of strings/);
});

test('rejects invalid JSON inputs', () => {
    assert.throws(() => buildMetadata(inputs({ translatedDescriptions: '{invalid' })), /translated-descriptions must contain valid JSON/);
    assert.throws(() => buildMetadata(inputs({ commands: '{invalid' })), /commands must contain valid JSON/);
});

test('validates the commands array', () => {
    assert.throws(() => buildMetadata(inputs({ commands: '{"name":"x"}' })), /commands must be a JSON array/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{}]' })), /commands\[0\] must be an object with a non-empty name/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":""}]' })), /non-empty name/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":"x","aliases":[1]}]' })), /aliases must be an array of strings/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":"x","id":0}]' })), /id must be a positive integer/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":"x","permission":1}]' })), /permission must be a string/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":"x","display_order":-1}]' })), /display_order must be a non-negative integer/);
    assert.throws(() => buildMetadata(inputs({ commands: '[{"name":"x","description":1}]' })), /description must be a string or an object/);
});

test('accepts localized command descriptions', () => {
    const metadata = buildMetadata(
        inputs({ commands: '[{"name":"x","description":{"en-US":"Hello","fr-FR":"Bonjour"}}]' }),
    );
    assert.deepEqual(metadata.commands, [{ name: 'x', description: { 'en-US': 'Hello', 'fr-FR': 'Bonjour' } }]);
});

test('validates is-early-access', () => {
    assert.throws(() => buildMetadata(inputs({ isEarlyAccess: 'yes' })), /is-early-access must be true or false/);
    assert.equal(buildMetadata(inputs({ isEarlyAccess: 'FALSE' })).isEarlyAccess, false);
});

test('validates update-mode', () => {
    assert.throws(() => buildMetadata(inputs({ category: 'tools', updateMode: 'partial' })), /update-mode must be patch or full/);
});

test('update-mode full requires every metadata field', () => {
    assert.throws(
        () => buildMetadata(inputs({ category: 'tools', updateMode: 'full' })),
        /Full metadata is missing fields: name, sourceLink, youtubeVideoUrl, keywords, translatedDescriptions, isEarlyAccess, commands/,
    );
    const metadata = buildMetadata(
        inputs({
            updateMode: 'full',
            displayName: 'MyPlugin',
            category: 'tools',
            sourceLink: 'https://github.com/example/myplugin',
            youtubeVideoUrl: 'https://youtube.com/watch?v=1',
            keywords: 'admin',
            translatedDescriptions: '{"en-US":"A useful plugin"}',
            isEarlyAccess: 'false',
            commands: '[{"name":"myplugin"}]',
        }),
    );
    assert.equal(metadata.name, 'MyPlugin');
});

test('metadata-file is loaded and direct inputs override it', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'metadata.json');
    fs.writeFileSync(file, JSON.stringify({ name: 'FromFile', category: 'tools', keywords: 'a' }));
    const metadata = buildMetadata(inputs({ metadataFile: file, displayName: 'FromInput' }));
    assert.deepEqual(metadata, { name: 'FromInput', category: 'tools', keywords: 'a' });
});

test('metadata-file errors', () => {
    const dir = makeTempDir();
    assert.throws(() => buildMetadata(inputs({ metadataFile: path.join(dir, 'missing.json') })), /Metadata file not found/);

    const invalid = path.join(dir, 'invalid.json');
    fs.writeFileSync(invalid, 'not json');
    assert.throws(() => buildMetadata(inputs({ metadataFile: invalid })), /Could not parse metadata file/);

    const array = path.join(dir, 'array.json');
    fs.writeFileSync(array, '[1, 2]');
    assert.throws(() => buildMetadata(inputs({ metadataFile: array })), /must contain a JSON object/);

    const empty = path.join(dir, 'empty.json');
    fs.writeFileSync(empty, '{}');
    assert.throws(() => buildMetadata(inputs({ metadataFile: empty })), /Metadata must not be empty/);
});

test('validates metadata coming from a file', () => {
    const dir = makeTempDir();
    const write = (name, value) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, JSON.stringify(value));
        return file;
    };
    assert.throws(() => buildMetadata(inputs({ metadataFile: write('a.json', { name: '  ' }) })), /metadata name must not be empty/);
    assert.throws(() => buildMetadata(inputs({ metadataFile: write('b.json', { category: 1 }) })), /metadata category must be a string/);
    assert.throws(() => buildMetadata(inputs({ metadataFile: write('c.json', { isEarlyAccess: 'true' }) })), /metadata isEarlyAccess must be a boolean/);
    assert.throws(
        () => buildMetadata(inputs({ metadataFile: write('d.json', { translatedDescriptions: { 'en-US': 1 } }) })),
        /metadata translatedDescriptions must be a string, null, or an object of strings/,
    );
    assert.throws(() => buildMetadata(inputs({ metadataFile: write('e.json', { commands: [{}] }) })), /non-empty name/);
});
