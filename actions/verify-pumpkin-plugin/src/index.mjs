import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from '../../../src/inputs.mjs';
import { appendSummary, escapeMarkdownText, escapeWorkflowCommand, logError } from '../../../src/summary.mjs';
import { stripSignature } from '../../../src/wasm.mjs';
import { verifySignatureFile } from '../../../src/verify-signature.mjs';

const wasmFile = getInput('wasm-file');
const expectedPublicKey = getInput('expected-public-key');
const expectedPluginName = getInput('plugin-name');
const expectedVersion = getInput('version');
const marketOutputFile = getInput('market-output-file');

try {
    main();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

function main() {
    if (!wasmFile) throw new Error('wasm-file is required');
    if (!expectedPublicKey) throw new Error('expected-public-key is required');
    if (!expectedPluginName) throw new Error('plugin-name is required');
    if (!expectedVersion) throw new Error('version is required');
    const file = path.resolve(process.cwd(), wasmFile);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`WASM file not found: ${file}`);
    const marketOutput = marketOutputFile ? path.resolve(process.cwd(), marketOutputFile) : null;
    if (marketOutput === file) throw new Error('market-output-file must differ from wasm-file');
    const result = verifySignatureFile(file, {
        expectedPublicKey,
        expectedPluginName,
        expectedVersion,
    });
    setOutput('verified-count', '1');
    setOutput('plugin-name', result.metadata.plugin_name);
    setOutput('version', result.metadata.version);
    setOutput('developer-name', result.metadata.dev_name);
    setOutput('public-key', result.publicKeyHex);
    setOutput('issued-at', result.metadata.issued_at);
    setOutput('sha256', result.sha256);
    if (marketOutput) {
        const clean = stripSignature(fs.readFileSync(file)).clean;
        fs.mkdirSync(path.dirname(marketOutput), { recursive: true });
        fs.writeFileSync(marketOutput, clean);
        const marketSha256 = createHash('sha256').update(clean).digest('hex');
        setOutput('market-output-file', marketOutput);
        setOutput('market-sha256', marketSha256);
    }
    const message = `Verified ${result.metadata.plugin_name} ${result.metadata.version} with Ed25519 public key ${result.publicKeyHex}.`;
    console.log(
        `Verified ${escapeWorkflowCommand(wasmFile)}: ${escapeWorkflowCommand(result.metadata.plugin_name)} ${escapeWorkflowCommand(result.metadata.version)} (Ed25519 ${result.publicKeyHex}).`,
    );
    appendSummary(`### ✅ Pumpkin plugin signature verified\n${escapeMarkdownText(message)}\n`);
}
