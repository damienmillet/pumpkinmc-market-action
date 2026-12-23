import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { generateKeyPair, publicKeyOf, signWasm, verifyWasm } from '../src/signing.mjs';
import { appendCustomSections, customSection, parseSections, stripSignature } from '../src/wasm.mjs';
import { verifySignatureFile } from '../src/verify-signature.mjs';
import { makeTempDir } from './helpers.mjs';

const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const METADATA = {
    marketplace_url: '',
    plugin_id: 0,
    plugin_name: 'demo',
    version: '1.2.3',
    dev_id: 0,
    dev_name: 'Test Developer',
    is_paid: false,
    user_id: 0,
    license_key: null,
    issued_at: '2026-01-02T03:04:05.000Z',
};

function minimalWasm() {
    return Buffer.concat([
        Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
        Buffer.from([0x01, 0x04, 0x01, 0x60, 0x00, 0x00]),
        customSection('name', Buffer.from('hello')),
    ]);
}

function signedMetadata(json) {
    const wasm = minimalWasm();
    const metadata = Buffer.from(json);
    const key = createPrivateKey({
        key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(SEED, 'hex')]),
        format: 'der',
        type: 'pkcs8',
    });
    const signature = sign(null, Buffer.concat([wasm, metadata]), key);
    return appendCustomSections(wasm, [
        ['pumpkin.metadata', metadata],
        [
            'wasm_signature',
            Buffer.from(
                JSON.stringify({
                    version: 1,
                    algorithm: 'Ed25519',
                    public_key_hex: publicKeyOf(SEED),
                    signature_hex: signature.toString('hex'),
                }),
            ),
        ],
    ]);
}

test('derives and generates Ed25519 keys', () => {
    const seed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
    assert.equal(publicKeyOf(seed), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    const pair = generateKeyPair();
    assert.match(pair.secretKeyHex, /^[0-9a-f]{64}$/);
    assert.match(pair.publicKeyHex, /^[0-9a-f]{64}$/);
    assert.equal(publicKeyOf(pair.secretKeyHex), pair.publicKeyHex);
    assert.throws(() => publicKeyOf('not-a-key'), /invalid signing key/);
});

test('signs deterministic metadata and verifies the trusted signer', () => {
    const wasm = minimalWasm();
    const signed = signWasm(wasm, METADATA, SEED);
    assert.deepEqual(signWasm(wasm, METADATA, SEED), signed);
    assert.deepEqual(signed.subarray(0, wasm.length), wasm);
    const sections = parseSections(signed);
    assert.deepEqual(sections.slice(-2).map((section) => section.name), ['pumpkin.metadata', 'wasm_signature']);
    const metadataJson = Buffer.from(sections.at(-2).data).toString('utf8');
    assert.deepEqual(Object.keys(JSON.parse(metadataJson)), [
        'marketplace_url',
        'plugin_id',
        'plugin_name',
        'version',
        'dev_id',
        'dev_name',
        'is_paid',
        'user_id',
        'license_key',
        'issued_at',
    ]);
    const envelope = JSON.parse(Buffer.from(sections.at(-1).data).toString('utf8'));
    assert.equal(envelope.version, 1);
    assert.equal(envelope.algorithm, 'Ed25519');
    assert.equal(envelope.public_key_hex, publicKeyOf(SEED));
    assert.match(envelope.signature_hex, /^[0-9a-f]{128}$/);
    const result = verifyWasm(signed, publicKeyOf(SEED).toUpperCase());
    assert.equal(result.valid, true, result.error);
    assert.equal(result.metadata.plugin_name, 'demo');
    assert.equal(result.metadata.version, '1.2.3');
    assert.equal(result.metadata.plugin_id, 0n);
    assert.equal(result.publicKeyHex, publicKeyOf(SEED));
});

test('re-signing replaces trailing signing sections', () => {
    const wasm = minimalWasm();
    const signed = signWasm(wasm, METADATA, SEED);
    const other = generateKeyPair();
    const resigned = signWasm(signed, { ...METADATA, version: '9.9.9' }, other.secretKeyHex);
    const names = parseSections(resigned).map((section) => section.name);
    assert.equal(names.filter((name) => name === 'pumpkin.metadata').length, 1);
    assert.equal(names.filter((name) => name === 'wasm_signature').length, 1);
    assert.equal(verifyWasm(resigned, other.publicKeyHex).valid, true);
    assert.equal(verifyWasm(resigned).metadata.version, '9.9.9');
    assert.deepEqual(stripSignature(resigned).clean, wasm);
});

test('preserves exact signed 64-bit metadata IDs', () => {
    const signed = signWasm(
        minimalWasm(),
        {
            ...METADATA,
            plugin_id: 9223372036854775807n,
            dev_id: -9223372036854775808n,
            user_id: 9007199254740993n,
        },
        SEED,
    );
    const result = verifyWasm(signed);
    assert.equal(result.valid, true, result.error);
    assert.equal(result.metadata.plugin_id, 9223372036854775807n);
    assert.equal(result.metadata.dev_id, -9223372036854775808n);
    assert.equal(result.metadata.user_id, 9007199254740993n);
    assert.throws(() => signWasm(minimalWasm(), { ...METADATA, plugin_id: 1n << 63n }, SEED), /signed 64-bit/);
    assert.throws(() => signWasm(minimalWasm(), { ...METADATA, plugin_id: Number.MAX_SAFE_INTEGER + 1 }, SEED), /safe integer/);
});

test('rejects invalid keys, metadata, and WASM before signing', () => {
    assert.throws(() => signWasm(minimalWasm(), METADATA, 'abcd'), /invalid signing key/);
    assert.throws(() => signWasm(Buffer.from('not wasm'), METADATA, SEED), /not a WebAssembly/);
    assert.throws(() => signWasm(minimalWasm(), { ...METADATA, version: 1 }, SEED), /metadata.version must be/);
    assert.throws(() => signWasm(minimalWasm(), { ...METADATA, is_paid: 'false' }, SEED), /metadata.is_paid must be/);
});

test('rejects unsigned, tampered, wrong-key, and malformed signed files', () => {
    const wasm = minimalWasm();
    const signed = signWasm(wasm, METADATA, SEED);
    assert.equal(verifyWasm(wasm).signed, false);
    assert.equal(verifyWasm(Buffer.from('not wasm')).valid, false);
    const tampered = Buffer.from(signed);
    tampered[11] ^= 0xff;
    assert.equal(verifyWasm(tampered).valid, false);
    const other = generateKeyPair();
    const wrongKey = verifyWasm(signWasm(wasm, METADATA, other.secretKeyHex), publicKeyOf(SEED));
    assert.equal(wrongKey.valid, false);
    assert.match(wrongKey.error, /unexpected signer/);
    const missingMetadata = signedMetadata('{}');
    assert.equal(verifyWasm(missingMetadata).valid, false);
    assert.match(verifyWasm(missingMetadata).error, /metadata/);
    const invalidId = signedMetadata(JSON.stringify(METADATA).replace('"plugin_id":0', '"plugin_id":1.0'));
    assert.equal(verifyWasm(invalidId).valid, false);
    const { clean, trailing } = stripSignature(signed);
    const malformedEnvelope = appendCustomSections(clean, [
        ['pumpkin.metadata', trailing[0].data],
        ['wasm_signature', Buffer.from('{"version":2}')],
    ]);
    assert.equal(verifyWasm(malformedEnvelope).valid, false);
});

test('parses custom sections and rejects malformed framing', () => {
    const section = customSection('x', Buffer.alloc(300));
    assert.deepEqual([...section.subarray(0, 4)], [0x00, 0xae, 0x02, 0x01]);
    assert.equal(parseSections(Buffer.concat([minimalWasm(), section])).at(-1).data.length, 300);
    assert.throws(() => parseSections(Buffer.from('nope')), /not a WebAssembly/);
    assert.throws(() => parseSections(minimalWasm().subarray(0, 12)), /past the end/);
    assert.throws(
        () => parseSections(Buffer.concat([minimalWasm().subarray(0, 8), Buffer.from([0x00, 0x02, 0x05, 0x61])])),
        /name longer/,
    );
});

test('verifySignatureFile checks name, version, and SHA-256', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'plugin.wasm');
    const signed = signWasm(minimalWasm(), METADATA, SEED);
    fs.writeFileSync(file, signed);
    const result = verifySignatureFile(file, {
        expectedPublicKey: publicKeyOf(SEED),
        expectedPluginName: 'demo',
        expectedVersion: '1.2.3',
    });
    assert.equal(result.sha256, createHash('sha256').update(signed).digest('hex'));
    assert.throws(
        () => verifySignatureFile(file, { expectedPublicKey: publicKeyOf(SEED), expectedPluginName: 'other', expectedVersion: '1.2.3' }),
        /plugin name is "demo", expected "other"/,
    );
    assert.throws(
        () => verifySignatureFile(file, { expectedPublicKey: publicKeyOf(SEED), expectedPluginName: 'demo', expectedVersion: '9.9.9' }),
        /version is "1.2.3", expected "9.9.9"/,
    );
    assert.throws(
        () => verifySignatureFile(file, { expectedPublicKey: 'bad', expectedPluginName: 'demo', expectedVersion: '1.2.3' }),
        /expected-public-key must be/,
    );
});
