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

function baseEnv(dir, overrides = {}) {
    const wasmFile = writeWasmFile(dir);
    return {
        'INPUT_PLUGIN-ID': '42',
        'INPUT_VERSION': '1.2.3',
        'INPUT_WASM-FILE': wasmFile,
        'INPUT_API-TOKEN': 'secret-token',
        'INPUT_TRACK': 'stable',
        GITHUB_OUTPUT: path.join(dir, 'output.txt'),
        GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'),
        ...overrides,
    };
}

test('fails when both or none of plugin-id/plugin-name are set', async () => {
    const dir = makeTempDir();
    const none = await runAction(baseEnv(dir, { 'INPUT_PLUGIN-ID': '' }));
    assert.equal(none.code, 1);
    assert.match(none.stderr, /Set exactly one of plugin-name or plugin-id/);

    const both = await runAction(baseEnv(dir, { 'INPUT_PLUGIN-NAME': 'MyPlugin' }));
    assert.equal(both.code, 1);
    assert.match(both.stderr, /Set exactly one of plugin-name or plugin-id/);
});

test('fails when the wasm file does not exist', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_WASM-FILE': path.join(dir, 'missing.wasm') }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /WASM file not found/);
});

test('fails on an invalid track', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_TRACK': 'nightly' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /track must be one of: stable, beta, alpha/);
});

test('fails on a non-https api-url', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_API-URL': 'http://market.example.com' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /api-url must use https/);
});

test('empty token fails by default and skips with warn', async () => {
    const dir = makeTempDir();
    const failing = await runAction(baseEnv(dir, { 'INPUT_API-TOKEN': '' }));
    assert.equal(failing.code, 1);
    assert.match(failing.stderr, /api-token input is empty/);

    const skipping = await runAction(baseEnv(dir, { 'INPUT_API-TOKEN': '', 'INPUT_WARN': 'true' }));
    assert.equal(skipping.code, 0);
    assert.match(skipping.stderr, /::warning::/);
    assert.match(readFileIfExists(path.join(dir, 'output.txt')), /skipped/);
});

test('unknown listing fails by default and skips with warn', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 404, { error: 'not found' }));
    try {
        const dir = makeTempDir();
        const env = baseEnv(dir, { 'INPUT_API-URL': market.baseUrl });
        const failing = await runAction(env);
        assert.equal(failing.code, 1);
        assert.match(failing.stderr, /no Market listing with ID "42" exists/);

        const skippingDir = makeTempDir();
        const skipping = await runAction(baseEnv(skippingDir, { 'INPUT_API-URL': market.baseUrl, 'INPUT_WARN': 'true' }));
        assert.equal(skipping.code, 0);
        assert.match(readFileIfExists(path.join(skippingDir, 'output.txt')), /skipped/);
    } finally {
        await market.close();
    }
});

test('publishes a new version by plugin-id', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_TRACK': 'beta',
                'INPUT_RELEASE-NOTES': '## Changes\n- Fix plugin behavior',
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const put = market.requests.find((request) => request.method === 'PUT');
        assert.ok(put, 'expected a PUT request');
        assert.equal(put.url, '/api/plugins/42');
        assert.equal(put.headers.authorization, 'Bearer secret-token');
        const body = put.body.toString('latin1');
        assert.ok(body.includes('"version":"1.2.3"'));
        assert.ok(body.includes('"track":"beta"'));
        assert.ok(body.includes('Fix plugin behavior'));

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /listing-id[\s\S]*42/);
        assert.match(output, /listing-name[\s\S]*MyPlugin/);
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /published-version[\s\S]*1\.2\.3/);
        assert.match(readFileIfExists(path.join(dir, 'summary.md')), /published to Pumpkin Market/);
    } finally {
        await market.close();
    }
});

test('skips the upload when the listing already has the version', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' }));
    try {
        const dir = makeTempDir();
        const result = await runAction(baseEnv(dir, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 0, result.stderr);
        assert.equal(market.requests.filter((request) => request.method === 'PUT').length, 0);
        assert.match(result.stdout, /skipped the upload/);
        assert.match(readFileIfExists(path.join(dir, 'output.txt')), /status[\s\S]*success/);
    } finally {
        await market.close();
    }
});

test('publishes by exact plugin-name lookup', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET' && req.url.startsWith('/api/v1/rest/plugins?')) {
            return respondJson(res, 200, [
                { id: 1, name: 'OtherPlugin', version: '1.0.0' },
                { id: 42, name: 'myplugin', version: null },
            ]);
        }
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, { 'INPUT_API-URL': market.baseUrl, 'INPUT_PLUGIN-ID': '', 'INPUT_PLUGIN-NAME': 'MyPlugin' }),
        );
        assert.equal(result.code, 0, result.stderr);
        const put = market.requests.find((request) => request.method === 'PUT');
        assert.ok(put, 'expected a PUT request');
        assert.equal(put.url, '/api/plugins/42');
    } finally {
        await market.close();
    }
});

test('fails when the Market rejects the upload and redacts the token', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 500, 'upload rejected for secret-token');
    });
    try {
        const dir = makeTempDir();
        const result = await runAction(baseEnv(dir, { 'INPUT_API-URL': market.baseUrl }));
        assert.equal(result.code, 1);
        assert.match(result.stderr, /\(500\)/);
        assert.ok(!result.stderr.includes('secret-token'));
        assert.ok(result.stderr.includes('[redacted]'));
    } finally {
        await market.close();
    }
});

test('updates listing metadata without publishing', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_CATEGORY': 'tools',
                'INPUT_DESCRIPTION': 'A useful plugin',
                'INPUT_IS-EARLY-ACCESS': 'true',
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((request) => request.method === 'PUT');
        assert.equal(puts.length, 1);
        const body = puts[0].body.toString('latin1');
        assert.ok(body.includes('"category":"tools"'));
        assert.ok(body.includes('"en-US":"A useful plugin"'));
        assert.ok(body.includes('"isEarlyAccess":true'));
        assert.ok(!body.includes('name="wasm"'));

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.ok(!output.includes('published-version'));
        assert.match(readFileIfExists(path.join(dir, 'summary.md')), /Updated Pumpkin Market listing/);
    } finally {
        await market.close();
    }
});

test('publishes and updates metadata in a single run', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, { 'INPUT_API-URL': market.baseUrl, 'INPUT_CATEGORY': 'tools' }),
        );
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((request) => request.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.ok(puts[0].body.toString('latin1').includes('name="wasm"'));
        assert.ok(puts[0].body.toString('latin1').includes('"version":"1.2.3"'));
        assert.ok(!puts[1].body.toString('latin1').includes('name="wasm"'));
        assert.ok(puts[1].body.toString('latin1').includes('"category":"tools"'));

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /published-version[\s\S]*1\.2\.3/);
    } finally {
        await market.close();
    }
});

test('fails when neither a release nor metadata is requested', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_VERSION': '', 'INPUT_WASM-FILE': '' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Nothing to do/);
});

test('fails when version and wasm-file are not set together', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_WASM-FILE': '' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /version and wasm-file must be set together/);
});

test('validates metadata before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, { 'INPUT_API-URL': market.baseUrl, 'INPUT_COMMANDS': '[{"name":""}]' }),
        );
        assert.equal(result.code, 1);
        assert.match(result.stderr, /non-empty name/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('fails on update-mode full with partial metadata', async () => {
    const dir = makeTempDir();
    const result = await runAction(
        baseEnv(dir, {
            'INPUT_VERSION': '',
            'INPUT_WASM-FILE': '',
            'INPUT_CATEGORY': 'tools',
            'INPUT_UPDATE-MODE': 'full',
        }),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Full metadata is missing fields/);
});

test('updates the listing icon only', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const iconFile = writeImageFile(dir, 'icon.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_ICON-FILE': iconFile,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((request) => request.method === 'PUT');
        assert.equal(puts.length, 1);
        const body = puts[0].body.toString('latin1');
        assert.match(body, /name="preview_image"/);
        assert.ok(!body.includes('name="wasm"'));
        assert.ok(!body.includes('name="metadata"'));
        assert.match(readFileIfExists(path.join(dir, 'output.txt')), /status[\s\S]*success/);
    } finally {
        await market.close();
    }
});

test('adds screenshots only', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' });
        respondJson(res, 200, { screenshots: [] });
    });
    try {
        const dir = makeTempDir();
        const first = writeImageFile(dir, 'first.png');
        const second = writeImageFile(dir, 'second.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_SCREENSHOTS': `${first}\n${second}`,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const posts = market.requests.filter((request) => request.method === 'POST');
        assert.equal(posts.length, 1);
        assert.equal(posts[0].url, '/api/plugins/42/screenshots');
        assert.equal(posts[0].body.toString('latin1').match(/name="screenshots"/g).length, 2);
        assert.match(readFileIfExists(path.join(dir, 'output.txt')), /status[\s\S]*success/);
    } finally {
        await market.close();
    }
});

test('publishes, updates metadata and icon, and adds screenshots in a single run', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const iconFile = writeImageFile(dir, 'icon.png');
        const shot = writeImageFile(dir, 'shot.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_CATEGORY': 'tools',
                'INPUT_ICON-FILE': iconFile,
                'INPUT_SCREENSHOTS': shot,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const puts = market.requests.filter((request) => request.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.ok(puts[0].body.toString('latin1').includes('name="wasm"'));
        const second = puts[1].body.toString('latin1');
        assert.ok(second.includes('"category":"tools"'));
        assert.match(second, /name="preview_image"/);

        const posts = market.requests.filter((request) => request.method === 'POST');
        assert.equal(posts.length, 1);
        assert.equal(posts[0].url, '/api/plugins/42/screenshots');

        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /published-version[\s\S]*1\.2\.3/);
    } finally {
        await market.close();
    }
});

test('rejects an unsupported image format before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const iconFile = writeImageFile(dir, 'icon.bmp');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_ICON-FILE': iconFile,
            }),
        );
        assert.equal(result.code, 1);
        assert.match(result.stderr, /Unsupported image format/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('rejects a missing screenshot file before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_SCREENSHOTS': path.join(dir, 'missing.png'),
            }),
        );
        assert.equal(result.code, 1);
        assert.match(result.stderr, /Screenshot file not found/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('publishes with release notes read from a file', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const notesFile = path.join(dir, 'notes.md');
        fs.writeFileSync(notesFile, '## Changes\n- Fix plugin behavior\n');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_RELEASE-NOTES-FILE': notesFile,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const put = market.requests.find((request) => request.method === 'PUT');
        assert.ok(put, 'expected a PUT request');
        const body = put.body.toString('latin1');
        assert.ok(body.includes('Fix plugin behavior'));
        assert.ok(body.includes('"releaseNotes"'));
    } finally {
        await market.close();
    }
});

test('direct release-notes input overrides release-notes-file', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const notesFile = path.join(dir, 'notes.md');
        fs.writeFileSync(notesFile, 'File notes content');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_RELEASE-NOTES': 'Direct notes content',
                'INPUT_RELEASE-NOTES-FILE': notesFile,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const put = market.requests.find((request) => request.method === 'PUT');
        assert.ok(put, 'expected a PUT request');
        const body = put.body.toString('latin1');
        assert.ok(body.includes('Direct notes content'));
        assert.ok(!body.includes('File notes content'));
    } finally {
        await market.close();
    }
});

test('fails when the release notes file does not exist', async () => {
    const dir = makeTempDir();
    const result = await runAction(
        baseEnv(dir, {
            'INPUT_RELEASE-NOTES-FILE': path.join(dir, 'missing.md'),
        }),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Release notes file not found/);
});

test('fails when the release notes file is empty', async () => {
    const dir = makeTempDir();
    const notesFile = path.join(dir, 'empty.md');
    fs.writeFileSync(notesFile, '');
    const result = await runAction(
        baseEnv(dir, {
            'INPUT_RELEASE-NOTES-FILE': notesFile,
        }),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Release notes file is empty/);
});

test('fails when the release notes file is not valid UTF-8', async () => {
    const dir = makeTempDir();
    const notesFile = path.join(dir, 'invalid.md');
    fs.writeFileSync(notesFile, Buffer.from([0xff, 0xfe, 0xfd]));
    const result = await runAction(
        baseEnv(dir, {
            'INPUT_RELEASE-NOTES-FILE': notesFile,
        }),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /not valid UTF-8/);
});

test('fails when the release notes file exceeds the size limit', async () => {
    const dir = makeTempDir();
    const notesFile = path.join(dir, 'oversized.md');
    fs.writeFileSync(notesFile, Buffer.alloc(64 * 1024 + 1, 0x61));
    const result = await runAction(
        baseEnv(dir, {
            'INPUT_RELEASE-NOTES-FILE': notesFile,
        }),
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /exceeds the 65536-byte limit/);
});

test('dry-run performs zero write requests while resolving the listing', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const iconFile = writeImageFile(dir, 'icon.png');
        const shot = writeImageFile(dir, 'shot.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_DRY-RUN': 'true',
                'INPUT_CATEGORY': 'tools',
                'INPUT_ICON-FILE': iconFile,
                'INPUT_SCREENSHOTS': shot,
            }),
        );
        assert.equal(result.code, 0, result.stderr);

        const writes = market.requests.filter((r) => ['PUT', 'POST', 'PATCH', 'DELETE'].includes(r.method));
        assert.equal(writes.length, 0, 'dry-run must not send any write requests');
        assert.ok(market.requests.some((r) => r.method === 'GET'), 'dry-run should still resolve the listing');

        assert.match(result.stdout, /Dry run/);
        assert.match(result.stdout, /No write requests were sent/);
        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, /status[\s\S]*success/);
        assert.match(output, /listing-id[\s\S]*42/);
        assert.match(readFileIfExists(path.join(dir, 'summary.md')), /Dry run/);
    } finally {
        await market.close();
    }
});

test('dry-run reports the publish action that would be skipped when the version exists', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' }));
    try {
        const dir = makeTempDir();
        const result = await runAction(baseEnv(dir, { 'INPUT_API-URL': market.baseUrl, 'INPUT_DRY-RUN': 'true' }));
        assert.equal(result.code, 0, result.stderr);
        assert.equal(market.requests.filter((r) => r.method === 'PUT').length, 0);
        assert.match(result.stdout, /already present, would be skipped/);
    } finally {
        await market.close();
    }
});

test('dry-run still validates local inputs before any network call', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const dir = makeTempDir();
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_DRY-RUN': 'true',
                'INPUT_WASM-FILE': path.join(dir, 'missing.wasm'),
            }),
        );
        assert.equal(result.code, 1);
        assert.match(result.stderr, /WASM file not found/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('rejects an invalid screenshots-mode value', async () => {
    const dir = makeTempDir();
    const result = await runAction(baseEnv(dir, { 'INPUT_SCREENSHOTS-MODE': 'replace' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /screenshots-mode must be one of: add, sync/);
});

test('screenshots-mode sync fails explicitly because the API lacks delete and list endpoints', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const shot = writeImageFile(dir, 'shot.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_SCREENSHOTS': shot,
                'INPUT_SCREENSHOTS-MODE': 'sync',
            }),
        );
        assert.equal(result.code, 1);
        assert.match(result.stderr, /screenshots-mode: sync is not supported/);
        assert.match(result.stderr, /does not expose endpoints to list or delete/);
        assert.equal(market.requests.filter((r) => ['PUT', 'POST', 'PATCH', 'DELETE'].includes(r.method)).length, 0);
    } finally {
        await market.close();
    }
});

test('screenshots-mode add remains the default and appends without deleting', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: '1.2.3' });
        respondJson(res, 200, { screenshots: [] });
    });
    try {
        const dir = makeTempDir();
        const shot = writeImageFile(dir, 'shot.png');
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_VERSION': '',
                'INPUT_WASM-FILE': '',
                'INPUT_SCREENSHOTS': shot,
            }),
        );
        assert.equal(result.code, 0, result.stderr);
        const posts = market.requests.filter((r) => r.method === 'POST');
        assert.equal(posts.length, 1);
        assert.equal(posts[0].url, '/api/plugins/42/screenshots');
        assert.equal(market.requests.filter((r) => r.method === 'DELETE').length, 0);
    } finally {
        await market.close();
    }
});
