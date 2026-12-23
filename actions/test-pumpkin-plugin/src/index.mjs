import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from '../../../src/inputs.mjs';
import { appendSummary, escapeMarkdownText, escapeWorkflowCommand, logError } from '../../../src/summary.mjs';
import { startPumpkin } from './instance.mjs';
import { PUMPKIN_RELEASE } from './pumpkin-version.mjs';

const wasmFile = getInput('wasm-file');
const readyPattern = getInput('ready-pattern');
const readyTimeout = getInput('ready-timeout-ms');
const commands = getInput('commands');
const failOnError = getInput('fail-on-error');
const logLevel = getInput('log-level');
const configOverrides = getInput('config-overrides');
const seedFiles = getInput('seed-files');

try {
    await main();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

async function main() {
    if (!wasmFile) throw new Error('wasm-file is required');
    const file = path.resolve(process.cwd(), wasmFile);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`WASM file not found: ${file}`);

    const ready = readyPattern ? new RegExp(readyPattern) : undefined;
    const timeoutMs = readyTimeout ? Number.parseInt(readyTimeout, 10) : undefined;
    if (timeoutMs !== undefined && (Number.isNaN(timeoutMs) || timeoutMs <= 0)) {
        throw new Error(`ready-timeout-ms must be a positive integer, got: ${readyTimeout}`);
    }

    let config;
    if (configOverrides) {
        try {
            config = JSON.parse(configOverrides);
        } catch (error) {
            throw new Error(`config-overrides is not valid JSON: ${error instanceof Error ? error.message : error}`);
        }
    }

    let files;
    if (seedFiles) {
        try {
            files = JSON.parse(seedFiles);
        } catch (error) {
            throw new Error(`seed-files is not valid JSON: ${error instanceof Error ? error.message : error}`);
        }
    }

    const commandList = commands
        ? commands
              .split('\n')
              .map((c) => c.trim())
              .filter(Boolean)
        : [];

    const shouldFailOnError = failOnError !== 'false';

    console.log(`Starting Pumpkin ${PUMPKIN_RELEASE} smoke test for ${path.basename(file)}...`);

    const server = await startPumpkin({
        plugins: [file],
        config,
        files,
        logLevel: logLevel || 'info',
        readyPattern: ready,
        readyTimeoutMs: timeoutMs,
        name: 'smoke-test',
    });

    try {
        if (commandList.length > 0) {
            console.log(`Running ${commandList.length} console command(s)...`);
            for (const cmd of commandList) {
                console.log(`  > ${escapeWorkflowCommand(cmd)}`);
                server.command(cmd);
            }
            // Give commands a moment to produce output before checking for errors.
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }

        const errors = server.errors();
        if (shouldFailOnError && errors.length > 0) {
            throw new Error(`Server logged ${errors.length} error(s):\n${errors.join('\n')}\n\n${server.logs()}`);
        }

        setOutput('java-port', String(server.javaPort));
        setOutput('bedrock-port', String(server.bedrockPort));
        setOutput('pumpkin-version', PUMPKIN_RELEASE);
        setOutput('status', 'success');

        const message = `Pumpkin ${PUMPKIN_RELEASE} smoke test passed for ${path.basename(file)}.`;
        console.log(escapeWorkflowCommand(message));
        appendSummary(`### ✅ Pumpkin smoke test passed\n${escapeMarkdownText(message)}\n`);
    } finally {
        await server.stop();
    }
}
