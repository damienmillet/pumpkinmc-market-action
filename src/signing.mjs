import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { appendCustomSections, METADATA_SECTION, SIGNATURE_SECTION, stripSignature } from './wasm.mjs';

const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const SECRET_PATTERN = /^[0-9a-fA-F]{64}$/;
const PUBLIC_PATTERN = /^[0-9a-fA-F]{64}$/;
const SIGNATURE_PATTERN = /^[0-9a-fA-F]{128}$/;
const SIGNATURE_SECTIONS = [SIGNATURE_SECTION, 'pumpkin.signature'];
const ID_FIELDS = ['plugin_id', 'dev_id', 'user_id'];
const MIN_I64 = -(1n << 63n);
const MAX_I64 = (1n << 63n) - 1n;

function secretKey(secretKeyHex) {
    if (typeof secretKeyHex !== 'string' || !SECRET_PATTERN.test(secretKeyHex.trim())) {
        throw new Error('invalid signing key: expected a 32-byte Ed25519 seed as 64 hex characters');
    }
    const der = Buffer.concat([PKCS8_PREFIX, Buffer.from(secretKeyHex.trim(), 'hex')]);
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

function rawPublicKey(key) {
    return createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length).toString('hex');
}

export function publicKeyOf(secretKeyHex) {
    return rawPublicKey(secretKey(secretKeyHex));
}

export function generateKeyPair() {
    const { privateKey } = generateKeyPairSync('ed25519');
    const der = privateKey.export({ format: 'der', type: 'pkcs8' });
    return {
        secretKeyHex: der.subarray(PKCS8_PREFIX.length).toString('hex'),
        publicKeyHex: rawPublicKey(privateKey),
    };
}

export function signWasm(wasm, metadata, secretKeyHex) {
    const key = secretKey(secretKeyHex);
    const { clean } = stripSignature(wasm);
    const fields = [
        ['marketplace_url', serializeString(metadata.marketplace_url, 'marketplace_url')],
        ['plugin_id', serializeMetadataId(metadata.plugin_id, 'plugin_id')],
        ['plugin_name', serializeString(metadata.plugin_name, 'plugin_name')],
        ['version', serializeString(metadata.version, 'version')],
        ['dev_id', serializeMetadataId(metadata.dev_id, 'dev_id')],
        ['dev_name', serializeString(metadata.dev_name, 'dev_name')],
        ['is_paid', serializeBoolean(metadata.is_paid, 'is_paid')],
        ['user_id', serializeMetadataId(metadata.user_id, 'user_id')],
    ];
    if (metadata.license_key !== undefined) {
        const licenseKey = metadata.license_key;
        fields.push([
            'license_key',
            licenseKey === null ? 'null' : serializeString(licenseKey, 'license_key', 'a string or null'),
        ]);
    }
    fields.push(['issued_at', serializeString(metadata.issued_at, 'issued_at')]);
    const metadataJson = Buffer.from(
        `{${fields.map(([name, value]) => `${JSON.stringify(name)}:${value}`).join(',')}}`,
        'utf8',
    );
    const signature = sign(null, Buffer.concat([clean, metadataJson]), key);
    const envelope = Buffer.from(
        JSON.stringify({
            version: 1,
            algorithm: 'Ed25519',
            public_key_hex: rawPublicKey(key),
            signature_hex: signature.toString('hex'),
        }),
        'utf8',
    );
    return appendCustomSections(clean, [
        [METADATA_SECTION, metadataJson],
        [SIGNATURE_SECTION, envelope],
    ]);
}

function serializeString(value, field, expected = 'a string') {
    if (typeof value !== 'string') throw new Error(`metadata.${field} must be ${expected}`);
    return JSON.stringify(value);
}

function serializeBoolean(value, field) {
    if (typeof value !== 'boolean') throw new Error(`metadata.${field} must be a boolean`);
    return String(value);
}

function serializeMetadataId(value, field) {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
        throw new Error(`metadata.${field} must be a safe integer or bigint`);
    }
    if (typeof value !== 'number' && typeof value !== 'bigint') {
        throw new Error(`metadata.${field} must be a safe integer or bigint`);
    }
    const id = typeof value === 'bigint' ? value : BigInt(value);
    if (id < MIN_I64 || id > MAX_I64) throw new Error(`metadata.${field} must be a signed 64-bit integer`);
    return id.toString();
}

function parseJson(data, metadataIds = false) {
    try {
        const invalidIds = new WeakSet();
        const value = JSON.parse(Buffer.from(data).toString('utf8'), function (key, field, context) {
            if (metadataIds && ID_FIELDS.includes(key) && typeof field === 'number') {
                const source = context?.source;
                if (!source || !/^-?\d+$/.test(source)) {
                    invalidIds.add(this);
                    return field;
                }
                const id = BigInt(source);
                if (id < MIN_I64 || id > MAX_I64) invalidIds.add(this);
                else return id;
            }
            return field;
        });
        return typeof value === 'object' && value !== null && !Array.isArray(value) && !invalidIds.has(value)
            ? value
            : undefined;
    } catch {
        return undefined;
    }
}

function isSigningMetadata(value) {
    if (!value) return false;
    return (
        ['marketplace_url', 'plugin_name', 'version', 'dev_name', 'issued_at'].every(
            (key) => typeof value[key] === 'string',
        ) &&
        ID_FIELDS.every((key) => typeof value[key] === 'bigint') &&
        typeof value.is_paid === 'boolean' &&
        (value.license_key === undefined || value.license_key === null || typeof value.license_key === 'string')
    );
}

function last(sections, names) {
    return [...sections].reverse().find((section) => section.name !== undefined && names.includes(section.name));
}

export function verifyWasm(wasm, expectedPublicKeyHex) {
    let stripped;
    try {
        stripped = stripSignature(wasm);
    } catch (error) {
        return { signed: false, valid: false, error: error instanceof Error ? error.message : String(error) };
    }
    const metadataSection = last(stripped.trailing, [METADATA_SECTION]);
    const signatureSection = last(stripped.trailing, SIGNATURE_SECTIONS);
    if (!signatureSection?.data) return { signed: false, valid: false, error: 'no signature found' };
    if (!metadataSection?.data) {
        return { signed: true, valid: false, error: `signature without a ${METADATA_SECTION} section` };
    }
    const parsedMetadata = parseJson(metadataSection.data, true);
    const metadata = isSigningMetadata(parsedMetadata)
        ? { ...parsedMetadata, license_key: parsedMetadata.license_key ?? null }
        : undefined;
    const envelope = parseJson(signatureSection.data);
    const base = { signed: true, valid: false, ...(metadata ? { metadata } : {}) };
    if (!envelope) return { ...base, error: 'signature envelope is not a JSON object' };
    const rawPublicKeyHex = envelope.public_key_hex;
    const signatureHex = envelope.signature_hex;
    if (envelope.version !== 1) return { ...base, error: `unsupported signature version ${String(envelope.version)}` };
    if (envelope.algorithm !== 'Ed25519') {
        return { ...base, error: `unsupported signature algorithm ${String(envelope.algorithm)}` };
    }
    if (typeof rawPublicKeyHex !== 'string' || !PUBLIC_PATTERN.test(rawPublicKeyHex)) {
        return { ...base, error: 'public_key_hex must be 64 hex characters' };
    }
    if (typeof signatureHex !== 'string' || !SIGNATURE_PATTERN.test(signatureHex)) {
        return { ...base, error: 'signature_hex must be 128 hex characters' };
    }
    if (
        envelope.metadata_signature_hex !== undefined &&
        (typeof envelope.metadata_signature_hex !== 'string' || !SIGNATURE_PATTERN.test(envelope.metadata_signature_hex))
    ) {
        return { ...base, error: 'metadata_signature_hex must be 128 hex characters when present' };
    }
    const publicKeyHex = rawPublicKeyHex.toLowerCase();
    const withKey = { ...base, publicKeyHex };
    const key = createPublicKey({
        key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
        format: 'der',
        type: 'spki',
    });
    const payload = Buffer.concat([stripped.clean, metadataSection.data]);
    if (!verify(null, payload, key, Buffer.from(signatureHex, 'hex'))) {
        return { ...withKey, error: 'signature does not match the file contents' };
    }
    if (expectedPublicKeyHex !== undefined && publicKeyHex !== expectedPublicKeyHex.trim().toLowerCase()) {
        return { ...withKey, error: `unexpected signer ${publicKeyHex}` };
    }
    if (!metadata) return { ...withKey, error: 'metadata does not match the Pumpkin host schema' };
    return { signed: true, valid: true, metadata, publicKeyHex };
}
