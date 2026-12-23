import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { freePort } from '../actions/test-pumpkin-plugin/src/ports.mjs';
import { LogBuffer } from '../actions/test-pumpkin-plugin/src/log-buffer.mjs';
import { baseConfig, prepareServerDir } from '../actions/test-pumpkin-plugin/src/server-dir.mjs';
import { PUMPKIN_RELEASE, PUMPKIN_RELEASE_SHA256 } from '../actions/test-pumpkin-plugin/src/pumpkin-version.mjs';

const entrypoint = path.resolve(import.meta.dirname, '../actions/test-pumpkin-plugin/src/index.mjs');
const tempDirs = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-pumpkin-plugin-'));
    tempDirs.push(dir);
    return dir;
}

function writeMockPumpkin(dir) {
    const script = path.join(dir, 'mock-pumpkin.sh');
    fs.writeFileSync(
        script,
        `#!/bin/sh
# Mock Pumpkin server for testing.
# Reads pumpkin.toml for ports, emits readiness log, handles console commands.
echo "[INFO] Starting mock Pumpkin server"
echo "[INFO] Server is now running"
# Simulate plugin load
for f in plugins/*.wasm; do
    if [ -f "$f" ]; then
        echo "[INFO] Loaded plugin: $(basename "$f")"
    fi
done
# Read console commands from stdin
while IFS= read -r line; do
    case "$line" in
        stop)
            echo "[INFO] Stopping server"
            exit 0
            ;;
        list)
            echo "[INFO] There are 0 players online"
            ;;
        plugins)
            echo "[INFO] Loaded plugins: TestPlugin"
            ;;
        crash)
            echo "[ERROR] Simulated crash"
            exit 1
            ;;
        *)
            echo "[INFO] Unknown command: $line"
            ;;
    esac
done
`,
        { mode: 0o755 },
    );
    return script;
}

function writeFailingMockPumpkin(dir) {
    const script = path.join(dir, 'mock-pumpkin-fail.sh');
    fs.writeFileSync(
        script,
        `#!/bin/sh
echo "[INFO] Starting mock Pumpkin server"
echo "[ERROR] Failed to load plugin: invalid WASM"
exit 1
`,
        { mode: 0o755 },
    );
    return script;
}

function writeSlowMockPumpkin(dir) {
    const script = path.join(dir, 'mock-pumpkin-slow.sh');
    fs.writeFileSync(
        script,
        `#!/bin/sh
echo "[INFO] Starting mock Pumpkin server"
# Exit immediately without ever becoming ready
exit 1
`,
        { mode: 0o755 },
    );
    return script;
}

function runAction(dir, inputs, env = {}) {
    const outputFile = path.join(dir, 'github-output.txt');
    const summaryFile = path.join(dir, 'summary.md');
    fs.writeFileSync(outputFile, '');
    const cleanEnv = { ...process.env };
    for (const key of Object.keys(cleanEnv)) {
        if (key.startsWith('INPUT_') || key === 'GITHUB_OUTPUT' || key === 'GITHUB_STEP_SUMMARY') delete cleanEnv[key];
    }
    const result = spawnSync(process.execPath, [entrypoint], {
        cwd: dir,
        env: { ...cleanEnv, ...inputs, ...env, GITHUB_OUTPUT: outputFile, GITHUB_STEP_SUMMARY: summaryFile },
        encoding: 'utf8',
        timeout: 30_000,
    });
    return {
        code: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        outputs: fs.readFileSync(outputFile, 'utf8'),
        summary: fs.existsSync(summaryFile) ? fs.readFileSync(summaryFile, 'utf8') : '',
    };
}

function writeWasmFile(dir, name = 'plugin.wasm') {
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    return file;
}

test('freePort returns a port in the expected range', async () => {
    const port = await freePort();
    assert.ok(port >= 20_000 && port <= 30_000, `port ${port} out of range`);
});

test('freePort never hands out the same port twice', async () => {
    const ports = new Set();
    for (let i = 0; i < 10; i++) {
        const port = await freePort();
        assert.ok(!ports.has(port), `port ${port} handed out twice`);
        ports.add(port);
    }
});

test('LogBuffer collects lines and waits for a pattern', async () => {
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    const buffer = new LogBuffer();
    buffer.attach(stream);

    stream.write('line one\n');
    stream.write('line two\n');
    stream.write('Server is now running\n');

    assert.equal(buffer.lines.length, 3);
    assert.equal(buffer.lines[0], 'line one');

    const hit = await buffer.waitFor(/Server is now running/, {
        fromIndex: 0,
        isOver: () => false,
        process: 'Test',
        timeoutMs: 1000,
    });
    assert.equal(hit, 'Server is now running');
});

test('LogBuffer strips ANSI color codes', async () => {
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    const buffer = new LogBuffer();
    buffer.attach(stream);

    stream.write('\x1b[32mGreen line\x1b[0m\n');
    assert.equal(buffer.lines[0], 'Green line');
});

test('LogBuffer times out when pattern never appears', async () => {
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    const buffer = new LogBuffer();
    buffer.attach(stream);

    stream.write('some line\n');

    await assert.rejects(
        buffer.waitFor(/never matches/, {
            fromIndex: 0,
            isOver: () => false,
            process: 'Test',
            timeoutMs: 100,
        }),
        /Timed out after 100 ms/,
    );
});

test('LogBuffer throws when process exits before pattern', async () => {
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    const buffer = new LogBuffer();
    buffer.attach(stream);

    stream.write('some line\n');

    await assert.rejects(
        buffer.waitFor(/never matches/, {
            fromIndex: 0,
            isOver: () => true,
            process: 'Test',
            timeoutMs: 5000,
        }),
        /exited before/,
    );
});

test('baseConfig binds to loopback and disables telemetry', () => {
    const config = baseConfig(25000, 25001);
    assert.equal(config.networking.java.address, '127.0.0.1:25000');
    assert.equal(config.networking.bedrock.nethernet.address, '127.0.0.1:25001');
    assert.equal(config.networking.lan_broadcast.enabled, false);
    assert.equal(config.telemetry.enabled, false);
    assert.equal(config.plugins.ask_permission_confirmation, false);
    assert.equal(config.commands.use_tty, false);
});

test('prepareServerDir creates directory with plugins and config', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);
    const server = await prepareServerDir({ plugins: [wasmFile] });
    tempDirs.push(server.dir);

    assert.ok(fs.existsSync(server.dir));
    assert.ok(fs.existsSync(path.join(server.dir, 'pumpkin.toml')));
    assert.ok(fs.existsSync(path.join(server.dir, 'plugins', 'plugin.wasm')));
    assert.ok(server.javaPort >= 20_000 && server.javaPort <= 30_000);
    assert.ok(server.bedrockPort >= 20_000 && server.bedrockPort <= 30_000);

    const toml = fs.readFileSync(path.join(server.dir, 'pumpkin.toml'), 'utf8');
    assert.match(toml, /127\.0\.0\.1:/);
});

test('prepareServerDir seeds additional files', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);
    const server = await prepareServerDir({
        plugins: [wasmFile],
        files: { 'plugins/data/TestPlugin/config.toml': 'key = "value"\n' },
    });
    tempDirs.push(server.dir);

    const seeded = path.join(server.dir, 'plugins/data/TestPlugin/config.toml');
    assert.ok(fs.existsSync(seeded));
    assert.equal(fs.readFileSync(seeded, 'utf8'), 'key = "value"\n');
});

test('prepareServerDir rejects duplicate plugin basenames', async () => {
    const dir = makeTempDir();
    const a = writeWasmFile(dir, 'plugin.wasm');
    const subdir = path.join(dir, 'sub');
    fs.mkdirSync(subdir);
    const b = writeWasmFile(subdir, 'PLUGIN.wasm');

    await assert.rejects(prepareServerDir({ plugins: [a, b] }), /collide/);
});

test('prepareServerDir rejects path traversal in seed files', async () => {
    const dir = makeTempDir();
    const wasmFile = writeWasmFile(dir);

    await assert.rejects(
        prepareServerDir({
            plugins: [wasmFile],
            files: { '../evil.txt': 'malicious' },
        }),
        /must be relative to and remain inside/,
    );
});

test('pumpkin-version exports release and checksums', () => {
    assert.ok(PUMPKIN_RELEASE.length > 0);
    assert.ok(Object.keys(PUMPKIN_RELEASE_SHA256).length > 0);
    for (const [asset, sha] of Object.entries(PUMPKIN_RELEASE_SHA256)) {
        assert.match(asset, /^pumpkin-/);
        assert.match(sha, /^[0-9a-f]{64}$/);
    }
});

test('action fails when wasm-file is missing', () => {
    const dir = makeTempDir();
    const result = runAction(dir, {});
    assert.equal(result.code, 1);
    assert.match(result.stderr, /wasm-file is required/);
});

test('action fails when wasm-file does not exist', () => {
    const dir = makeTempDir();
    const result = runAction(dir, { 'INPUT_WASM-FILE': 'nonexistent.wasm' });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /WASM file not found/);
});

test('action fails with invalid ready-timeout-ms', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const result = runAction(dir, {
        'INPUT_WASM-FILE': 'plugin.wasm',
        'INPUT_READY-TIMEOUT-MS': 'not-a-number',
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /ready-timeout-ms must be a positive integer/);
});

test('action fails with invalid config-overrides JSON', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const result = runAction(dir, {
        'INPUT_WASM-FILE': 'plugin.wasm',
        'INPUT_CONFIG-OVERRIDES': 'not json',
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /config-overrides is not valid JSON/);
});

test('action fails with invalid seed-files JSON', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const result = runAction(dir, {
        'INPUT_WASM-FILE': 'plugin.wasm',
        'INPUT_SEED-FILES': 'not json',
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /seed-files is not valid JSON/);
});

test('action passes with mock Pumpkin server and runs commands', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_COMMANDS': 'list\nplugins',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.outputs, /status<<[\s\S]*success/);
    assert.match(result.outputs, new RegExp(`pumpkin-version<<[\\s\\S]*${PUMPKIN_RELEASE.replace(/[+]/g, '\\+')}`));
    assert.match(result.outputs, /java-port<<[\s\S]*\d+/);
    assert.match(result.outputs, /bedrock-port<<[\s\S]*\d+/);
    assert.match(result.summary, /smoke test passed/);
});

test('action fails when plugin fails to load', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeFailingMockPumpkin(dir);

    const result = runAction(
        dir,
        { 'INPUT_WASM-FILE': 'plugin.wasm' },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 1);
    assert.match(result.stderr, /error|Error|failed|Failed/);
});

test('action fails when server exits before becoming ready', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeSlowMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_READY-TIMEOUT-MS': '2000',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 1);
    assert.match(result.stderr, /exited before/);
});

test('action respects fail-on-error=false', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_COMMANDS': 'crash',
            'INPUT_FAIL-ON-ERROR': 'false',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 0, result.stderr);
});

test('action fails on server errors when fail-on-error=true', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_COMMANDS': 'crash',
            'INPUT_FAIL-ON-ERROR': 'true',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 1);
    assert.match(result.stderr, /error/i);
});

test('action accepts custom ready-pattern', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_READY-PATTERN': 'Loaded plugin',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 0, result.stderr);
});

test('action accepts config-overrides', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_CONFIG-OVERRIDES': '{"logging":{"level":"debug"}}',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 0, result.stderr);
});

test('action accepts seed-files', () => {
    const dir = makeTempDir();
    writeWasmFile(dir);
    const mockBin = writeMockPumpkin(dir);

    const result = runAction(
        dir,
        {
            'INPUT_WASM-FILE': 'plugin.wasm',
            'INPUT_SEED-FILES': '{"plugins/data/TestPlugin/config.toml":"key = \\"value\\""}',
        },
        { PUMPKIN_BIN: mockBin },
    );

    assert.equal(result.code, 0, result.stderr);
});
