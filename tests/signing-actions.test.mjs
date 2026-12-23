import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { publicKeyOf, signWasm, verifyWasm } from '../src/signing.mjs';
import { customSection, stripSignature } from '../src/wasm.mjs';

const signEntrypoint = path.resolve(import.meta.dirname, '../actions/sign-pumpkin-plugin/src/index.mjs');
const verifyEntrypoint = path.resolve(import.meta.dirname, '../actions/verify-pumpkin-plugin/src/index.mjs');
const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const ISSUED_AT = '2026-01-02T03:04:05.000Z';
const tempDirs = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function minimalWasm() {
    return Buffer.concat([
        Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
        Buffer.from([0x01, 0x04, 0x01, 0x60, 0x00, 0x00]),
        customSection('name', Buffer.from('fixture')),
    ]);
}

function metadata(overrides = {}) {
    return {
        marketplace_url: '',
        plugin_id: 0,
        plugin_name: 'TestPlugin',
        version: '1.2.3',
        dev_id: 0,
        dev_name: 'Test Developer',
        is_paid: false,
        user_id: 0,
        license_key: null,
        issued_at: ISSUED_AT,
        ...overrides,
    };
}

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-actions-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'plugin.wasm');
    const original = minimalWasm();
    fs.writeFileSync(file, original);
    return { dir, file, original };
}

function run(entrypoint, dir, inputs) {
    const outputFile = path.join(dir, 'github-output.txt');
    const summaryFile = path.join(dir, 'summary.md');
    fs.writeFileSync(outputFile, '');
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (key.startsWith('INPUT_') || key === 'GITHUB_OUTPUT' || key === 'GITHUB_STEP_SUMMARY') delete env[key];
    }
    const result = spawnSync(process.execPath, [entrypoint], {
        cwd: dir,
        env: { ...env, ...inputs, GITHUB_OUTPUT: outputFile, GITHUB_STEP_SUMMARY: summaryFile },
        encoding: 'utf8',
    });
    return {
        code: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        outputs: fs.readFileSync(outputFile, 'utf8'),
        summary: fs.existsSync(summaryFile) ? fs.readFileSync(summaryFile, 'utf8') : '',
    };
}

function signInputs(overrides = {}) {
    return {
        'INPUT_PLUGIN-NAME': 'TestPlugin',
        INPUT_VERSION: '1.2.3',
        'INPUT_WASM-FILE': 'plugin.wasm',
        'INPUT_DEVELOPER-NAME': 'Test Developer',
        'INPUT_SIGNING-KEY': SEED,
        'INPUT_ISSUED-AT': ISSUED_AT,
        ...overrides,
    };
}

function verifyInputs(overrides = {}) {
    return {
        'INPUT_WASM-FILE': 'plugin.wasm',
        'INPUT_EXPECTED-PUBLIC-KEY': publicKeyOf(SEED),
        'INPUT_PLUGIN-NAME': 'TestPlugin',
        INPUT_VERSION: '1.2.3',
        'INPUT_MARKET-OUTPUT-FILE': '',
        ...overrides,
    };
}

test('sign action signs, verifies, refreshes checksum, and writes outputs', () => {
    const { dir, file, original } = fixture();
    fs.writeFileSync(`${file}.sha256`, 'stale\n');
    const result = run(signEntrypoint, dir, signInputs());
    assert.equal(result.code, 0, result.stderr);
    const signed = fs.readFileSync(file);
    assert.notDeepEqual(signed, original);
    const verification = verifyWasm(signed, publicKeyOf(SEED));
    assert.equal(verification.valid, true, verification.error);
    assert.equal(verification.metadata.plugin_name, 'TestPlugin');
    assert.equal(verification.metadata.version, '1.2.3');
    assert.equal(verification.metadata.dev_name, 'Test Developer');
    const digest = createHash('sha256').update(signed).digest('hex');
    assert.equal(fs.readFileSync(`${file}.sha256`, 'utf8'), `${digest}  plugin.wasm\n`);
    assert.match(result.outputs, new RegExp(`public-key<<[\\s\\S]*${publicKeyOf(SEED)}`));
    assert.match(result.outputs, new RegExp(`sha256<<[\\s\\S]*${digest}`));
    assert.match(result.outputs, /issued-at<<[\s\S]*2026-01-02T03:04:05.000Z/);
    assert.match(result.summary, /Pumpkin plugin signed/);
    assert.ok(!`${result.stdout}${result.stderr}${result.outputs}${result.summary}`.includes(SEED));
});

test('sign action leaves files unchanged on invalid input', () => {
    const { dir, file, original } = fixture();
    const badKey = run(signEntrypoint, dir, signInputs({ 'INPUT_SIGNING-KEY': 'bad' }));
    assert.equal(badKey.code, 1);
    assert.match(badKey.stderr, /invalid signing key/);
    assert.deepEqual(fs.readFileSync(file), original);
    fs.writeFileSync(file, 'not wasm');
    const badWasm = run(signEntrypoint, dir, signInputs());
    assert.equal(badWasm.code, 1);
    assert.match(badWasm.stderr, /not a WebAssembly/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'not wasm');
});

test('verify action checks metadata and writes a clean Market component', () => {
    const { dir, file, original } = fixture();
    const signed = signWasm(original, metadata(), SEED);
    fs.writeFileSync(file, signed);
    const result = run(verifyEntrypoint, dir, verifyInputs({ 'INPUT_MARKET-OUTPUT-FILE': 'market/plugin.wasm' }));
    assert.equal(result.code, 0, result.stderr);
    const clean = fs.readFileSync(path.join(dir, 'market/plugin.wasm'));
    assert.deepEqual(clean, original);
    assert.deepEqual(clean, stripSignature(signed).clean);
    const digest = createHash('sha256').update(signed).digest('hex');
    const marketDigest = createHash('sha256').update(clean).digest('hex');
    assert.match(result.outputs, /verified-count<<[\s\S]*\n1\n/);
    assert.match(result.outputs, /plugin-name<<[\s\S]*TestPlugin/);
    assert.match(result.outputs, /developer-name<<[\s\S]*Test Developer/);
    assert.match(result.outputs, new RegExp(`sha256<<[\\s\\S]*${digest}`));
    assert.match(result.outputs, new RegExp(`market-sha256<<[\\s\\S]*${marketDigest}`));
    assert.match(result.outputs, /market-output-file<<[\s\S]*market\/plugin\.wasm/);
    assert.match(result.summary, /signature verified/);
});

test('verify action rejects unsigned, wrong-key, wrong-name, and wrong-version files', () => {
    const { dir, file, original } = fixture();
    const unsigned = run(verifyEntrypoint, dir, verifyInputs());
    assert.equal(unsigned.code, 1);
    assert.match(unsigned.stderr, /file is not signed/);
    fs.writeFileSync(file, signWasm(original, metadata(), SEED));
    const wrongKey = run(verifyEntrypoint, dir, verifyInputs({ 'INPUT_EXPECTED-PUBLIC-KEY': '0'.repeat(64) }));
    assert.equal(wrongKey.code, 1);
    assert.match(wrongKey.stderr, /unexpected signer/);
    const wrongName = run(verifyEntrypoint, dir, verifyInputs({ 'INPUT_PLUGIN-NAME': 'OtherPlugin' }));
    assert.equal(wrongName.code, 1);
    assert.match(wrongName.stderr, /plugin name is "TestPlugin", expected "OtherPlugin"/);
    const wrongVersion = run(verifyEntrypoint, dir, verifyInputs({ INPUT_VERSION: '9.9.9' }));
    assert.equal(wrongVersion.code, 1);
    assert.match(wrongVersion.stderr, /version is "1.2.3", expected "9.9.9"/);
    const malformedKey = run(verifyEntrypoint, dir, verifyInputs({ 'INPUT_EXPECTED-PUBLIC-KEY': 'bad' }));
    assert.equal(malformedKey.code, 1);
    assert.match(malformedKey.stderr, /expected-public-key must be/);
    assert.equal(fs.existsSync(path.join(dir, 'market/plugin.wasm')), false);
});

test('verify action refuses to overwrite the signed input', () => {
    const { dir, file, original } = fixture();
    const signed = signWasm(original, metadata(), SEED);
    fs.writeFileSync(file, signed);
    const result = run(verifyEntrypoint, dir, verifyInputs({ 'INPUT_MARKET-OUTPUT-FILE': 'plugin.wasm' }));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /market-output-file must differ from wasm-file/);
    assert.deepEqual(fs.readFileSync(file), signed);
    assert.equal(result.outputs, '');
});
