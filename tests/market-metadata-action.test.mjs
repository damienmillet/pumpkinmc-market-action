import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const entrypoint = path.resolve(import.meta.dirname, '../actions/generate-market-metadata/src/index.mjs');
const tempDirs = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'market-metadata-action-'));
    tempDirs.push(dir);
    fs.writeFileSync(
        path.join(dir, 'info.json'),
        JSON.stringify({
            name: 'MyPlugin',
            description: 'A useful plugin.',
            commands: [{ name: 'myplugin', description: 'Manage MyPlugin' }],
        }),
    );
    fs.writeFileSync(path.join(dir, 'README.md'), '# MyPlugin\n\n[Guide](guide.md)\n');
    return dir;
}

function run(dir, overrides = {}) {
    const outputFile = path.join(dir, 'github-output.txt');
    const summaryFile = path.join(dir, 'summary.md');
    fs.writeFileSync(outputFile, '');
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (key.startsWith('INPUT_') || key === 'GITHUB_OUTPUT' || key === 'GITHUB_STEP_SUMMARY') delete env[key];
    }
    const result = spawnSync(process.execPath, [entrypoint], {
        cwd: dir,
        env: {
            ...env,
            'INPUT_PLUGIN-INFO-FILE': 'info.json',
            'INPUT_README-FILE': 'README.md',
            'INPUT_README-PATH': 'README.md',
            'INPUT_REPOSITORY-URL': 'https://github.com/example/myplugin',
            'INPUT_RELEASE-TAG': 'v1.2.3',
            'INPUT_LOCALE': 'en-US',
            'INPUT_OUTPUT-FILE': 'dist/metadata.json',
            GITHUB_OUTPUT: outputFile,
            GITHUB_STEP_SUMMARY: summaryFile,
            ...overrides,
        },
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

test('writes deterministic metadata and action outputs', () => {
    const dir = fixture();
    const first = run(dir);
    assert.equal(first.code, 0, first.stderr);
    const output = path.join(dir, 'dist/metadata.json');
    const initial = fs.readFileSync(output, 'utf8');
    const metadata = JSON.parse(initial);
    assert.equal(metadata.name, 'MyPlugin');
    assert.equal(metadata.commands.length, 1);
    assert.match(metadata.translatedDescriptions['en-US'], /https:\/\/github\.com\/example\/myplugin\/blob\/v1\.2\.3\/guide\.md/);
    assert.match(first.outputs, /metadata-file<<[\s\S]*dist\/metadata\.json/);
    assert.match(first.outputs, /command-count<<[\s\S]*\n1\n/);
    assert.match(first.outputs, /locale-count<<[\s\S]*\n1\n/);
    assert.match(first.summary, /Market metadata generated/);
    const second = run(dir);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(fs.readFileSync(output, 'utf8'), initial);
});

test('reports missing and invalid input files', () => {
    const dir = fixture();
    const missingInfo = run(dir, { 'INPUT_PLUGIN-INFO-FILE': 'missing.json' });
    assert.equal(missingInfo.code, 1);
    assert.match(missingInfo.stderr, /Plugin info file not found/);
    const missingReadme = run(dir, { 'INPUT_README-FILE': 'missing.md' });
    assert.equal(missingReadme.code, 1);
    assert.match(missingReadme.stderr, /README file not found/);
    fs.writeFileSync(path.join(dir, 'info.json'), 'not json');
    const invalidInfo = run(dir);
    assert.equal(invalidInfo.code, 1);
    assert.match(invalidInfo.stderr, /Could not parse plugin info file/);
});

test('requires an output file', () => {
    const dir = fixture();
    const result = run(dir, { 'INPUT_OUTPUT-FILE': '' });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /output-file is required/);
});

test('escapes workflow commands in success logs', () => {
    const dir = fixture();
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'info.json'), 'utf8'));
    info.name = 'MyPlugin\n::error::injected';
    fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify(info));
    const result = run(dir);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /MyPlugin%0A::error::injected/);
    assert.doesNotMatch(result.stdout, /\n::error::injected/);
});
