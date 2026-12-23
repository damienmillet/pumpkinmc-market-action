import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from '../../../src/inputs.mjs';
import { appendSummary, escapeMarkdownText, escapeWorkflowCommand, logError } from '../../../src/summary.mjs';
import { publicKeyOf, signWasm, verifyWasm } from '../../../src/signing.mjs';

const pluginName = getInput('plugin-name');
const version = getInput('version');
const wasmFile = getInput('wasm-file');
const developerName = getInput('developer-name');
const signingKey = getInput('signing-key');
const issuedAt = getInput('issued-at') || new Date().toISOString();

try {
    main();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

function main() {
    if (!pluginName) throw new Error('plugin-name is required');
    if (!version) throw new Error('version is required');
    if (!wasmFile) throw new Error('wasm-file is required');
    if (!developerName) throw new Error('developer-name is required');
    if (!signingKey) throw new Error('signing-key is required');
    const file = path.resolve(process.cwd(), wasmFile);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`WASM file not found: ${file}`);
    const publicKey = publicKeyOf(signingKey);
    const signed = signWasm(
        fs.readFileSync(file),
        {
            marketplace_url: '',
            plugin_id: 0,
            plugin_name: pluginName,
            version,
            dev_id: 0,
            dev_name: developerName,
            is_paid: false,
            user_id: 0,
            license_key: null,
            issued_at: issuedAt,
        },
        signingKey,
    );
    const verification = verifyWasm(signed, publicKey);
    if (!verification.valid || verification.metadata?.plugin_name !== pluginName || verification.metadata.version !== version) {
        throw new Error(`Signed ${pluginName} ${version} failed verification: ${verification.error ?? 'metadata mismatch'}`);
    }
    const sha256 = createHash('sha256').update(signed).digest('hex');
    const checksumFile = `${file}.sha256`;
    const updateChecksum = fs.existsSync(checksumFile);
    fs.writeFileSync(file, signed);
    if (updateChecksum) fs.writeFileSync(checksumFile, `${sha256}  ${path.basename(file)}\n`);
    setOutput('public-key', publicKey);
    setOutput('sha256', sha256);
    setOutput('issued-at', issuedAt);
    const message = `Signed ${pluginName} ${version} with Ed25519 public key ${publicKey}.`;
    console.log(
        `Signed ${escapeWorkflowCommand(pluginName)} ${escapeWorkflowCommand(version)} with Ed25519 public key ${publicKey}.`,
    );
    appendSummary(`### 🔏 Pumpkin plugin signed\n${escapeMarkdownText(message)}\n`);
}
