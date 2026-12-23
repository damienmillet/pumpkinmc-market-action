import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PUMPKIN_RELEASE, PUMPKIN_RELEASE_SHA256 } from './pumpkin-version.mjs';

function downloadUrl(file) {
    return `https://github.com/Pumpkin-MC/Pumpkin/releases/download/${encodeURIComponent(PUMPKIN_RELEASE)}/${file}`;
}

function verifyChecksum(asset, bytes, expected) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
        throw new Error(`Checksum mismatch for ${asset}: expected ${expected}, got ${actual}`);
    }
}

function assetName(platform, arch) {
    const archName = arch === 'arm64' ? 'ARM64' : 'X64';
    switch (platform) {
        case 'linux':
            return `pumpkin-${archName}-Linux`;
        case 'darwin':
            return `pumpkin-${archName}-macOS`;
        case 'win32':
            return `pumpkin-${archName}-Windows.exe`;
        default:
            throw new Error(`Unsupported platform: ${platform}`);
    }
}

/**
 * Returns `PUMPKIN_BIN` when set; otherwise returns the pinned release binary
 * from `PUMPKIN_CACHE_DIR` (default `<tmp>/pumpkin-smoke-test-cache`), checking
 * downloads and cached files against the SHA-256 pinned in
 * `pumpkin-version.mjs`. A verified cached binary needs no network.
 */
export async function resolvePumpkinBinary() {
    const override = process.env.PUMPKIN_BIN;
    if (override) {
        if (!fs.existsSync(override)) throw new Error(`PUMPKIN_BIN does not exist: ${override}`);
        return path.resolve(override);
    }

    const asset = assetName(process.platform, process.arch);
    const cacheDir = process.env.PUMPKIN_CACHE_DIR ?? path.join(os.tmpdir(), 'pumpkin-smoke-test-cache');
    const target = path.join(cacheDir, `${PUMPKIN_RELEASE}-${asset}`);
    const expected = PUMPKIN_RELEASE_SHA256[asset];
    if (!expected) {
        throw new Error(
            `No pinned SHA-256 for ${asset} of Pumpkin ${PUMPKIN_RELEASE}. Set PUMPKIN_BIN to a local build.`,
        );
    }

    if (fs.existsSync(target)) {
        verifyChecksum(asset, fs.readFileSync(target), expected);
        return target;
    }

    fs.mkdirSync(cacheDir, { recursive: true });
    console.log(`Downloading Pumpkin ${PUMPKIN_RELEASE} (${asset})...`);
    const res = await fetch(downloadUrl(asset));
    if (!res.ok) throw new Error(`Downloading ${asset} failed: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    verifyChecksum(asset, bytes, expected);

    // Write to a temp name first so a concurrent or interrupted run never sees a partial file.
    const partial = `${target}.${process.pid}.partial`;
    fs.writeFileSync(partial, bytes, { mode: 0o755 });
    fs.renameSync(partial, target);
    return target;
}
