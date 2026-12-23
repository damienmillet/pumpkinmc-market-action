import * as fs from 'node:fs';
import * as path from 'node:path';

const FULL_METADATA_FIELDS = [
    'name',
    'category',
    'sourceLink',
    'youtubeVideoUrl',
    'keywords',
    'translatedDescriptions',
    'isEarlyAccess',
    'commands',
];

// Validates a pre-parsed metadata object. Throws on invalid input.
// Returns the metadata object on success.
export function validateMetadataObject(metadata, updateMode = 'patch') {
    const mode = (updateMode || 'patch').trim().toLowerCase();
    if (mode !== 'patch' && mode !== 'full') throw new Error('update-mode must be patch or full');
    if (!isRecord(metadata)) throw new Error('metadata must be a JSON object');
    if (Object.keys(metadata).length === 0) throw new Error('Metadata must not be empty');
    validateMetadata(metadata);
    if (mode === 'full') {
        const missing = FULL_METADATA_FIELDS.filter((field) => !Object.hasOwn(metadata, field));
        if (missing.length) throw new Error(`Full metadata is missing fields: ${missing.join(', ')}`);
    }
    return metadata;
}

// Builds the listing metadata object from the action inputs, or returns null
// when no metadata input was provided. Throws on invalid input.
export function buildMetadata(inputs) {
    const updateMode = (inputs.updateMode || 'patch').trim().toLowerCase();
    if (updateMode !== 'patch' && updateMode !== 'full') throw new Error('update-mode must be patch or full');

    let metadata = {};
    if (inputs.metadataFile) {
        const file = path.resolve(process.cwd(), inputs.metadataFile);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Metadata file not found: ${file}`);
        try {
            metadata = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch (error) {
            throw new Error(`Could not parse metadata file ${file}: ${error instanceof Error ? error.message : error}`);
        }
        if (!isRecord(metadata)) throw new Error('metadata-file must contain a JSON object');
        metadata = { ...metadata };
    }

    let hasDirectInput = false;
    const set = (field, value) => {
        metadata[field] = value;
        hasDirectInput = true;
    };

    if (inputs.displayName.trim()) set('name', inputs.displayName.trim());
    if (inputs.category.trim()) set('category', inputs.category.trim());
    if (inputs.sourceLink.trim()) set('sourceLink', inputs.sourceLink.trim());
    if (inputs.youtubeVideoUrl.trim()) set('youtubeVideoUrl', inputs.youtubeVideoUrl.trim());
    if (inputs.keywords.trim()) set('keywords', inputs.keywords.trim());
    if (inputs.translatedDescriptions.trim()) {
        set('translatedDescriptions', parseJsonInput('translated-descriptions', inputs.translatedDescriptions));
    }
    if (inputs.isEarlyAccess.trim()) {
        const value = inputs.isEarlyAccess.trim().toLowerCase();
        if (value !== 'true' && value !== 'false') throw new Error('is-early-access must be true or false');
        set('isEarlyAccess', value === 'true');
    }
    if (inputs.commands.trim()) {
        const commands = parseJsonInput('commands', inputs.commands);
        validateCommands(commands);
        set('commands', commands);
    }
    if (inputs.description.trim()) {
        const existing = metadata.translatedDescriptions;
        if (existing !== undefined && !isStringRecord(existing)) {
            throw new Error('metadata translatedDescriptions must be an object of strings when using description');
        }
        metadata.translatedDescriptions = { ...(existing ?? {}), 'en-US': inputs.description.trim() };
        hasDirectInput = true;
    }

    if (!inputs.metadataFile && !hasDirectInput) return null;

    return validateMetadataObject(metadata, updateMode);
}

function parseJsonInput(name, value) {
    try {
        return JSON.parse(value);
    } catch (error) {
        throw new Error(`${name} must contain valid JSON: ${error instanceof Error ? error.message : error}`);
    }
}

function validateMetadata(metadata) {
    for (const field of ['name', 'category']) {
        if (Object.hasOwn(metadata, field) && typeof metadata[field] !== 'string') {
            throw new Error(`metadata ${field} must be a string`);
        }
        if (Object.hasOwn(metadata, field) && !metadata[field].trim()) {
            throw new Error(`metadata ${field} must not be empty`);
        }
    }
    for (const field of ['sourceLink', 'youtubeVideoUrl', 'keywords']) {
        if (Object.hasOwn(metadata, field) && metadata[field] !== null && typeof metadata[field] !== 'string') {
            throw new Error(`metadata ${field} must be a string or null`);
        }
    }
    if (
        Object.hasOwn(metadata, 'translatedDescriptions') &&
        metadata.translatedDescriptions !== null &&
        typeof metadata.translatedDescriptions !== 'string' &&
        !isStringRecord(metadata.translatedDescriptions)
    ) {
        throw new Error('metadata translatedDescriptions must be a string, null, or an object of strings');
    }
    if (Object.hasOwn(metadata, 'isEarlyAccess') && typeof metadata.isEarlyAccess !== 'boolean') {
        throw new Error('metadata isEarlyAccess must be a boolean');
    }
    if (Object.hasOwn(metadata, 'commands')) validateCommands(metadata.commands);
}

function validateCommands(commands) {
    if (!Array.isArray(commands)) throw new Error('commands must be a JSON array');
    for (const [index, command] of commands.entries()) {
        if (!isRecord(command) || typeof command.name !== 'string' || !command.name.trim()) {
            throw new Error(`commands[${index}] must be an object with a non-empty name`);
        }
        if (
            command.aliases !== undefined &&
            (!Array.isArray(command.aliases) || !command.aliases.every((alias) => typeof alias === 'string'))
        ) {
            throw new Error(`commands[${index}].aliases must be an array of strings`);
        }
        if (command.id !== undefined && (!Number.isInteger(command.id) || command.id < 1)) {
            throw new Error(`commands[${index}].id must be a positive integer`);
        }
        if (command.permission !== undefined && typeof command.permission !== 'string') {
            throw new Error(`commands[${index}].permission must be a string`);
        }
        if (
            command.display_order !== undefined &&
            (!Number.isInteger(command.display_order) || command.display_order < 0)
        ) {
            throw new Error(`commands[${index}].display_order must be a non-negative integer`);
        }
        if (
            command.description !== undefined &&
            command.description !== null &&
            typeof command.description !== 'string' &&
            !isStringRecord(command.description)
        ) {
            throw new Error(`commands[${index}].description must be a string or an object of localized strings`);
        }
    }
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringRecord(value) {
    return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');
}
