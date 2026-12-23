import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from './inputs.mjs';
import { appendSummary, escapeMarkdownText, logError, logWarning } from './summary.mjs';
import { findListingById, findListingByName, marketUrl, publishVersion, updateListing } from './market.mjs';
import { buildMetadata } from './metadata.mjs';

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
    await main();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

async function main() {
    if (Boolean(pluginName) === Boolean(pluginId)) throw new Error('Set exactly one of plugin-name or plugin-id');

    const wantsPublish = Boolean(version || wasmFile);
    if (wantsPublish && (!version || !wasmFile)) {
        throw new Error('version and wasm-file must be set together to publish a release');
    }
    if (wantsPublish && !TRACKS.includes(track)) throw new Error(`track must be one of: ${TRACKS.join(', ')}`);

    let file;
    if (wantsPublish) {
        file = path.resolve(process.cwd(), wasmFile);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`WASM file not found: ${file}`);
    }

    const metadata = buildMetadata({
        metadataFile: getInput('metadata-file'),
        displayName: getInput('display-name'),
        description: getInput('description'),
        category: getInput('category'),
        sourceLink: getInput('source-link'),
        youtubeVideoUrl: getInput('youtube-video-url'),
        keywords: getInput('keywords'),
        translatedDescriptions: getInput('translated-descriptions'),
        isEarlyAccess: getInput('is-early-access'),
        commands: getInput('commands'),
        updateMode: getInput('update-mode'),
    });
    const wantsMetadata = metadata !== null;

    if (!wantsPublish && !wantsMetadata) {
        throw new Error('Nothing to do: set version + wasm-file to publish a release, or provide at least one metadata input');
    }

    if (!token) {
        unavailable(`${displayPlugin()} was not updated because the api-token input is empty.`);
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
        unavailable(`${displayPlugin()} was not updated because ${reason}.`);
        return;
    }

    setOutput('listing-id', String(listing.id));
    setOutput('listing-name', listing.name);

    if (wantsPublish) await publish(listing, baseUrl, file);
    if (wantsMetadata) await updateMetadata(listing, baseUrl, metadata);

    setOutput('status', 'success');
}

async function publish(listing, baseUrl, file) {
    // A retried release job finds the version it uploaded on the first attempt.
    if (listing.version === version) {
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

    setOutput('published-version', version);
    const message = `Published ${listing.name} ${version} to Market listing ${listing.id}.`;
    console.log(message);
    appendSummary(
        `### 🛒 ${escapeMarkdownText(listing.name)} ${escapeMarkdownText(version)}: published to Pumpkin Market\n` +
            `${escapeMarkdownText(message)}\n`,
    );
}

async function updateMetadata(listing, baseUrl, metadata) {
    await updateListing(baseUrl, listing, metadata, token);
    const message = `Updated metadata for Market listing ${JSON.stringify(listing.name)} (${listing.id}).`;
    console.log(message);
    appendSummary(`### 🛒 Updated Pumpkin Market listing\n${escapeMarkdownText(message)}\n`);
}

function unavailable(message) {
    if (!warnOnUnavailable) throw new Error(message);
    setOutput('status', 'skipped');
    logWarning(message);
    appendSummary(`### ⚠️ No update on Pumpkin Market\n${escapeMarkdownText(message)}\n`);
}

function displayPlugin() {
    return pluginName || `Market listing ${JSON.stringify(pluginId)}`;
}
