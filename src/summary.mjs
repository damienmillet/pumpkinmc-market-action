import * as fs from 'node:fs';

export function escapeWorkflowCommand(value) {
    return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function escapeMarkdownText(value) {
    return String(value).replace(/[\\`*_\[\]<>]/g, '\\$&');
}

export function appendSummary(markdown) {
    const file = process.env.GITHUB_STEP_SUMMARY;
    if (file) {
        fs.appendFileSync(file, markdown);
    } else {
        console.log(markdown);
    }
}

export function logError(message) {
    console.error(`::error::${escapeWorkflowCommand(message)}`);
}

export function logWarning(message) {
    console.warn(`::warning::${escapeWorkflowCommand(message)}`);
}
