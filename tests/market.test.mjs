import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import {
    MARKET_URL,
    findListingById,
    findListingByName,
    imageContentType,
    marketUrl,
    publishVersion,
    updateListing,
    uploadScreenshots,
} from '../src/market.mjs';
import { makeTempDir, respondJson, startMockMarket, writeImageFile, writeWasmFile } from './helpers.mjs';

test('marketUrl defaults to the public Market URL', () => {
    assert.equal(marketUrl(''), MARKET_URL);
    assert.equal(marketUrl('   '), MARKET_URL);
});

test('marketUrl strips trailing slashes', () => {
    assert.equal(marketUrl('https://market.pumpkinmc.org/'), 'https://market.pumpkinmc.org');
});

test('marketUrl allows https and loopback http only', () => {
    assert.equal(marketUrl('https://example.com'), 'https://example.com');
    assert.equal(marketUrl('http://127.0.0.1:1234'), 'http://127.0.0.1:1234');
    assert.equal(marketUrl('http://localhost:1234'), 'http://localhost:1234');
    assert.throws(() => marketUrl('http://example.com'), /must use https/);
    assert.throws(() => marketUrl('not-a-url'), /must be an absolute URL/);
});

test('findListingById returns the listing on 200', async () => {
    const market = await startMockMarket((req, res) => {
        assert.equal(req.method, 'GET');
        assert.equal(req.url, '/api/v1/rest/plugins/42');
        respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
    });
    try {
        const listing = await findListingById(market.baseUrl, '42');
        assert.deepEqual(listing, { id: 42, name: 'MyPlugin', version: null });
    } finally {
        await market.close();
    }
});

test('findListingById returns undefined on 404', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 404, { error: 'not found' }));
    try {
        assert.equal(await findListingById(market.baseUrl, 'nope'), undefined);
    } finally {
        await market.close();
    }
});

test('findListingById throws on server error', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 500, { error: 'boom' }));
    try {
        await assert.rejects(findListingById(market.baseUrl, '42'), /\(500\)/);
    } finally {
        await market.close();
    }
});

test('findListingById rejects invalid JSON and invalid shapes', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.url.endsWith('/bad-json')) return respondJson(res, 200, 'not json');
        respondJson(res, 200, { foo: 'bar' });
    });
    try {
        await assert.rejects(findListingById(market.baseUrl, 'bad-json'), /not valid JSON/);
        await assert.rejects(findListingById(market.baseUrl, 'bad-shape'), /not a valid listing/);
    } finally {
        await market.close();
    }
});

test('findListingByName matches an exact name case-insensitively across pages', async () => {
    const market = await startMockMarket((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        assert.equal(url.pathname, '/api/v1/rest/plugins');
        assert.equal(url.searchParams.get('q'), 'MyPlugin');
        const page = Number(url.searchParams.get('page'));
        if (page === 1) {
            const listings = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `Other${i}`, version: '1.0.0' }));
            respondJson(res, 200, listings);
        } else {
            respondJson(res, 200, [{ id: 7, name: 'myplugin', version: '1.0.0' }]);
        }
    });
    try {
        const listing = await findListingByName(market.baseUrl, 'MyPlugin', 'secret');
        assert.equal(listing.id, 7);
        assert.equal(market.requests.length, 2);
    } finally {
        await market.close();
    }
});

test('findListingByName returns undefined when nothing matches', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, [{ id: 1, name: 'Other', version: '1.0.0' }]));
    try {
        assert.equal(await findListingByName(market.baseUrl, 'MyPlugin', 'secret'), undefined);
    } finally {
        await market.close();
    }
});

test('findListingByName throws on ambiguous names', async () => {
    const market = await startMockMarket((req, res) =>
        respondJson(res, 200, [
            { id: 1, name: 'MyPlugin', version: '1.0.0' },
            { id: 2, name: 'myplugin', version: '2.0.0' },
        ]),
    );
    try {
        await assert.rejects(findListingByName(market.baseUrl, 'MyPlugin', 'secret'), /multiple listings/);
    } finally {
        await market.close();
    }
});

test('findListingByName throws when search keeps returning full pages without a match', async () => {
    const market = await startMockMarket((req, res) => {
        const listings = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `Other${i}`, version: '1.0.0' }));
        respondJson(res, 200, listings);
    });
    try {
        await assert.rejects(findListingByName(market.baseUrl, 'MyPlugin', 'secret'), /use plugin-id instead/);
        assert.equal(market.requests.length, 10);
    } finally {
        await market.close();
    }
});

test('findListingByName throws on search failure', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 500, { error: 'boom' }));
    try {
        await assert.rejects(findListingByName(market.baseUrl, 'MyPlugin', 'secret'), /Could not search Market plugins \(500\)/);
    } finally {
        await market.close();
    }
});

test('publishVersion uploads the wasm file and metadata with a Bearer token', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await publishVersion(
            market.baseUrl,
            { id: 42, name: 'MyPlugin' },
            { version: '1.2.3', track: 'beta', releaseNotes: 'Fixes', wasmFile, token: 'secret-token' },
        );
        assert.equal(market.requests.length, 1);
        const request = market.requests[0];
        assert.equal(request.method, 'PUT');
        assert.equal(request.url, '/api/plugins/42');
        assert.equal(request.headers.authorization, 'Bearer secret-token');
        assert.match(request.headers['content-type'], /^multipart\/form-data; boundary=/);
        const body = request.body.toString('latin1');
        assert.match(body, /name="wasm"/);
        assert.match(body, /application\/wasm/);
        assert.match(body, /name="metadata"/);
        assert.ok(body.includes('{"version":"1.2.3","track":"beta","releaseNotes":"Fixes"}'));
        assert.ok(request.body.includes(Buffer.from([0x00, 0x61, 0x73, 0x6d])));
    } finally {
        await market.close();
    }
});

test('publishVersion omits empty release notes', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await publishVersion(
            market.baseUrl,
            { id: 42, name: 'MyPlugin' },
            { version: '1.2.3', track: 'stable', releaseNotes: '', wasmFile, token: 'secret-token' },
        );
        const body = market.requests[0].body.toString('latin1');
        assert.ok(body.includes('{"version":"1.2.3","track":"stable"}'));
        assert.ok(!body.includes('releaseNotes'));
    } finally {
        await market.close();
    }
});

test('publishVersion throws on API error and redacts the token', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);
    const market = await startMockMarket((req, res) => respondJson(res, 500, 'failure with secret-token inside'));
    try {
        await assert.rejects(
            publishVersion(
                market.baseUrl,
                { id: 42, name: 'MyPlugin' },
                { version: '1.2.3', track: 'stable', releaseNotes: '', wasmFile, token: 'secret-token' },
            ),
            (error) => {
                assert.match(error.message, /\(500\)/);
                assert.ok(!error.message.includes('secret-token'));
                assert.ok(error.message.includes('[redacted]'));
                return true;
            },
        );
    } finally {
        await market.close();
    }
});

test('publishVersion resolves the wasm file relative to the caller cwd', async () => {
    const dir = makeTempDir();
    writeWasmFile(dir, 'relative.wasm');
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await publishVersion(
            market.baseUrl,
            { id: 42, name: 'MyPlugin' },
            {
                version: '1.2.3',
                track: 'stable',
                releaseNotes: '',
                wasmFile: path.relative(process.cwd(), path.join(dir, 'relative.wasm')),
                token: 'secret-token',
            },
        );
        assert.equal(market.requests.length, 1);
    } finally {
        await market.close();
    }
});

test('updateListing sends metadata only, without a wasm part', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await updateListing(market.baseUrl, { id: 42, name: 'MyPlugin' }, { metadata: { category: 'tools' } }, 'secret-token');
        assert.equal(market.requests.length, 1);
        const request = market.requests[0];
        assert.equal(request.method, 'PUT');
        assert.equal(request.url, '/api/plugins/42');
        assert.equal(request.headers.authorization, 'Bearer secret-token');
        assert.match(request.headers['content-type'], /^multipart\/form-data; boundary=/);
        const body = request.body.toString('latin1');
        assert.match(body, /name="metadata"/);
        assert.ok(body.includes('{"category":"tools"}'));
        assert.ok(!body.includes('name="wasm"'));
    } finally {
        await market.close();
    }
});

test('updateListing throws on API error and redacts the token', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 500, 'failure with secret-token inside'));
    try {
        await assert.rejects(
            updateListing(market.baseUrl, { id: 42, name: 'MyPlugin' }, { metadata: { category: 'tools' } }, 'secret-token'),
            (error) => {
                assert.match(error.message, /Market update for MyPlugin failed \(500\)/);
                assert.ok(!error.message.includes('secret-token'));
                assert.ok(error.message.includes('[redacted]'));
                return true;
            },
        );
    } finally {
        await market.close();
    }
});

test('imageContentType supports common image formats and rejects others', () => {
    assert.equal(imageContentType('icon.png'), 'image/png');
    assert.equal(imageContentType('icon.PNG'), 'image/png');
    assert.equal(imageContentType('photo.jpg'), 'image/jpeg');
    assert.equal(imageContentType('photo.jpeg'), 'image/jpeg');
    assert.equal(imageContentType('photo.webp'), 'image/webp');
    assert.equal(imageContentType('anim.gif'), 'image/gif');
    assert.throws(() => imageContentType('notes.txt'), /Unsupported image format/);
});

test('updateListing sends an icon only', async () => {
    const dir = makeTempDir();
    const iconFile = writeImageFile(dir, 'icon.png');
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await updateListing(market.baseUrl, { id: 42, name: 'MyPlugin' }, { metadata: null, iconFile }, 'secret-token');
        const request = market.requests[0];
        assert.equal(request.method, 'PUT');
        assert.equal(request.url, '/api/plugins/42');
        const body = request.body.toString('latin1');
        assert.match(body, /name="preview_image"/);
        assert.match(body, /image\/png/);
        assert.ok(!body.includes('name="metadata"'));
        assert.ok(!body.includes('name="wasm"'));
    } finally {
        await market.close();
    }
});

test('updateListing sends metadata and icon together', async () => {
    const dir = makeTempDir();
    const iconFile = writeImageFile(dir, 'icon.png');
    const market = await startMockMarket((req, res) => respondJson(res, 200, { ok: true }));
    try {
        await updateListing(
            market.baseUrl,
            { id: 42, name: 'MyPlugin' },
            { metadata: { category: 'tools' }, iconFile },
            'secret-token',
        );
        const body = market.requests[0].body.toString('latin1');
        assert.match(body, /name="metadata"/);
        assert.ok(body.includes('{"category":"tools"}'));
        assert.match(body, /name="preview_image"/);
    } finally {
        await market.close();
    }
});

test('updateListing requires metadata or an icon', async () => {
    await assert.rejects(
        updateListing('http://127.0.0.1:1', { id: 42, name: 'MyPlugin' }, { metadata: null, iconFile: null }, 'token'),
        /requires metadata or an icon file/,
    );
});

test('uploadScreenshots posts every file as a screenshots part', async () => {
    const dir = makeTempDir();
    const first = writeImageFile(dir, 'first.png');
    const second = writeImageFile(dir, 'second.png');
    const market = await startMockMarket((req, res) => respondJson(res, 200, { screenshots: [] }));
    try {
        await uploadScreenshots(market.baseUrl, { id: 42, name: 'MyPlugin' }, [first, second], 'secret-token');
        assert.equal(market.requests.length, 1);
        const request = market.requests[0];
        assert.equal(request.method, 'POST');
        assert.equal(request.url, '/api/plugins/42/screenshots');
        assert.equal(request.headers.authorization, 'Bearer secret-token');
        const body = request.body.toString('latin1');
        assert.equal(body.match(/name="screenshots"/g).length, 2);
        assert.match(body, /filename="first\.png"/);
        assert.match(body, /filename="second\.png"/);
    } finally {
        await market.close();
    }
});

test('uploadScreenshots throws on API error and redacts the token', async () => {
    const dir = makeTempDir();
    const file = writeImageFile(dir, 'shot.png');
    const market = await startMockMarket((req, res) => respondJson(res, 500, 'failure with secret-token inside'));
    try {
        await assert.rejects(
            uploadScreenshots(market.baseUrl, { id: 42, name: 'MyPlugin' }, [file], 'secret-token'),
            (error) => {
                assert.match(error.message, /Market screenshot upload for MyPlugin failed \(500\)/);
                assert.ok(!error.message.includes('secret-token'));
                assert.ok(error.message.includes('[redacted]'));
                return true;
            },
        );
    } finally {
        await market.close();
    }
});
