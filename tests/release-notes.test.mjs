import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveReleaseNotes } from '../src/release-notes.mjs';
import { makeTempDir } from './helpers.mjs';

test('returns the direct input when set', () => {
    assert.equal(resolveReleaseNotes('Direct notes', ''), 'Direct notes');
});

test('returns the direct input when both inputs are set', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'notes.md');
    fs.writeFileSync(file, 'File notes');
    assert.equal(resolveReleaseNotes('Direct notes', file), 'Direct notes');
});

test('returns empty string when neither input is set', () => {
    assert.equal(resolveReleaseNotes('', ''), '');
});

test('reads notes from a file when only the file input is set', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'notes.md');
    fs.writeFileSync(file, '## Changes\n- Fix plugin behavior\n');
    assert.equal(resolveReleaseNotes('', file), '## Changes\n- Fix plugin behavior\n');
});

test('sends file content unchanged, preserving leading and trailing whitespace', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'notes.md');
    fs.writeFileSync(file, '\n  Indented notes  \n\n');
    assert.equal(resolveReleaseNotes('', file), '\n  Indented notes  \n\n');
});

test('throws when the file does not exist', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'missing.md');
    assert.throws(() => resolveReleaseNotes('', file), /Release notes file not found/);
});

test('throws when the path is a directory', () => {
    const dir = makeTempDir();
    assert.throws(() => resolveReleaseNotes('', dir), /Release notes file not found/);
});

test('throws when the file is empty', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'empty.md');
    fs.writeFileSync(file, '');
    assert.throws(() => resolveReleaseNotes('', file), /Release notes file is empty/);
});

test('throws when the file contains only whitespace', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'whitespace.md');
    fs.writeFileSync(file, '  \n\t\n  ');
    assert.throws(() => resolveReleaseNotes('', file), /Release notes file is empty/);
});

test('throws when the file is not valid UTF-8', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'invalid.md');
    fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0xfd]));
    assert.throws(() => resolveReleaseNotes('', file), /not valid UTF-8/);
});

test('throws when the file exceeds the size limit', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'oversized.md');
    fs.writeFileSync(file, Buffer.alloc(64 * 1024 + 1, 0x61));
    assert.throws(() => resolveReleaseNotes('', file), /exceeds the 65536-byte limit/);
});

test('accepts a file exactly at the size limit', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'exact.md');
    fs.writeFileSync(file, Buffer.alloc(64 * 1024, 0x61));
    const result = resolveReleaseNotes('', file);
    assert.equal(result.length, 64 * 1024);
});

test('does not validate the file when the direct input is set', () => {
    assert.equal(resolveReleaseNotes('Direct notes', '/nonexistent/path.md'), 'Direct notes');
});
