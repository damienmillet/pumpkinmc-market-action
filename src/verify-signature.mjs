import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { verifyWasm } from './signing.mjs';

export function verifySignatureFile(file, { expectedPublicKey, expectedPluginName, expectedVersion }) {
    const publicKey = expectedPublicKey.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(publicKey)) {
        throw new Error('expected-public-key must be a 32-byte Ed25519 public key as 64 hexadecimal characters');
    }
    const bytes = fs.readFileSync(file);
    const result = verifyWasm(bytes, publicKey);
    if (!result.signed) throw new Error(`file is not signed${result.error ? `: ${result.error}` : ''}`);
    if (!result.valid) throw new Error(`signature verification failed${result.error ? `: ${result.error}` : ''}`);
    if (expectedPluginName && result.metadata.plugin_name !== expectedPluginName) {
        throw new Error(
            `plugin name is ${JSON.stringify(result.metadata.plugin_name)}, expected ${JSON.stringify(expectedPluginName)}`,
        );
    }
    if (expectedVersion && result.metadata.version !== expectedVersion) {
        throw new Error(`version is ${JSON.stringify(result.metadata.version)}, expected ${JSON.stringify(expectedVersion)}`);
    }
    return { ...result, sha256: createHash('sha256').update(bytes).digest('hex') };
}
