import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { freePort } from './ports.mjs';

function resolveServerFilePath(dir, relative) {
    const normalized = path.win32.normalize(relative);
    if (path.win32.parse(relative).root !== '' || normalized === '..' || normalized.startsWith('..\\')) {
        throw new Error(`Seeded file path must be relative to and remain inside the server directory: ${relative}`);
    }
    return path.resolve(dir, relative);
}

function assertUniquePluginBasenames(plugins) {
    const seen = new Map();
    for (const plugin of plugins) {
        const basename = path.basename(plugin);
        const key = basename.toLowerCase();
        if (seen.has(key)) {
            throw new Error(`Plugin paths collide in the server's plugins folder: ${seen.get(key)} and ${basename}`);
        }
        seen.set(key, basename);
    }
}

/**
 * The `pumpkin.toml` overrides every test server gets: free ports on loopback,
 * no LAN broadcast, telemetry or terminal UI, and no prompting for plugin
 * permissions.
 */
export function baseConfig(javaPort, bedrockPort) {
    return {
        networking: {
            java: { address: `127.0.0.1:${javaPort}` },
            bedrock: { nethernet: { address: `127.0.0.1:${bedrockPort}` } },
            lan_broadcast: { enabled: false },
        },
        telemetry: { enabled: false },
        plugins: { ask_permission_confirmation: false, hot_reload: false },
        commands: { use_tty: false },
        logging: { color: false },
    };
}

function deepMerge(target, source) {
    const result = { ...target };
    for (const [key, value] of Object.entries(source)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && result[key] && typeof result[key] === 'object') {
            result[key] = deepMerge(result[key], value);
        } else {
            result[key] = value;
        }
    }
    return result;
}

function tomlEscape(value) {
    if (typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return String(value);
    return JSON.stringify(value);
}

function toToml(obj, prefix = '') {
    const lines = [];
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            lines.push(...toToml(value, fullKey));
        } else {
            lines.push(`${fullKey} = ${tomlEscape(value)}`);
        }
    }
    return lines;
}

/**
 * Creates a temporary directory with a `pumpkin.toml`, the plugins and any
 * seeded files.
 */
export async function prepareServerDir(options = {}) {
    const plugins = options.plugins ?? [];
    assertUniquePluginBasenames(plugins);

    const files = Object.entries(options.files ?? {});
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pumpkin-smoke-test-'));
    try {
        const javaPort = await freePort();
        const bedrockPort = await freePort();
        const fileTargets = files.map(([relative, content]) => ({
            content,
            file: resolveServerFilePath(dir, relative),
        }));

        fs.mkdirSync(path.join(dir, 'plugins'));
        for (const plugin of plugins) {
            fs.copyFileSync(plugin, path.join(dir, 'plugins', path.basename(plugin)));
        }
        for (const { file, content } of fileTargets) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, content);
        }
        const config = deepMerge(baseConfig(javaPort, bedrockPort), options.config ?? {});
        const tomlLines = toToml(config);
        fs.writeFileSync(path.join(dir, 'pumpkin.toml'), `${tomlLines.join('\n')}\n`);
        return { dir, javaPort, bedrockPort };
    } catch (error) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw error;
    }
}
