import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from './inputs.mjs';
import { appendSummary, escapeMarkdownText, logError, logWarning } from './summary.mjs';
import {
    findListingById,
    findListingByName,
    imageContentType,
    marketUrl,
    publishVersion,
    updateListing,
    uploadScreenshots,
} from './market.mjs';
import { buildMetadata } from './metadata.mjs';
import { resolveReleaseNotes } from './release-notes.mjs';
import { verifySignatureFile } from './verify-signature.mjs';
import { runManifestMode } from './manifest.mjs';

const manifestFile = getInput('manifest-file');

if (manifestFile) {
    try {
        await runManifestMode(manifestFile);
    } catch (error) {
        logError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
} else {
    try {
        await runSinglePluginMode();
    } catch (error) {
        logError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

async function runSinglePluginMode() {
    const TRACKS = ['stable', 'beta', 'alpha'];
    const SCREENSHOTS_MODES = ['add', 'sync'];

    const pluginName = getInput('plugin-name');
    const pluginId = getInput('plugin-id');
    const version = getInput('version');
    const wasmFile = getInput('wasm-file');
    const token = getInput('api-token');
    const track = getInput('track') || 'stable';
    const releaseNotes = resolveReleaseNotes(getInput('release-notes'), getInput('release-notes-file'));
    const expectedPublicKey = getInput('expected-public-key');
    const expectedPluginName = getInput('expected-plugin-name');
    const warnOnUnavailable = getInput('warn').toLowerCase() === 'true';
    const dryRun = getInput('dry-run').toLowerCase() === 'true';
    const screenshotsMode = (getInput('screenshots-mode') || 'add').trim().toLowerCase();

    if (Boolean(pluginName) === Boolean(pluginId)) throw new Error('Set exactly one of plugin-name or plugin-id');
    if (!SCREENSHOTS_MODES.includes(screenshotsMode)) {
        throw new Error(`screenshots-mode must be one of: ${SCREENSHOTS_MODES.join(', ')}`);
    }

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

    if (expectedPluginName && !expectedPublicKey) throw new Error('expected-plugin-name requires expected-public-key');
    if (expectedPublicKey) {
        if (!wantsPublish) throw new Error('expected-public-key requires version and wasm-file');
        const signedPluginName = expectedPluginName || pluginName;
        if (!signedPluginName) throw new Error('expected-plugin-name is required when publishing by plugin-id');
        const verification = verifySignatureFile(file, {
            expectedPublicKey,
            expectedPluginName: signedPluginName,
            expectedVersion: version,
        });
        setOutput('verified-public-key', verification.publicKeyHex);
        setOutput('verified-issued-at', verification.metadata.issued_at);
        setOutput('wasm-sha256', verification.sha256);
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

    const icon = parseImageFile(getInput('icon-file'), 'Icon');
    const screenshotFiles = parseScreenshots(getInput('screenshots'));
    const wantsIcon = icon !== null;
    const wantsScreenshots = screenshotFiles.length > 0;

    if (!wantsPublish && !wantsMetadata && !wantsIcon && !wantsScreenshots) {
        throw new Error(
            'Nothing to do: set version + wasm-file to publish a release, or provide metadata, icon-file or screenshots inputs',
        );
    }

    if (!token) {
        unavailable(`${displayPlugin()} was not updated because the api-token input is empty.`, warnOnUnavailable);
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
        unavailable(`${displayPlugin()} was not updated because ${reason}.`, warnOnUnavailable);
        return;
    }

    setOutput('listing-id', String(listing.id));
    setOutput('listing-name', listing.name);

    if (wantsScreenshots && screenshotsMode === 'sync') {
        throw new Error(
            'screenshots-mode: sync is not supported: the Market API does not expose endpoints to list or delete existing screenshots. Use screenshots-mode: add (the default) to append screenshots without removing existing ones.',
        );
    }

    if (dryRun) {
        const actions = [];
        if (wantsPublish) {
            actions.push(
                listing.version === version
                    ? `publish ${version} (already present, would be skipped)`
                    : `publish ${version} (track: ${track})`,
            );
        }
        if (wantsMetadata || wantsIcon) {
            const parts = [metadata ? 'metadata' : null, icon ? 'icon' : null].filter(Boolean).join(' and ');
            actions.push(`update ${parts}`);
        }
        if (wantsScreenshots) actions.push(`add ${screenshotFiles.length} screenshot(s) (mode: ${screenshotsMode})`);
        const message = `Dry run: validated inputs and resolved listing ${JSON.stringify(listing.name)} (${listing.id}). Would perform: ${actions.join('; ')}. No write requests were sent.`;
        console.log(message);
        appendSummary(`### 🔍 Dry run: no changes on Pumpkin Market\n${escapeMarkdownText(message)}\n`);
        setOutput('status', 'success');
        return;
    }

    if (wantsPublish) await publish(listing, baseUrl, file, version, track, releaseNotes, token);
    if (wantsMetadata || wantsIcon) await updateMetadata(listing, baseUrl, metadata, icon, token);
    if (wantsScreenshots) await addScreenshots(listing, baseUrl, screenshotFiles, token);

    setOutput('status', 'success');

    async function publish(listing, baseUrl, file, version, track, releaseNotes, token) {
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

    async function updateMetadata(listing, baseUrl, metadata, icon, token) {
        await updateListing(baseUrl, listing, { metadata, iconFile: icon }, token);
        const parts = [metadata ? 'metadata' : null, icon ? 'icon' : null].filter(Boolean).join(' and ');
        const message = `Updated ${parts} for Market listing ${JSON.stringify(listing.name)} (${listing.id}).`;
        console.log(message);
        appendSummary(`### 🛒 Updated Pumpkin Market listing\n${escapeMarkdownText(message)}\n`);
    }

    async function addScreenshots(listing, baseUrl, files, token) {
        await uploadScreenshots(baseUrl, listing, files, token);
        const message = `Uploaded ${files.length} screenshot(s) to Market listing ${JSON.stringify(listing.name)} (${listing.id}).`;
        console.log(message);
        appendSummary(`### 🛒 Updated Pumpkin Market listing\n${escapeMarkdownText(message)}\n`);
    }

    function parseImageFile(value, label) {
        if (!value) return null;
        const file = path.resolve(process.cwd(), value);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`${label} file not found: ${file}`);
        imageContentType(file);
        return file;
    }

    function parseScreenshots(value) {
        return value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => parseImageFile(line, 'Screenshot'));
    }

    function unavailable(message, warn) {
        if (!warn) throw new Error(message);
        setOutput('status', 'skipped');
        logWarning(message);
        appendSummary(`### ⚠️ No update on Pumpkin Market\n${escapeMarkdownText(message)}\n`);
    }

    function displayPlugin() {
        return pluginName || `Market listing ${JSON.stringify(pluginId)}`;
    }
}
