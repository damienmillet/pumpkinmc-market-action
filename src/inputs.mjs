import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export function getInput(name) {
    const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
    return (process.env[key] ?? '').trim();
}

export function setOutput(name, value) {
    const text = String(value);
    const file = process.env.GITHUB_OUTPUT;
    if (!file) {
        console.log(`${name}=${text}`);
        return;
    }
    const delimiter = `eof_${randomUUID()}`;
    fs.appendFileSync(file, `${name}<<${delimiter}\n${text}\n${delimiter}\n`);
}
