import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function parseActionYaml(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    const result = { inputs: [], outputs: [] };
    let section = null;
    let currentItem = null;

    for (const line of content.split('\n')) {
        if (line === 'inputs:') {
            section = 'inputs';
            continue;
        }
        if (line === 'outputs:') {
            section = 'outputs';
            continue;
        }
        if (line === 'runs:' || line === 'branding:') {
            section = null;
            currentItem = null;
            continue;
        }
        if (!section) continue;

        const itemMatch = line.match(/^    ([a-z][a-z0-9-]*):$/);
        if (itemMatch) {
            currentItem = { name: itemMatch[1], description: '', required: false, default: '' };
            result[section].push(currentItem);
            continue;
        }
        if (!currentItem) continue;

        const descMatch = line.match(/^        description: (.+)$/);
        if (descMatch) {
            currentItem.description = descMatch[1];
            continue;
        }
        const reqMatch = line.match(/^        required: (true|false)$/);
        if (reqMatch) {
            currentItem.required = reqMatch[1] === 'true';
            continue;
        }
        const defMatch = line.match(/^        default: (.+)$/);
        if (defMatch) {
            currentItem.default = defMatch[1];
        }
    }

    return result;
}

function escapePipes(text) {
    return text.replace(/\|/g, '\\|');
}

function formatDefault(value) {
    if (!value) return '';
    const cleaned = value.replace(/^['"]|['"]$/g, '');
    if (cleaned === '') return '""';
    if (cleaned === 'false' || cleaned === 'true') return cleaned;
    return `\`${cleaned}\``;
}

function generateInputsTable(inputs) {
    const rows = [
        '| Input | Required | Default | Description |',
        '| --- | --- | --- | --- |',
    ];
    for (const input of inputs) {
        const required = input.required ? 'Yes' : 'No';
        const def = formatDefault(input.default);
        rows.push(`| \`${input.name}\` | ${required} | ${def} | ${escapePipes(input.description)} |`);
    }
    return rows.join('\n');
}

function generateOutputsTable(outputs) {
    const rows = [
        '| Output | Description |',
        '| --- | --- |',
    ];
    for (const output of outputs) {
        rows.push(`| \`${output.name}\` | ${escapePipes(output.description)} |`);
    }
    return rows.join('\n');
}

function replaceTableSection(content, sectionName, newTable) {
    const header = `## ${sectionName}\n\n`;
    const startIdx = content.indexOf(header);
    if (startIdx === -1) return { content, found: false };

    const tableStart = startIdx + header.length;
    const nextSectionMatch = content.slice(tableStart).match(/\n\n(?!\|)/);
    const tableEnd = nextSectionMatch
        ? tableStart + nextSectionMatch.index
        : content.length;

    const existing = content.slice(tableStart, tableEnd).trim();
    if (existing === newTable) {
        return { content, found: true, changed: false };
    }

    const updated = content.slice(0, tableStart) + newTable + content.slice(tableEnd);
    return { content: updated, found: true, changed: true };
}

function processAction(actionPath, readmePath) {
    const action = parseActionYaml(actionPath);
    const readme = fs.readFileSync(readmePath, 'utf8');
    let content = readme;
    let changed = false;

    if (action.inputs.length > 0) {
        const table = generateInputsTable(action.inputs);
        const result = replaceTableSection(content, 'Inputs', table);
        if (result.found && result.changed) {
            content = result.content;
            changed = true;
        }
    }

    if (action.outputs.length > 0) {
        const table = generateOutputsTable(action.outputs);
        const result = replaceTableSection(content, 'Outputs', table);
        if (result.found && result.changed) {
            content = result.content;
            changed = true;
        }
    }

    return { content, changed };
}

function findActions() {
    const actions = [];

    const rootAction = path.join(REPO_ROOT, 'action.yml');
    const rootReadme = path.join(REPO_ROOT, 'README.md');
    if (fs.existsSync(rootAction) && fs.existsSync(rootReadme)) {
        actions.push({ actionPath: rootAction, readmePath: rootReadme, name: 'root' });
    }

    const actionsDir = path.join(REPO_ROOT, 'actions');
    if (fs.existsSync(actionsDir)) {
        for (const entry of fs.readdirSync(actionsDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const actionPath = path.join(actionsDir, entry.name, 'action.yml');
            const readmePath = path.join(actionsDir, entry.name, 'README.md');
            if (fs.existsSync(actionPath) && fs.existsSync(readmePath)) {
                actions.push({ actionPath, readmePath, name: entry.name });
            }
        }
    }

    return actions;
}

const checkMode = process.argv.includes('--check');
const actions = findActions();
let hasChanges = false;

for (const { actionPath, readmePath, name } of actions) {
    const relReadme = path.relative(REPO_ROOT, readmePath);
    const { content, changed } = processAction(actionPath, readmePath);

    if (changed) {
        hasChanges = true;
        if (checkMode) {
            console.error(`STALE: ${relReadme}`);
        } else {
            fs.writeFileSync(readmePath, content);
            console.log(`Updated: ${relReadme}`);
        }
    } else {
        console.log(`OK: ${relReadme}`);
    }
}

if (checkMode && hasChanges) {
    console.error('\nRun `node scripts/generate-readme-tables.mjs` to update.');
    process.exit(1);
}
