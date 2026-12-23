import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { publicKeyOf, signWasm } from '../src/signing.mjs';
import { makeTempDir, readFileIfExists, respondJson, runAction, startMockMarket, writeWasmFile } from './helpers.mjs';

const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const ISSUED_AT = '2026-01-02T03:04:05.000Z';

function baseEnv(dir, overrides = {}) {
    const wasmFile = writeWasmFile(dir);
    return {
        'INPUT_PLUGIN-ID': '42',
        'INPUT_VERSION': '1.2.3',
        'INPUT_WASM-FILE': wasmFile,
        'INPUT_API-TOKEN': 'secret-token',
        'INPUT_TRACK': 'stable',
        'INPUT_EXPECTED-PUBLIC-KEY': '',
        'INPUT_EXPECTED-PLUGIN-NAME': '',
        GITHUB_OUTPUT: path.join(dir, 'output.txt'),
        GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'),
        ...overrides,
    };
}

function signedFile(dir, overrides = {}) {
    const file = path.join(dir, 'signed.wasm');
    const signed = signWasm(
        fs.readFileSync(writeWasmFile(dir, 'unsigned.wasm')),
        {
            marketplace_url: '',
            plugin_id: 0,
            plugin_name: 'MyPlugin',
            version: '1.2.3',
            dev_id: 0,
            dev_name: 'Test Developer',
            is_paid: false,
            user_id: 0,
            license_key: null,
            issued_at: ISSUED_AT,
            ...overrides,
        },
        SEED,
    );
    fs.writeFileSync(file, signed);
    return file;
}

test('publishes a verified signed release and exposes verification outputs', async () => {
    const market = await startMockMarket((req, res) => {
        if (req.method === 'GET') return respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null });
        respondJson(res, 200, { ok: true });
    });
    try {
        const dir = makeTempDir();
        const file = signedFile(dir);
        const result = await runAction(
            baseEnv(dir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_WASM-FILE': file,
                'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
                'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin',
            }),
        );
        assert.equal(result.code, 0, result.stderr);
        assert.equal(market.requests.filter((request) => request.method === 'PUT').length, 1);
        const output = readFileIfExists(path.join(dir, 'output.txt'));
        assert.match(output, new RegExp(`verified-public-key[\\s\\S]*${publicKeyOf(SEED)}`));
        assert.match(output, /verified-issued-at[\s\S]*2026-01-02T03:04:05.000Z/);
        assert.match(output, /wasm-sha256[\s\S]*[0-9a-f]{64}/);
    } finally {
        await market.close();
    }
});

test('rejects invalid signatures before any Market request', async () => {
    const market = await startMockMarket((req, res) => respondJson(res, 200, { id: 42, name: 'MyPlugin', version: null }));
    try {
        const unsignedDir = makeTempDir();
        const unsigned = await runAction(
            baseEnv(unsignedDir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
                'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin',
            }),
        );
        assert.equal(unsigned.code, 1);
        assert.match(unsigned.stderr, /file is not signed/);
        assert.equal(market.requests.length, 0);

        const wrongKeyDir = makeTempDir();
        const wrongKey = await runAction(
            baseEnv(wrongKeyDir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_WASM-FILE': signedFile(wrongKeyDir),
                'INPUT_EXPECTED-PUBLIC-KEY': '0'.repeat(64),
                'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin',
            }),
        );
        assert.equal(wrongKey.code, 1);
        assert.match(wrongKey.stderr, /unexpected signer/);
        assert.equal(market.requests.length, 0);

        const wrongNameDir = makeTempDir();
        const wrongName = await runAction(
            baseEnv(wrongNameDir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_WASM-FILE': signedFile(wrongNameDir),
                'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
                'INPUT_EXPECTED-PLUGIN-NAME': 'OtherPlugin',
            }),
        );
        assert.equal(wrongName.code, 1);
        assert.match(wrongName.stderr, /plugin name is "MyPlugin", expected "OtherPlugin"/);
        assert.equal(market.requests.length, 0);

        const wrongVersionDir = makeTempDir();
        const wrongVersion = await runAction(
            baseEnv(wrongVersionDir, {
                'INPUT_API-URL': market.baseUrl,
                'INPUT_WASM-FILE': signedFile(wrongVersionDir),
                'INPUT_VERSION': '9.9.9',
                'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
                'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin',
            }),
        );
        assert.equal(wrongVersion.code, 1);
        assert.match(wrongVersion.stderr, /version is "1.2.3", expected "9.9.9"/);
        assert.equal(market.requests.length, 0);
    } finally {
        await market.close();
    }
});

test('validates verification input combinations before Market access', async () => {
    const dir = makeTempDir();
    const missingName = await runAction(baseEnv(dir, { 'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED) }));
    assert.equal(missingName.code, 1);
    assert.match(missingName.stderr, /expected-plugin-name is required/);

    const missingPublish = await runAction(
        baseEnv(dir, {
            'INPUT_VERSION': '',
            'INPUT_WASM-FILE': '',
            'INPUT_CATEGORY': 'tools',
            'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
            'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin',
        }),
    );
    assert.equal(missingPublish.code, 1);
    assert.match(missingPublish.stderr, /expected-public-key requires version and wasm-file/);

    const missingKey = await runAction(baseEnv(dir, { 'INPUT_EXPECTED-PLUGIN-NAME': 'MyPlugin' }));
    assert.equal(missingKey.code, 1);
    assert.match(missingKey.stderr, /expected-plugin-name requires expected-public-key/);
});
