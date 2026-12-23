const LINK_TARGET = /(\]\(\s*<?)([^)\s>]+)/g;
const IMAGE_FILE = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

export function generateMarketMetadata({
    info,
    readme = '',
    locale = 'en-US',
    repositoryUrl = '',
    releaseTag = '',
    readmePath = 'README.md',
}) {
    if (!isRecord(info)) throw new Error('plugin info must be a JSON object');
    if (typeof info.name !== 'string' || !info.name.trim()) throw new Error('plugin info name must be a non-empty string');
    if (typeof info.description !== 'string' || !info.description.trim()) {
        throw new Error('plugin info description must be a non-empty string');
    }
    if (typeof locale !== 'string' || !locale.trim()) throw new Error('locale must be a non-empty string');
    const normalizedLocale = locale.trim();
    const descriptions = info.translatedDescriptions === undefined ? {} : stringRecord(info.translatedDescriptions, 'translatedDescriptions');
    const commands = info.commands === undefined ? [] : commandMetadata(info.commands, normalizedLocale);
    let details = '';
    if (readme.trim()) {
        const urls = releaseUrls(repositoryUrl, releaseTag, readmePath);
        details = describeReadme(readme, urls);
    }
    const summary = descriptions[normalizedLocale] ?? info.description.trim();
    const translatedDescriptions = {
        ...descriptions,
        [normalizedLocale]: details ? `${summary.trim()}\n\n${details}` : summary.trim(),
    };
    return { name: info.name.trim(), translatedDescriptions, commands };
}

function commandMetadata(commands, locale) {
    if (!Array.isArray(commands)) throw new Error('plugin info commands must be an array');
    return commands.map((command, index) => {
        if (!isRecord(command)) throw new Error(`commands[${index}] must be an object`);
        const rawName = command.name ?? command.usage;
        if (typeof rawName !== 'string' || !rawName.replace(/^\/+/, '').trim()) {
            throw new Error(`commands[${index}] must have a non-empty name or usage`);
        }
        if (command.aliases !== undefined && (!Array.isArray(command.aliases) || !command.aliases.every((alias) => typeof alias === 'string'))) {
            throw new Error(`commands[${index}].aliases must be an array of strings`);
        }
        if (command.permission !== undefined && typeof command.permission !== 'string') {
            throw new Error(`commands[${index}].permission must be a string`);
        }
        if (command.id !== undefined && (!Number.isInteger(command.id) || command.id < 1)) {
            throw new Error(`commands[${index}].id must be a positive integer`);
        }
        const displayOrder = command.display_order ?? index;
        if (!Number.isInteger(displayOrder) || displayOrder < 0) {
            throw new Error(`commands[${index}].display_order must be a non-negative integer`);
        }
        let description;
        if (typeof command.description === 'string') {
            description = { [locale]: command.description };
        } else if (isRecord(command.description)) {
            description = stringRecord(command.description, `commands[${index}].description`);
        } else {
            throw new Error(`commands[${index}].description must be a string or an object of localized strings`);
        }
        return {
            ...(command.id !== undefined ? { id: command.id } : {}),
            name: rawName.replace(/^\/+/, '').trim(),
            ...(command.aliases !== undefined ? { aliases: [...command.aliases] } : {}),
            ...(command.permission !== undefined ? { permission: command.permission } : {}),
            description: { ...description },
            display_order: displayOrder,
        };
    });
}

function releaseUrls(repositoryUrl, releaseTag, readmePath) {
    if (typeof repositoryUrl !== 'string' || !repositoryUrl.trim()) {
        throw new Error('repository-url is required when readme-file is set');
    }
    if (typeof releaseTag !== 'string' || !releaseTag.trim()) {
        throw new Error('release-tag is required when readme-file is set');
    }
    if (typeof readmePath !== 'string' || !readmePath.trim() || readmePath.startsWith('/') || readmePath.split('/').includes('..')) {
        throw new Error('readme-path must be a repository-relative path');
    }
    let repository;
    try {
        repository = new URL(repositoryUrl.trim().replace(/^git\+/, '').replace(/\.git\/?$/, ''));
    } catch {
        throw new Error('repository-url must be an absolute URL');
    }
    if (repository.protocol !== 'https:') throw new Error('repository-url must use https');
    const base = repository.href.replace(/\/+$/, '');
    const tag = encodeURIComponent(releaseTag.trim());
    const readme = readmePath
        .trim()
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/');
    return {
        blob: `${base}/blob/${tag}/${readme}`,
        raw: `${base}/raw/${tag}/${readme}`,
    };
}

function describeReadme(readme, urls) {
    let markdown = stripGeneratedBlocks(readme);
    let previous;
    do {
        previous = markdown;
        markdown = markdown.replace(/<!--[\s\S]*?-->/g, '');
    } while (markdown !== previous);
    const sections = [];
    let section = { depth: 0, heading: undefined, lines: [] };
    let fence;
    for (const rawLine of markdown.split(/\r?\n/)) {
        const fenceMarker = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine)?.[1];
        if (fence) {
            section.lines.push(rawLine);
            if (fenceMarker?.[0] === fence.character && fenceMarker.length >= fence.length) fence = undefined;
            continue;
        }
        if (fenceMarker) {
            fence = { character: fenceMarker[0], length: fenceMarker.length };
            section.lines.push(rawLine);
            continue;
        }
        const line = absoluteLinks(rawLine, urls);
        const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading) {
            sections.push(section);
            const depth = heading[1].length;
            const title = heading[2].replace(/\s+#+\s*$/, '').trim();
            section = { depth, heading: depth === 1 ? undefined : title, lines: [] };
        } else {
            section.lines.push(line);
        }
    }
    sections.push(section);
    const content = [];
    let skippedDepth;
    for (const current of sections) {
        if (skippedDepth !== undefined) {
            if (current.depth > skippedDepth) continue;
            skippedDepth = undefined;
        }
        if (current.heading && isExcludedSection(current.heading)) {
            skippedDepth = current.depth;
            continue;
        }
        const body = current.lines.join('\n').trim();
        if (!body) continue;
        content.push(current.heading ? `${'#'.repeat(current.depth)} ${current.heading}\n\n${body}` : body);
    }
    return content.join('\n\n').trim();
}

function stripGeneratedBlocks(markdown) {
    const output = [];
    let generated = null;
    for (const line of markdown.split(/\r?\n/)) {
        const begin = /^\s*<!--\s*docs:begin(?:\s+([\w.-]+))?\s*-->/.exec(line);
        const end = /^\s*<!--\s*docs:end(?:\s+([\w.-]+))?\s*-->/.exec(line);
        if (generated !== null) {
            if (begin) throw new Error('nested docs:begin markers are not allowed');
            if (end && (generated.name === undefined || end[1] === generated.name)) generated = null;
            continue;
        }
        if (begin) {
            generated = { name: begin[1] };
            continue;
        }
        if (end) throw new Error('unmatched docs:end marker');
        output.push(line);
    }
    if (generated !== null) throw new Error('unclosed docs:begin marker');
    return output.join('\n');
}

function isExcludedSection(heading) {
    const normalized = heading
        .replace(/^[^\p{L}\p{N}]+/u, '')
        .trim()
        .toLowerCase();
    return /^(?:install(?:ation)?|commands?)(?:\b|$)/.test(normalized);
}

function absoluteLinks(line, urls) {
    return line.replace(LINK_TARGET, (match, prefix, target) => {
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(target)) return match;
        const link = new URL(target, urls.blob);
        return `${prefix}${IMAGE_FILE.test(link.pathname) ? new URL(target, urls.raw).href : link.href}`;
    });
}

function stringRecord(value, field) {
    if (!isRecord(value) || !Object.values(value).every((entry) => typeof entry === 'string')) {
        throw new Error(`${field} must be an object of strings`);
    }
    return { ...value };
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
