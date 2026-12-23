import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_RELEASE_NOTES_BYTES = 64 * 1024;

// Resolves the release notes from the direct input or the file input.
// The direct input wins when both are set. Throws on invalid file input.
export function resolveReleaseNotes(directInput, fileInput) {
    if (directInput) return directInput;
    if (!fileInput) return '';

    const file = path.resolve(process.cwd(), fileInput);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        throw new Error(`Release notes file not found: ${file}`);
    }

    const buffer = fs.readFileSync(file);
    if (buffer.byteLength > MAX_RELEASE_NOTES_BYTES) {
        throw new Error(`Release notes file exceeds the ${MAX_RELEASE_NOTES_BYTES}-byte limit: ${file}`);
    }

    let text;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
        throw new Error(`Release notes file is not valid UTF-8: ${file}`);
    }

    if (!text.trim()) {
        throw new Error(`Release notes file is empty: ${file}`);
    }

    return text;
}
