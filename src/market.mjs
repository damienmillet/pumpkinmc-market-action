import { readFileSync } from 'node:fs';
import * as path from 'node:path';

export const MARKET_URL = 'https://market.pumpkinmc.org';

const SEARCH_PAGE_SIZE = 20;
const MAX_SEARCH_PAGES = 10;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_BODY_CHARS = 4096;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function marketUrl(input) {
    const value = input.trim() || MARKET_URL;
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('api-url must be an absolute URL');
    }
    // Plain HTTP is allowed only for local test servers; the action sends a Bearer token.
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))) {
        throw new Error('api-url must use https');
    }
    return value.replace(/\/+$/, '');
}

export function marketFetch(url, options = {}) {
    return fetch(url, { ...options, signal: AbortSignal.timeout(30_000) });
}

export async function readBoundedJson(response) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
        throw new RangeError(`Market response exceeded ${MAX_RESPONSE_BYTES} bytes`);
    }
    return JSON.parse(buffer.toString('utf8'));
}

export async function safeResponseBody(response, secret) {
    let text;
    try {
        text = (await response.text()).slice(0, MAX_ERROR_BODY_CHARS);
    } catch {
        return '';
    }
    if (secret) text = text.split(secret).join('[redacted]');
    return text;
}

export async function findListingById(baseUrl, id) {
    const response = await marketFetch(`${baseUrl}/api/v1/rest/plugins/${encodeURIComponent(id)}`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`Could not look up Market plugin ${JSON.stringify(id)} (${response.status})`);
    return parseListingResponse(response);
}

export async function findListingByName(baseUrl, name, secret) {
    const matches = new Map();
    for (let page = 1; page <= MAX_SEARCH_PAGES; page++) {
        const listings = await searchPage(baseUrl, name, page, secret);
        for (const listing of listings.filter((candidate) => isExactName(candidate, name))) {
            if (!isValidListing(listing)) throw new Error('Market plugin lookup response was not a valid listing');
            matches.set(listing.id, listing);
        }
        if (listings.length < SEARCH_PAGE_SIZE) break;
        if (page === MAX_SEARCH_PAGES && !matches.size) {
            throw new Error(
                `Market search for ${JSON.stringify(name)} returned more than ${MAX_SEARCH_PAGES * SEARCH_PAGE_SIZE} results without an exact match; use plugin-id instead`,
            );
        }
    }
    if (matches.size > 1) throw new Error(`Market has multiple listings named ${JSON.stringify(name)}`);
    return matches.values().next().value;
}

export async function publishVersion(baseUrl, listing, { version, track, releaseNotes, wasmFile, token }) {
    const file = path.resolve(wasmFile);
    const metadata = { version, track };
    if (releaseNotes) metadata.releaseNotes = releaseNotes;
    const form = new FormData();
    form.append('wasm', new Blob([readFileSync(file)], { type: 'application/wasm' }), path.basename(file));
    form.append('metadata', JSON.stringify(metadata));
    const response = await marketFetch(`${baseUrl}/api/plugins/${listing.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
    });
    if (!response.ok) {
        throw new Error(
            `Market update for ${listing.name} failed (${response.status}): ${await safeResponseBody(response, token)}`,
        );
    }
}

const IMAGE_CONTENT_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};

export function imageContentType(file) {
    const type = IMAGE_CONTENT_TYPES[path.extname(file).toLowerCase()];
    if (!type) {
        throw new Error(`Unsupported image format for ${file}: expected one of ${Object.keys(IMAGE_CONTENT_TYPES).join(', ')}`);
    }
    return type;
}

export async function updateListing(baseUrl, listing, { metadata, iconFile }, token) {
    if (!metadata && !iconFile) throw new Error('updateListing requires metadata or an icon file');
    const form = new FormData();
    if (metadata) form.append('metadata', JSON.stringify(metadata));
    if (iconFile) {
        const file = path.resolve(iconFile);
        form.append('preview_image', new Blob([readFileSync(file)], { type: imageContentType(file) }), path.basename(file));
    }
    const response = await marketFetch(`${baseUrl}/api/plugins/${listing.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
    });
    if (!response.ok) {
        throw new Error(
            `Market update for ${listing.name} failed (${response.status}): ${await safeResponseBody(response, token)}`,
        );
    }
}

export async function uploadScreenshots(baseUrl, listing, files, token) {
    const form = new FormData();
    for (const file of files) {
        const resolved = path.resolve(file);
        form.append(
            'screenshots',
            new Blob([readFileSync(resolved)], { type: imageContentType(resolved) }),
            path.basename(resolved),
        );
    }
    const response = await marketFetch(`${baseUrl}/api/plugins/${listing.id}/screenshots`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
    });
    if (!response.ok) {
        throw new Error(
            `Market screenshot upload for ${listing.name} failed (${response.status}): ${await safeResponseBody(response, token)}`,
        );
    }
}

async function searchPage(baseUrl, name, page, secret) {
    const searchUrl = new URL(`${baseUrl}/api/v1/rest/plugins`);
    searchUrl.searchParams.set('q', name);
    searchUrl.searchParams.set('limit', String(SEARCH_PAGE_SIZE));
    searchUrl.searchParams.set('page', String(page));
    const response = await marketFetch(searchUrl);
    if (!response.ok) {
        throw new Error(`Could not search Market plugins (${response.status}): ${await safeResponseBody(response, secret)}`);
    }
    const listings = await readBoundedJson(response);
    if (!Array.isArray(listings)) throw new Error('Market plugin search response was not an array');
    return listings;
}

async function parseListingResponse(response) {
    let listing;
    try {
        listing = await readBoundedJson(response);
    } catch (error) {
        if (error instanceof RangeError) throw error;
        throw new Error('Market plugin lookup response was not valid JSON');
    }
    if (!isValidListing(listing)) throw new Error('Market plugin lookup response was not a valid listing');
    return listing;
}

// A listing without a published version has `version` null, an empty string or no field at all.
function isValidListing(listing) {
    return (
        Number.isInteger(listing?.id) &&
        typeof listing.name === 'string' &&
        Boolean(listing.name) &&
        (listing.version === undefined || listing.version === null || typeof listing.version === 'string')
    );
}

function isExactName(listing, name) {
    return typeof listing?.name === 'string' && listing.name.toLowerCase() === name.toLowerCase();
}
