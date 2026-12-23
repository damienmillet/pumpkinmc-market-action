import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from './inputs.mjs';
import { appendSummary, escapeMarkdownText, logError, logWarning } from './summary.mjs';
import { findListingById, findListingByName, marketUrl, publishVersion } from './market.mjs';

const TRACKS = ['stable', 'beta', 'alpha'];

const pluginName = getInput('plugin-name');
const pluginId = getInput('plugin-id');
const version = getInput('version');
const wasmFile = getInput('wasm-file');
const token = getInput('api-token');
const track = getInput('track') || 'stable';
const releaseNotes = getInput('release-notes');
const warnOnUnavailable = getInput('warn').toLowerCase() === 'true';

try {
    await publish();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

async function publish() {
    if (Boolean(pluginName) === Boolean(pluginId)) throw new Error('Set exactly one of plugin-name or plugin-id');
    if (!version) throw new Error('version is required');
    if (!wasmFile) throw new Error('wasm-file is required');
    if (!TRACKS.includes(track)) throw new Error(`track must be one of: ${TRACKS.join(', ')}`);

    const file = path.resolve(process.cwd(), wasmFile);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`WASM file not found: ${file}`);

    if (!token) {
        unavailable(`${displayPlugin()} ${version} was not published because the api-token input is empty.`);
        return;
    }

    const baseUrl = marketUrl(getInput('api-url'));
    const listing = pluginId
        ? await findListingById(baseUrl, pluginId)
        : await findListingByName(baseUrl, pluginName, token);
    if (!listing) {
        const reason = pluginName
            ? `no Market listing named ${JSON.stringify(pluginName)} exists`
            : `no Market listing with ID ${JSON.stringify(pluginId)} exists`;
        unavailable(`${displayPlugin()} ${version} was not published because ${reason}.`);
        return;
    }

    setOutput('listing-id', String(listing.id));
    setOutput('listing-name', listing.name);

    // A retried release job finds the version it uploaded on the first attempt.
    if (listing.version === version) {
        setOutput('status', 'success');
        setOutput('published-version', version);
        const message = `Market listing ${listing.id} already has ${listing.name} ${version}; skipped the upload.`;
        console.log(message);
        appendSummary(
            `### 🛒 ${escapeMarkdownText(listing.name)} ${escapeMarkdownText(version)}: already on Pumpkin Market\n` +
                `${escapeMarkdownText(message)}\n`,
        );
        return;
    }

    await publishVersion(baseUrl, listing, { version, track, releaseNotes, wasmFile: file, token });

    setOutput('status', 'success');
    setOutput('published-version', version);
    const message = `Published ${listing.name} ${version} to Market listing ${listing.id}.`;
    console.log(message);
    appendSummary(
        `### 🛒 ${escapeMarkdownText(listing.name)} ${escapeMarkdownText(version)}: published to Pumpkin Market\n` +
            `${escapeMarkdownText(message)}\n`,
    );
}

function unavailable(message) {
    if (!warnOnUnavailable) throw new Error(message);
    setOutput('status', 'skipped');
    logWarning(message);
    appendSummary(`### ⚠️ Not published to Pumpkin Market\n${escapeMarkdownText(message)}\n`);
}

function displayPlugin() {
    return pluginName || `Market listing ${JSON.stringify(pluginId)}`;
}
