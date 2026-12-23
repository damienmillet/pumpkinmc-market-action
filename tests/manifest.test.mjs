import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    makeTempDir,
    readFileIfExists,
    respondJson,
    runAction,
    startMockMarket,
    writeImageFile,
    writeWasmFile,
} from './helpers.mjs';

function writeManifest(dir, entries) {
    const file = path.join(dir, 'manifest.json');
    fs.writeFileSync(file, JSON.stringify(entries));
    return file;
}

function baseManifestEnv(dir, manifestFile, overrides = {}) {
    return {
        'INPUT_MANIFEST-FILE': manifestFile,
        'INPUT_API-TOKEN': 'secret-token',
        GITHUB_OUTPUT: path.join(dir, 'output.txt'),
        GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'),
        ...overrides,
    };
}

test('manifest: fails when the manifest file does not exist', async () => {
    const dir = makeTempDir();
    const result = await runAction(
        baseManifestEnv(dir, path.join(dir, 'missing.json')),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Manifest file not found/);
});

test('manifest: fails on invalid JSON', async () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, 'not json');
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Could not parse manifest file/);
});

test('manifest: fails on an empty array', async () => {
    const dir = makeTempDir();
    const file = writeManifest(dir, []);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /non-empty JSON array/);
});

test('manifest: fails when an entry has both plugin-id and plugin-name', async () => {
    const dir = makeTempDir();
    const wasm = writeWasmFile(dir);
    const file = writeManifest(dir, [
        { 'plugin-id': '42', 'plugin-name': 'MyPlugin', version: '1.0.0', 'wasm-file': wasm },
    ]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /set exactly one of plugin-id or plugin-name/);
});

test('manifest: fails when an entry has neither plugin-id nor plugin-name', async () => {
    const dir = makeTempDir();
    const wasm = writeWasmFile(dir);
    const file = writeManifest(dir, [{ version: '1.0.0', 'wasm-file': wasm }]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /set exactly one of plugin-id or plugin-name/);
});

test('manifest: fails on duplicate listing selectors', async () => {
    const dir = makeTempDir();
    const wasmA = writeWasmFile(dir, 'a.wasm');
    const wasmB = writeWasmFile(dir, 'b.wasm');
    const file = writeManifest(dir, [
        { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasmA },
        { 'plugin-id': '42', version: '2.0.0', 'wasm-file': wasmB },
    ]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /duplicate listing selector/);
});

test('manifest: fails on duplicate plugin-name selectors (case-insensitive)', async () => {
    const dir = makeTempDir();
    const wasmA = writeWasmFile(dir, 'a.wasm');
    const wasmB = writeWasmFile(dir, 'b.wasm');
    const file = writeManifest(dir, [
        { 'plugin-name': 'MyPlugin', version: '1.0.0', 'wasm-file': wasmA },
        { 'plugin-name': 'myplugin', version: '2.0.0', 'wasm-file': wasmB },
    ]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /duplicate listing selector/);
});

test('manifest: fails when version and wasm-file are not set together', async () => {
    const dir = makeTempDir();
    const file = writeManifest(dir, [{ 'plugin-id': '42', version: '1.0.0' }]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /version and wasm-file must be set together/);
});

test('manifest: fails on an invalid track', async () => {
    const dir = makeTempDir();
    const wasm = writeWasmFile(dir);
    const file = writeManifest(dir, [
        { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasm, track: 'nightly' },
    ]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /track must be one of/);
});

test('manifest: fails when a WASM file is missing before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const wasm = writeWasmFile(dir);
        const file = writeManifest(dir, [
            { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasm },
            { 'plugin-id': '43', version: '1.0.0', 'wasm-file': path.join(dir, 'missing.wasm') },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);
        assert.match(result.stderr, /WASM file not found/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('manifest: fails on invalid metadata before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const file = writeManifest(dir, [
            { 'plugin-id': '42', metadata: { category: '' } },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);
        assert.match(result.stderr, /must not be empty/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('manifest: fails when an entry has nothing to do', async () => {
    const dir = makeTempDir();
    const file = writeManifest(dir, [{ 'plugin-id': '42' }]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /nothing to do/);
});

test('manifest: fails when icon file is missing before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const file = writeManifest(dir, [
            { 'plugin-id': '42', 'icon-file': path.join(dir, 'missing.png') },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);
        assert.match(result.stderr, /icon file not found/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('manifest: fails when a screenshot file is missing before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const file = writeManifest(dir, [
            { 'plugin-id': '42', screenshots: [path.join(dir, 'missing.png')] },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);
        assert.match(result.stderr, /screenshot file not found/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('manifest: publishes multiple plugins successfully', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.includes('/api/v1/rest/plugins/42')) {
            return respondJson(res, 200, { id: 42, name: 'PluginA', version: null });
        }
        if (req.method === 'GET' && req.url.includes('/api/v1/rest/plugins/43')) {
            return respondJson(res, 200, { id: 43, name: 'PluginB', version: null });
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasmA = writeWasmFile(dir, 'a.wasm');
        const wasmB = writeWasmFile(dir, 'b.wasm');
        const file = writeManifest(dir, [
            { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasmA, track: 'stable' },
            { 'plugin-id': '43', version: '2.0.0', 'wasm-file': wasmB, track: 'beta' },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.equal(puts[0].url, '/api/plugins/42');
        assert.equal(puts[1].url, '/api/plugins/43');
        assert.ok(puts[0].body.toString('latin1').includes('"version":"1.0.0"'));
        assert.ok(puts[1].body.toString('latin1').includes('"version":"2.0.0"'));
        assert.ok(puts[1].body.toString('latin1').includes('"track":"beta"'));

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /manifest-total[\s\S]*2/);
        assert.match(output, /manifest-succeeded[\s\S]*2/);
        assert.match(output, /manifest-failed[\s\S]*0/);
        assert.match(output, /plugin-0-status[\s\S]*success/);
        assert.match(output, /plugin-1-status[\s\S]*success/);
        assert.match(output, /plugin-0-published-version[\s\S]*1\.0\.0/);
        assert.match(output, /plugin-1-published-version[\s\S]*2\.0\.0/);

        const summary = readFileIfExists(path.join(dir, 'summary.md'));
        assert.match(summary, /multi-plugin release/);
        assert.match(summary, /PluginA/);
        assert.match(summary, /PluginB/);
        assert.match(summary, /2.*succeeded/);
    } finally {
        await market.close();
    }
});

test('manifest: accepts an object with a plugins array', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'PluginA', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasm = writeWasmFile(dir);
        const file = path.join(dir, 'manifest.json');
        fs.writeFileSync(file, JSON.stringify({
            plugins: [{ 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasm }],
        }));
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);
        assert.equal(market.requests.filter((r) => r.method === 'PUT').length, 1);
    } finally {
        await market.close();
    }
});

test('manifest: skips entries whose version already exists', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.includes('/42')) {
            return respondJson(res, 200, { id: 42, name: 'PluginA', version: '1.0.0' });
        }
        if (req.method === 'GET' && req.url.includes('/43')) {
            return respondJson(res, 200, { id: 43, name: 'PluginB', version: null });
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasmA = writeWasmFile(dir, 'a.wasm');
        const wasmB = writeWasmFile(dir, 'b.wasm');
        const file = writeManifest(dir, [
            { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasmA },
            { 'plugin-id': '43', version: '2.0.0', 'wasm-file': wasmB },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 1);
        assert.equal(puts[0].url, '/api/plugins/43');

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /manifest-succeeded[\s\S]*2/);
        assert.match(output, /plugin-0-status[\s\S]*success/);
        assert.match(output, /plugin-0-published-version[\s\S]*1\.0\.0/);
        assert.match(result.stdout, /already has 1\.0\.0/);
    } finally {
        await market.close();
    }
});

test('manifest: fail-fast stops on first failure and marks remaining as skipped', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.includes('/42')) {
            return respondJson(res, 200, { id: 42, name: 'PluginA', version: null });
        }
        if (req.method === 'GET' && req.url.includes('/43')) {
            return respondJson(res, 404, { error: 'not found' });
        }
        if (req.method === 'GET' && req.url.includes('/44')) {
            return respondJson(res, 200, { id: 44, name: 'PluginC', version: null });
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasmA = writeWasmFile(dir, 'a.wasm');
        const wasmB = writeWasmFile(dir, 'b.wasm');
        const wasmC = writeWasmFile(dir, 'c.wasm');
        const file = writeManifest(dir, [
            { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasmA },
            { 'plugin-id': '43', version: '1.0.0', 'wasm-file': wasmB },
            { 'plugin-id': '44', version: '1.0.0', 'wasm-file': wasmC },
        ]);
        const result = await runAction(
            baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl, 'INPUT_FAIL-FAST': 'true' }),
        );
        assert.equal(result.code, 1);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 1);
        assert.equal(puts[0].url, '/api/plugins/42');

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*failure/);
        assert.match(output, /manifest-succeeded[\s\S]*1/);
        assert.match(output, /manifest-failed[\s\S]*1/);
        assert.match(output, /manifest-skipped[\s\S]*1/);
        assert.match(output, /plugin-0-status[\s\S]*success/);
        assert.match(output, /plugin-1-status[\s\S]*failed/);
        assert.match(output, /plugin-2-status[\s\S]*skipped/);
    } finally {
        await market.close();
    }
});

test('manifest: fail-fast false processes all entries and reports every result', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.includes('/42')) {
            return respondJson(res, 200, { id: 42, name: 'PluginA', version: null });
        }
        if (req.method === 'GET' && req.url.includes('/43')) {
            return respondJson(res, 404, { error: 'not found' });
        }
        if (req.method === 'GET' && req.url.includes('/44')) {
            return respondJson(res, 200, { id: 44, name: 'PluginC', version: null });
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasmA = writeWasmFile(dir, 'a.wasm');
        const wasmB = writeWasmFile(dir, 'b.wasm');
        const wasmC = writeWasmFile(dir, 'c.wasm');
        const file = writeManifest(dir, [
            { 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasmA },
            { 'plugin-id': '43', version: '1.0.0', 'wasm-file': wasmB },
            { 'plugin-id': '44', version: '1.0.0', 'wasm-file': wasmC },
        ]);
        const result = await runAction(
            baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl, 'INPUT_FAIL-FAST': 'false' }),
        );
        assert.equal(result.code, 1);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.equal(puts[0].url, '/api/plugins/42');
        assert.equal(puts[1].url, '/api/plugins/44');

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*failure/);
        assert.match(output, /manifest-succeeded[\s\S]*2/);
        assert.match(output, /manifest-failed[\s\S]*1/);
        assert.match(output, /manifest-skipped[\s\S]*0/);
        assert.match(output, /plugin-0-status[\s\S]*success/);
        assert.match(output, /plugin-1-status[\s\S]*failed/);
        assert.match(output, /plugin-2-status[\s\S]*success/);

        const summary = readFileIfExists(path.join(dir, 'summary.md'));
        assert.match(summary, /2.*succeeded.*1.*failed/);
    } finally {
        await market.close();
    }
});

test('manifest: unknown listing fails by default and skips with warn', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 404, { error: 'not found' }));
    try {
        const dir = makeTempDir();
        const wasm = writeWasmFile(dir);
        const file = writeManifest(dir, [{ 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasm }]);

        const failing = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(failing.code, 1);
        assert.match(failing.stderr, /no Market listing with ID "42" exists/);

        const skipDir = makeTempDir();
        const skipWasm = writeWasmFile(skipDir);
        const skipFile = writeManifest(skipDir, [{ 'plugin-id': '42', version: '1.0.0', 'wasm-file': skipWasm }]);
        const skipping = await runAction(
            baseManifestEnv(skipDir, skipFile, { 'INPUT_API-URL': market.baseUrl, 'INPUT_WARN': 'true' }),
        );
        assert.equal(skipping.code, 0);
        const output = readFileIfExists(path.join(skipDir, 'output.txt'));
        assert.match(output, /status[\s\S]*skipped/);
        assert.match(output, /plugin-0-status[\s\S]*skipped/);
    } finally {
        await market.close();
    }
});

test('manifest: empty token fails by default and skips with warn', async () => {
    const dir = makeTempDir();
    const wasm = writeWasmFile(dir);
    const file = writeManifest(dir, [{ 'plugin-id': '42', version: '1.0.0', 'wasm-file': wasm }]);

    const failing = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-TOKEN': '' }));
    assert.equal(failing.code, 1);
    assert.match(failing.stderr, /api-token input is empty/);

    const skipDir = makeTempDir();
    const skipWasm = writeWasmFile(skipDir);
    const skipFile = writeManifest(skipDir, [{ 'plugin-id': '42', version: '1.0.0', 'wasm-file': skipWasm }]);
    const skipping = await runAction(
        baseManifestEnv(skipDir, skipFile, { 'INPUT_API-TOKEN': '', 'INPUT_WARN': 'true' }),
    );
    assert.equal(skipping.code, 0);
    const output = readFileIfExists(path.join(skipDir, 'output.txt'));
    assert.match(output, /status[\s\S]*skipped/);
});

test('manifest: publishes with metadata, icon and screenshots per entry', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'PluginA', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasm = writeWasmFile(dir);
        const icon = writeImageFile(dir, 'icon.png');
        const shot = writeImageFile(dir, 'shot.png');
        const file = writeManifest(dir, [
            {
                'plugin-id': '42',
                version: '1.0.0',
                'wasm-file': wasm,
                metadata: { category: 'tools', name: 'PluginA' },
                'icon-file': icon,
                screenshots: [shot],
            },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.ok(puts[0].body.toString('latin1').includes('name="wasm"'));
        const second = puts[1].body.toString('latin1');
        assert.ok(second.includes('"category":"tools"'));
        assert.match(second, /name="preview_image"/);

        const posts = market.requests.filter((r) => r.method === 'POST');
        assert.equal(posts.length, 1);
        assert.equal(posts[0].url, '/api/plugins/42/screenshots');
    } finally {
        await market.close();
    }
});

test('manifest: metadata-only entries work without publishing', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.includes('/42')) {
            return respondJson(res, 200, { id: 42, name: 'PluginA', version: '1.0.0' });
        }
        if (req.method === 'GET' && req.url.includes('/43')) {
            return respondJson(res, 404, { error: 'not found' });
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const file = writeManifest(dir, [
            { 'plugin-id': '42', metadata: { category: 'tools' } },
            { 'plugin-id': '43', metadata: { category: 'admin' } },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /plugin-0-status[\s\S]*success/);
        assert.match(output, /plugin-1-status[\s\S]*failed/);
        assert.match(output, /manifest-succeeded[\s\S]*1/);
        assert.match(output, /manifest-failed[\s\S]*1/);
    } finally {
        await market.close();
    }
});

test('manifest: update-mode full is validated per entry', async () => {
    const dir = makeTempDir();
    const file = writeManifest(dir, [
        { 'plugin-id': '42', metadata: { category: 'tools' }, 'update-mode': 'full' },
    ]);
    const result = await runAction(baseManifestEnv(dir, file));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Full metadata is missing fields/);
});

test('manifest: resolves listings by plugin-name', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.startsWith('/api/v1/rest/plugins?')) {
            return respondJson(res, 200, [
                { id: 42, name: 'PluginA', version: null },
                { id: 43, name: 'PluginB', version: null },
            ]);
        }
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasmA = writeWasmFile(dir, 'a.wasm');
        const wasmB = writeWasmFile(dir, 'b.wasm');
        const file = writeManifest(dir, [
            { 'plugin-name': 'PluginA', version: '1.0.0', 'wasm-file': wasmA },
            { 'plugin-name': 'PluginB', version: '2.0.0', 'wasm-file': wasmB },
        ]);
        const result = await runAction(baseManifestEnv(dir, file, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((r) => r.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.equal(puts[0].url, '/api/plugins/42');
        assert.equal(puts[1].url, '/api/plugins/43');
    } finally {
        await market.close();
    }
});

test('manifest: single-plugin inputs still work when manifest-file is not set', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const wasm = writeWasmFile(dir);
        const result = await runAction({
            'INPUT_PLUGIN-ID': '42',
            'INPUT_VERSION': '1.2.3',
            'INPUT_WASM-FILE': wasm,
            'INPUT_API-TOKEN': 'secret-token',
            'INPUT_API-URL': market.baseUrl,
            GITHUB_OUTPUT: path.join(dir, 'output.txt'),
            GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'),
        });
        assert.equal(result.code, 0, result.stderr);
        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /published-version[\s\S]*1\.2\.3/);
        assert.ok(!output.includes('manifest-total'));
    } finally {
        await market.close();
    }
});
