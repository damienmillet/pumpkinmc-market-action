import * as fs from 'node:fs';
import * as path from 'node:path';
import { getInput, setOutput } from '../../../src/inputs.mjs';
import { generateMarketMetadata } from '../../../src/market-metadata.mjs';
import { appendSummary, escapeMarkdownText, escapeWorkflowCommand, logError } from '../../../src/summary.mjs';

const infoFile = getInput('plugin-info-file');
const readmeFile = getInput('readme-file');
const outputFile = getInput('output-file');

try {
    main();
} catch (error) {
    logError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

function main() {
    if (!infoFile) throw new Error('plugin-info-file is required');
    if (!outputFile) throw new Error('output-file is required');
    const infoPath = path.resolve(process.cwd(), infoFile);
    if (!fs.existsSync(infoPath) || !fs.statSync(infoPath).isFile()) {
        throw new Error(`Plugin info file not found: ${infoPath}`);
    }
    let info;
    try {
        info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    } catch (error) {
        throw new Error(`Could not parse plugin info file ${infoPath}: ${error instanceof Error ? error.message : error}`);
    }
    let readme = '';
    if (readmeFile) {
        const readmePath = path.resolve(process.cwd(), readmeFile);
        if (!fs.existsSync(readmePath) || !fs.statSync(readmePath).isFile()) {
            throw new Error(`README file not found: ${readmePath}`);
        }
        readme = fs.readFileSync(readmePath, 'utf8');
    }
    const metadata = generateMarketMetadata({
        info,
        readme,
        locale: getInput('locale') || 'en-US',
        repositoryUrl: getInput('repository-url'),
        releaseTag: getInput('release-tag'),
        readmePath: getInput('readme-path') || readmeFile || 'README.md',
    });
    const output = path.resolve(process.cwd(), outputFile);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, `${JSON.stringify(metadata, null, 2)}\n`);
    setOutput('metadata-file', output);
    setOutput('command-count', String(metadata.commands.length));
    setOutput('locale-count', String(Object.keys(metadata.translatedDescriptions).length));
    const message = `Generated Market metadata for ${metadata.name} with ${metadata.commands.length} command(s) at ${output}.`;
    console.log(escapeWorkflowCommand(message));
    appendSummary(`### 🧾 Market metadata generated\n${escapeMarkdownText(message)}\n`);
}
