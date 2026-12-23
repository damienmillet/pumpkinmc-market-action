import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function runScript(script, args = []) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(REPO_ROOT, 'scripts', script), ...args], {
            cwd: REPO_ROOT,
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => (stdout += d));
        child.stderr.on('data', (d) => (stderr += d));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
}

test('check-release-config passes on valid config', async () => {
    const result = await runScript('check-release-config.mjs');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Release config OK/);
});

test('generate-readme-tables --check passes on fresh tables', async () => {
    const result = await runScript('generate-readme-tables.mjs', ['--check']);
    assert.equal(result.code, 0, result.stderr);
});

test('generate-readme-tables detects stale README', async () => {
    const readmePath = path.join(REPO_ROOT, 'README.md');
    const original = fs.readFileSync(readmePath, 'utf8');

    try {
        const corrupted = original.replace('| `plugin-id` |', '| `plugin-id` | Yes |');
        fs.writeFileSync(readmePath, corrupted);

        const result = await runScript('generate-readme-tables.mjs', ['--check']);
        assert.equal(result.code, 1);
        assert.match(result.stderr, /STALE/);
    } finally {
        fs.writeFileSync(readmePath, original);
    }
});
