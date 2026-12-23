import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolvePumpkinBinary } from './binary.mjs';
import { LogBuffer } from './log-buffer.mjs';
import { prepareServerDir } from './server-dir.mjs';

const READY = /Server is now running/;

// A port is free when the harness picks it and again when the server binds it,
// and something else on the machine may take it in between. That is nobody
// else's doing, so a server that starts and then finds a port taken is started
// again on ports of its own.
const PORT_TAKEN = /Address already in use/;
/** How many times a server is started before the start is failed. */
const START_ATTEMPTS = 3;

// Errors Pumpkin logs on every first start of an empty server directory, with
// or without plugins. Ignored by errors() so tests only fail on new problems.
const BASELINE_ERRORS = [/Failed to save level\.dat: Info not found!/];
const children = new Set();

// A crashed or interrupted test run must not leave servers holding ports.
function killChildren() {
    for (const child of children) child.kill('SIGKILL');
}
process.once('exit', killChildren);
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        killChildren();
        if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    });
}

/** A running Pumpkin server in a temporary directory. Start one with `startPumpkin`. */
export class PumpkinInstance {
    log = new LogBuffer();
    exited;
    hasExited = false;
    failure;
    stopping;

    constructor(child, server, name) {
        this.child = child;
        this.server = server;
        this.name = name;
        children.add(child);
        this.exited = new Promise((resolve) => {
            let settled = false;
            const settle = (code) => {
                if (settled) return;
                settled = true;
                this.hasExited = true;
                children.delete(child);
                this.log.notify();
                resolve(code);
            };
            child.once('error', (error) => {
                this.failure ??= error;
                settle(null);
            });
            child.once('exit', () => {
                this.hasExited = true;
                this.log.notify();
            });
            child.once('close', settle);
            child.stdin.on('error', (error) => {
                this.failure ??= error;
                this.log.notify();
                if (!this.hasExited) child.kill('SIGKILL');
            });
        });
        this.log.attach(child.stdout);
        this.log.attach(child.stderr);
    }

    /**
     * Starts a server and waits until it is running.
     * @param {object} options - What to put in its directory and how to name its log.
     * @returns {Promise<PumpkinInstance>} The running server.
     * @throws {Error} When it doesn't start in time, or keeps losing its port to another process.
     */
    static async start(options = {}) {
        const bin = await resolvePumpkinBinary();
        for (let attempt = 1; ; attempt++) {
            const server = await prepareServerDir(options);
            const child = spawn(bin, [], {
                cwd: server.dir,
                stdio: 'pipe',
                env: { ...process.env, RUST_LOG: options.logLevel ?? 'info' },
            });
            const instance = new PumpkinInstance(child, server, options.name ?? 'pumpkin');
            try {
                await instance.waitForLog(options.readyPattern ?? READY, options.readyTimeoutMs ?? 90_000);
                return instance;
            } catch (err) {
                await instance.stop();
                if (attempt < START_ATTEMPTS && PORT_TAKEN.test(instance.logs())) continue;
                throw err;
            }
        }
    }

    /** The server's temporary directory. */
    get dir() {
        return this.server.dir;
    }

    /** The port the Java edition listens on. */
    get javaPort() {
        return this.server.javaPort;
    }

    /** The port the Bedrock edition listens on. */
    get bedrockPort() {
        return this.server.bedrockPort;
    }

    /** Every log line so far, without color codes. */
    get lines() {
        return this.log.lines;
    }

    /**
     * Where Pumpkin keeps a plugin's private data.
     * @param {string} pluginName - The plugin's name.
     * @returns {string} The folder on disk.
     */
    pluginDataDir(pluginName) {
        return path.join(this.dir, 'plugins', 'data', pluginName);
    }

    /**
     * All log output.
     * @returns {string} Every line joined with newlines.
     */
    logs() {
        return this.log.text();
    }

    /**
     * ERROR log lines, minus the known first-start baseline.
     * @returns {string[]} The lines.
     */
    errors() {
        return this.lines.filter((l) => /\bERROR\b/.test(l) && !BASELINE_ERRORS.some((b) => b.test(l)));
    }

    /**
     * Waits for a log line.
     * @param {RegExp} pattern - What to look for.
     * @param {number} timeoutMs - How long to wait.
     * @param {number} fromIndex - Only consider lines from this index on, to ignore earlier output.
     * @returns {Promise<string>} The first matching line.
     * @throws {Error} When the server exits or the time runs out first.
     */
    async waitForLog(pattern, timeoutMs = 30_000, fromIndex = 0) {
        try {
            return await this.log.waitFor(pattern, {
                timeoutMs,
                fromIndex,
                isOver: () => this.hasExited || Boolean(this.failure),
                process: 'Pumpkin',
            });
        } catch (error) {
            if (this.failure) {
                throw new Error(`Pumpkin failed: ${this.failure.message}\n${error.message}`, {
                    cause: this.failure,
                });
            }
            throw error;
        }
    }

    /**
     * Runs a console command.
     * @param {string} text - The command, for example `list`.
     */
    command(text) {
        if (this.hasExited || this.failure || this.child.stdin.destroyed || this.child.stdin.writableEnded) return;
        this.child.stdin.write(`${text}\n`);
    }

    /** Stops the server (console `stop`, then SIGKILL after 20 s) and removes its directory. */
    stop() {
        this.stopping ??= this.stopOnce();
        return this.stopping;
    }

    async stopOnce() {
        let killer;
        try {
            if (!this.hasExited) {
                this.command('stop');
                killer = setTimeout(() => this.child.kill('SIGKILL'), 20_000);
            }
            await this.exited;
        } finally {
            if (killer) clearTimeout(killer);
            try {
                this.saveLog();
            } finally {
                if (process.env.PUMPKIN_KEEP_DIR) console.log(`Kept Pumpkin test directory: ${this.dir}`);
                else fs.rmSync(this.dir, { recursive: true, force: true });
            }
        }
    }

    saveLog() {
        const logDir = process.env.PUMPKIN_TEST_LOG_DIR;
        if (!logDir) return;
        fs.mkdirSync(logDir, { recursive: true });
        const file = `${this.name}-${path.basename(this.dir)}.log`.replace(/[^\w.-]/g, '_');
        fs.writeFileSync(path.join(logDir, file), this.logs());
    }
}

/** Starts a Pumpkin server. Shorthand for `PumpkinInstance.start`. */
export const startPumpkin = PumpkinInstance.start;
