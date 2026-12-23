/** Collects a process's output line by line, without color codes, and lets tests wait for a line. */
export class LogBuffer {
    /** Every non-blank line seen so far. */
    lines = [];
    waiters = [];

    /**
     * Starts collecting a stream.
     * @param {NodeJS.ReadableStream} stream - A process's stdout or stderr.
     */
    attach(stream) {
        let pending = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
            pending += chunk;
            const parts = pending.split(/\r?\n/);
            pending = parts.pop() ?? '';
            for (const part of parts) {
                const line = stripAnsi(part);
                if (line.trim()) this.lines.push(line);
            }
            this.notify();
        });
        stream.once('end', () => {
            const line = stripAnsi(pending);
            if (line.trim()) this.lines.push(line);
            this.notify();
        });
    }

    /** Wakes everything that is waiting so it can look again. Call when the process state changes. */
    notify() {
        const waiters = this.waiters;
        this.waiters = [];
        for (const wake of waiters) wake();
    }

    /**
     * Waits for a line to match.
     * @param {RegExp} pattern - What to look for.
     * @param {object} options - When to give up.
     * @param {number} options.fromIndex - Only consider lines from this index on.
     * @param {() => boolean} options.isOver - Whether the process has ended, so waiting is pointless.
     * @param {string} options.process - What the process is, for the error message.
     * @param {number} options.timeoutMs - Give up after this many milliseconds.
     * @returns {Promise<string>} The first matching line.
     * @throws {Error} When the process ends or the time runs out first, with the last output attached.
     */
    async waitFor(pattern, options) {
        const deadline = Date.now() + options.timeoutMs;
        for (;;) {
            const hit = this.lines.slice(options.fromIndex).find((l) => {
                pattern.lastIndex = 0;
                return pattern.test(l);
            });
            if (hit) return hit;
            if (options.isOver()) {
                throw new Error(`${options.process} exited before ${pattern} appeared\n${this.tail()}`);
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw new Error(`Timed out after ${options.timeoutMs} ms waiting for ${pattern}\n${this.tail()}`);
            }
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, remaining);
                this.waiters.push(() => {
                    clearTimeout(timer);
                    resolve();
                });
            });
        }
    }

    /**
     * The last lines of output.
     * @param {number} count - How many lines.
     * @returns {string} A block of text for error messages.
     */
    tail(count = 40) {
        return `--- last server output ---\n${this.lines.slice(-count).join('\n')}`;
    }

    /**
     * All output.
     * @returns {string} Every line joined with newlines.
     */
    text() {
        return this.lines.join('\n');
    }
}

/** Removes ANSI escape codes from a string. */
function stripAnsi(value) {
    return value.replace(/\x1b\[[0-9;]*m/g, '');
}
