import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export async function startMockMarket(handler) {
    const requests = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            const body = Buffer.concat(chunks);
            requests.push({ method: req.method, url: req.url, headers: req.headers, body });
            handler(req, res, body);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

export function respondJson(res, status, payload) {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
}

export function makeTempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'pumpkin-market-action-'));
}

export function writeWasmFile(dir, name = 'plugin.wasm') {
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    return file;
}

export function writeImageFile(dir, name = 'image.png') {
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return file;
}

export function runAction(env) {
    const cleanEnv = { ...process.env };
    for (const key of Object.keys(cleanEnv)) {
        if (key.startsWith('INPUT_') || key === 'GITHUB_OUTPUT' || key === 'GITHUB_STEP_SUMMARY') {
            delete cleanEnv[key];
        }
    }
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['src/index.mjs'], {
            cwd: REPO_ROOT,
            env: { ...cleanEnv, ...env },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => (stdout += data));
        child.stderr.on('data', (data) => (stderr += data));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
}

export function readFileIfExists(file) {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}
