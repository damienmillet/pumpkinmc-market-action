import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from './inputs.mjs';
import { appendSummary, escapeMarkdownText, logWarning } from './summary.mjs';
import {
    findListingById,
    findListingByName,
    imageContentType,
    marketUrl,
    publishVersion,
    updateListing,
    uploadScreenshots,
} from './market.mjs';
import { validateMetadataObject } from './metadata.mjs';
import { verifySignatureFile } from './verify-signature.mjs';

const TRACKS = ['stable', 'beta', 'alpha'];

export async function runManifestMode(manifestFile) {
    const token = getInput('api-token');
    const warnOnUnavailable = getInput('warn').toLowerCase() === 'true';
    const failFast = getInput('fail-fast').toLowerCase() !== 'false';

    const resolvedManifest = path.resolve(process.cwd(), manifestFile);
    if (!fs.existsSync(resolvedManifest) || !fs.statSync(resolvedManifest).isFile()) {
        throw new Error(`Manifest file not found: ${resolvedManifest}`);
    }

    let raw;
    try {
        raw = JSON.parse(fs.readFileSync(resolvedManifest, 'utf8'));
    } catch (error) {
        throw new Error(
            `Could not parse manifest file ${resolvedManifest}: ${error instanceof Error ? error.message : error}`,
        );
    }

    const entries = Array.isArray(raw) ? raw : raw?.plugins;
    if (!Array.isArray(entries) || entries.length === 0) {
        throw new Error('Manifest must be a non-empty JSON array, or an object with a non-empty "plugins" array');
    }

    const validated = validateManifest(entries);

    if (!token) {
        const message = 'Manifest was not processed because the api-token input is empty.';
        if (!warnOnUnavailable) throw new Error(message);
        for (const [index, entry] of validated.entries()) {
            setOutput(`plugin-${index}-status`, 'skipped');
            setOutput(`plugin-${index}-name`, entry.displayName);
            logWarning(`${entry.displayName}: ${message}`);
        }
        setOutput('status', 'skipped');
        appendSummary(`### ⚠️ No update on Pumpkin Market\n${escapeMarkdownText(message)}\n`);
        return;
    }

    const baseUrl = marketUrl(getInput('api-url'));
    const results = [];

    for (const [index, entry] of validated.entries()) {
        const result = await processEntry(entry, index, baseUrl, token, warnOnUnavailable);
        results.push(result);
        if (result.status === 'failed' && failFast) {
            for (let rest = index + 1; rest < validated.length; rest++) {
                const skipped = {
                    index: rest,
                    name: validated[rest].displayName,
                    status: 'skipped',
                    message: 'Skipped because an earlier entry failed and fail-fast is enabled.',
                };
                results.push(skipped);
                setOutput(`plugin-${rest}-status`, 'skipped');
                setOutput(`plugin-${rest}-name`, validated[rest].displayName);
            }
            break;
        }
    }

    writeOutputs(results);
    writeSummary(results);

    if (results.some((r) => r.status === 'failed')) {
        process.exitCode = 1;
    }
}

function validateManifest(entries) {
    const seenSelectors = new Map();
    const validated = [];

    for (const [index, raw] of entries.entries()) {
        const label = `manifest entry ${index}`;
        if (!isRecord(raw)) throw new Error(`${label} must be a JSON object`);

        const pluginId = stringField(raw, 'plugin-id', label);
        const pluginName = stringField(raw, 'plugin-name', label);
        if (Boolean(pluginId) === Boolean(pluginName)) {
            throw new Error(`${label}: set exactly one of plugin-id or plugin-name`);
        }

        const selector = pluginId ? `id:${pluginId}` : `name:${pluginName.toLowerCase()}`;
        if (seenSelectors.has(selector)) {
            throw new Error(`${label}: duplicate listing selector also used by entry ${seenSelectors.get(selector)}`);
        }
        seenSelectors.set(selector, index);

        const version = stringField(raw, 'version', label);
        const wasmFile = stringField(raw, 'wasm-file', label);
        const track = stringField(raw, 'track', label) || 'stable';
        const releaseNotes = stringField(raw, 'release-notes', label);
        const expectedPublicKey = stringField(raw, 'expected-public-key', label);
        const expectedPluginName = stringField(raw, 'expected-plugin-name', label);
        const iconFile = stringField(raw, 'icon-file', label);
        const updateMode = stringField(raw, 'update-mode', label) || 'patch';
        const screenshots = raw.screenshots;

        const wantsPublish = Boolean(version || wasmFile);
        if (wantsPublish && (!version || !wasmFile)) {
            throw new Error(`${label}: version and wasm-file must be set together to publish a release`);
        }
        if (wantsPublish && !TRACKS.includes(track)) {
            throw new Error(`${label}: track must be one of: ${TRACKS.join(', ')}`);
        }

        let resolvedWasm = null;
        if (wantsPublish) {
            resolvedWasm = path.resolve(process.cwd(), wasmFile);
            if (!fs.existsSync(resolvedWasm) || !fs.statSync(resolvedWasm).isFile()) {
                throw new Error(`${label}: WASM file not found: ${resolvedWasm}`);
            }
        }

        if (expectedPluginName && !expectedPublicKey) {
            throw new Error(`${label}: expected-plugin-name requires expected-public-key`);
        }
        if (expectedPublicKey && !wantsPublish) {
            throw new Error(`${label}: expected-public-key requires version and wasm-file`);
        }
        if (expectedPublicKey) {
            const signedPluginName = expectedPluginName || pluginName;
            if (!signedPluginName) {
                throw new Error(`${label}: expected-plugin-name is required when publishing by plugin-id`);
            }
            verifySignatureFile(resolvedWasm, {
                expectedPublicKey,
                expectedPluginName: signedPluginName,
                expectedVersion: version,
            });
        }

        let metadata = null;
        if (raw.metadata !== undefined) {
            try {
                metadata = validateMetadataObject(raw.metadata, updateMode);
            } catch (error) {
                throw new Error(`${label}: ${error instanceof Error ? error.message : error}`);
            }
        }

        let resolvedIcon = null;
        if (iconFile) {
            resolvedIcon = path.resolve(process.cwd(), iconFile);
            if (!fs.existsSync(resolvedIcon) || !fs.statSync(resolvedIcon).isFile()) {
                throw new Error(`${label}: icon file not found: ${resolvedIcon}`);
            }
            try {
                imageContentType(resolvedIcon);
            } catch (error) {
                throw new Error(`${label}: ${error instanceof Error ? error.message : error}`);
            }
        }

        const resolvedScreenshots = [];
        if (screenshots !== undefined) {
            if (!Array.isArray(screenshots) || !screenshots.every((s) => typeof s === 'string')) {
                throw new Error(`${label}: screenshots must be an array of file path strings`);
            }
            for (const shot of screenshots) {
                const resolved = path.resolve(process.cwd(), shot);
                if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
                    throw new Error(`${label}: screenshot file not found: ${resolved}`);
                }
                try {
                    imageContentType(resolved);
                } catch (error) {
                    throw new Error(`${label}: ${error instanceof Error ? error.message : error}`);
                }
                resolvedScreenshots.push(resolved);
            }
        }

        const wantsMetadata = metadata !== null;
        const wantsIcon = resolvedIcon !== null;
        const wantsScreenshots = resolvedScreenshots.length > 0;
        if (!wantsPublish && !wantsMetadata && !wantsIcon && !wantsScreenshots) {
            throw new Error(
                `${label}: nothing to do: set version + wasm-file, or provide metadata, icon-file or screenshots`,
            );
        }

        validated.push({
            index,
            pluginId,
            pluginName,
            displayName: pluginName || `listing ${pluginId}`,
            version,
            wasmFile: resolvedWasm,
            track,
            releaseNotes,
            metadata,
            iconFile: resolvedIcon,
            screenshots: resolvedScreenshots,
            wantsPublish,
            wantsMetadata,
            wantsIcon,
            wantsScreenshots,
        });
    }

    return validated;
}

async function processEntry(entry, index, baseUrl, token, warnOnUnavailable) {
    const { displayName } = entry;
    const result = { index, name: displayName, status: 'success', message: '' };

    try {
        const listing = entry.pluginId
            ? await findListingById(baseUrl, entry.pluginId)
            : await findListingByName(baseUrl, entry.pluginName, token);

        if (!listing) {
            const reason = entry.pluginName
                ? `no Market listing named ${JSON.stringify(entry.pluginName)} exists`
                : `no Market listing with ID ${JSON.stringify(entry.pluginId)} exists`;
            const message = `${displayName} was not updated because ${reason}.`;
            if (!warnOnUnavailable) throw new Error(message);
            result.status = 'skipped';
            result.message = message;
            logWarning(message);
            setOutput(`plugin-${index}-status`, 'skipped');
            setOutput(`plugin-${index}-name`, displayName);
            return result;
        }

        setOutput(`plugin-${index}-listing-id`, String(listing.id));
        setOutput(`plugin-${index}-listing-name`, listing.name);
        result.listingId = listing.id;
        result.listingName = listing.name;
        result.name = listing.name;

        const messages = [];

        if (entry.wantsPublish) {
            if (listing.version === entry.version) {
                setOutput(`plugin-${index}-published-version`, entry.version);
                result.publishedVersion = entry.version;
                messages.push(`already has ${entry.version}; skipped the upload`);
            } else {
                await publishVersion(baseUrl, listing, {
                    version: entry.version,
                    track: entry.track,
                    releaseNotes: entry.releaseNotes,
                    wasmFile: entry.wasmFile,
                    token,
                });
                setOutput(`plugin-${index}-published-version`, entry.version);
                result.publishedVersion = entry.version;
                messages.push(`published ${entry.version}`);
            }
        }

        if (entry.wantsMetadata || entry.wantsIcon) {
            await updateListing(baseUrl, listing, { metadata: entry.metadata, iconFile: entry.iconFile }, token);
            const parts = [entry.wantsMetadata ? 'metadata' : null, entry.wantsIcon ? 'icon' : null]
                .filter(Boolean)
                .join(' and ');
            messages.push(`updated ${parts}`);
        }

        if (entry.wantsScreenshots) {
            await uploadScreenshots(baseUrl, listing, entry.screenshots, token);
            messages.push(`uploaded ${entry.screenshots.length} screenshot(s)`);
        }

        result.status = 'success';
        result.message = messages.join('; ');
        setOutput(`plugin-${index}-status`, 'success');
        setOutput(`plugin-${index}-name`, displayName);
        console.log(`${displayName}: ${result.message}`);
    } catch (error) {
        result.status = 'failed';
        result.message = error instanceof Error ? error.message : String(error);
        setOutput(`plugin-${index}-status`, 'failed');
        setOutput(`plugin-${index}-name`, displayName);
        setOutput(`plugin-${index}-error`, result.message);
        console.error(`${displayName}: ${result.message}`);
    }

    return result;
}

function writeOutputs(results) {
    const succeeded = results.filter((r) => r.status === 'success').length;
    const skipped = results.filter((r) => r.status === 'skipped').length;
    const failed = results.filter((r) => r.status === 'failed').length;

    const overall = failed > 0 ? 'failure' : skipped === results.length ? 'skipped' : 'success';
    setOutput('status', overall);
    setOutput('manifest-total', String(results.length));
    setOutput('manifest-succeeded', String(succeeded));
    setOutput('manifest-skipped', String(skipped));
    setOutput('manifest-failed', String(failed));
    setOutput(
        'manifest-results',
        JSON.stringify(
            results.map((r) => ({
                name: r.name,
                status: r.status,
                listingId: r.listingId,
                listingName: r.listingName,
                publishedVersion: r.publishedVersion,
                message: r.message,
            })),
        ),
    );
}

function writeSummary(results) {
    const lines = [
        '### 🛒 Pumpkin Market multi-plugin release',
        '',
        '| Plugin | Status | Details |',
        '| --- | --- | --- |',
    ];
    for (const result of results) {
        const icon = result.status === 'success' ? '✅' : result.status === 'skipped' ? '⚠️' : '❌';
        const details = escapeMarkdownText(result.message || '');
        lines.push(`| ${escapeMarkdownText(result.name)} | ${icon} ${result.status} | ${details} |`);
    }
    const succeeded = results.filter((r) => r.status === 'success').length;
    const skipped = results.filter((r) => r.status === 'skipped').length;
    const failed = results.filter((r) => r.status === 'failed').length;
    lines.push('');
    lines.push(
        `**${succeeded}** succeeded, **${skipped}** skipped, **${failed}** failed out of **${results.length}** entries.`,
    );
    lines.push('');
    appendSummary(lines.join('\n'));
}

function stringField(record, field, label) {
    const value = record[field];
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new Error(`${label}: ${field} must be a string`);
    return value.trim();
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
