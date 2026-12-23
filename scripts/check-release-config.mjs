import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const errors = [];

function fail(message) {
    errors.push(message);
}

function readJson(filePath) {
    const full = path.join(REPO_ROOT, filePath);
    if (!fs.existsSync(full)) {
        fail(`${filePath} does not exist`);
        return null;
    }
    try {
        return JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (err) {
        fail(`${filePath} is not valid JSON: ${err.message}`);
        return null;
    }
}

const config = readJson('release-please-config.json');
const manifest = readJson('.release-please-manifest.json');

if (config) {
    if (!config.packages || typeof config.packages !== 'object') {
        fail('release-please-config.json: missing or invalid "packages" object');
    } else if (!('.' in config.packages)) {
        fail('release-please-config.json: missing root package entry "."');
    } else {
        const root = config.packages['.'];
        if (root['release-type'] && root['release-type'] !== 'simple') {
            fail(`release-please-config.json: root must use "simple" release-type, got "${root['release-type']}"`);
        }
    }
    if (config['release-type'] && config['release-type'] !== 'simple') {
        fail(`release-please-config.json: top-level release-type must be "simple", got "${config['release-type']}"`);
    }
}

if (manifest) {
    if (!('.' in manifest)) {
        fail('.release-please-manifest.json: missing root entry "."');
    }
}

const versionFile = path.join(REPO_ROOT, 'version.txt');
if (!fs.existsSync(versionFile)) {
    fail('version.txt does not exist');
} else if (manifest && manifest['.']) {
    const version = fs.readFileSync(versionFile, 'utf8').trim();
    if (version !== manifest['.']) {
        fail(`version.txt (${version}) does not match .release-please-manifest.json["."] (${manifest['.']})`);
    }
}

const changelogPath = path.join(REPO_ROOT, 'CHANGELOG.md');
if (!fs.existsSync(changelogPath)) {
    fail('CHANGELOG.md does not exist');
}

if (errors.length > 0) {
    console.error('Release config validation failed:');
    for (const err of errors) {
        console.error(`  - ${err}`);
    }
    process.exit(1);
}

console.log('Release config OK');
