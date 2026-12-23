export const METADATA_SECTION = 'pumpkin.metadata';
export const SIGNATURE_SECTION = 'wasm_signature';
export const SIGNING_SECTIONS = [METADATA_SECTION, SIGNATURE_SECTION, 'pumpkin.signature'];

const MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d]);
const HEADER_LENGTH = 8;

function isSigningSection(section) {
    return section.id === 0 && section.name !== undefined && SIGNING_SECTIONS.includes(section.name);
}

function readLeb128(bytes, offset) {
    let value = 0;
    let shift = 0;
    let pos = offset;
    for (;;) {
        if (pos >= bytes.length) throw new Error('truncated LEB128 value');
        if (shift > 28) throw new Error('LEB128 value is too large');
        const byte = bytes[pos++];
        value += (byte & 0x7f) * 2 ** shift;
        if ((byte & 0x80) === 0) return { value, next: pos };
        shift += 7;
    }
}

function encodeLeb128(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
        throw new Error(`cannot encode ${value} as LEB128`);
    }
    const out = [];
    let rest = value;
    do {
        const byte = rest % 128;
        rest = Math.floor(rest / 128);
        out.push(rest > 0 ? byte | 0x80 : byte);
    } while (rest > 0);
    return Buffer.from(out);
}

export function parseSections(wasm) {
    if (wasm.length < HEADER_LENGTH || !MAGIC.equals(wasm.subarray(0, MAGIC.length))) {
        throw new Error('not a WebAssembly binary (bad magic number)');
    }
    const sections = [];
    let pos = HEADER_LENGTH;
    while (pos < wasm.length) {
        const start = pos;
        const id = wasm[pos++];
        const size = readLeb128(wasm, pos);
        const payload = size.next;
        const end = payload + size.value;
        if (end > wasm.length) throw new Error(`section at offset ${start} runs past the end of the file`);
        const section = { id, start, end };
        if (id === 0) {
            const nameLength = readLeb128(wasm, payload);
            const nameEnd = nameLength.next + nameLength.value;
            if (nameEnd > end) {
                throw new Error(`custom section at offset ${start} has a name longer than the section`);
            }
            section.name = Buffer.from(wasm.subarray(nameLength.next, nameEnd)).toString('utf8');
            section.data = wasm.subarray(nameEnd, end);
        }
        sections.push(section);
        pos = end;
    }
    return sections;
}

export function stripSignature(wasm) {
    const sections = parseSections(wasm);
    let keep = sections.length;
    while (keep > 0 && isSigningSection(sections[keep - 1])) keep--;
    const cut = keep === 0 ? HEADER_LENGTH : sections[keep - 1].end;
    return { clean: Buffer.from(wasm.subarray(0, cut)), trailing: sections.slice(keep) };
}

export function customSection(name, data) {
    const nameBytes = Buffer.from(name, 'utf8');
    const body = Buffer.concat([encodeLeb128(nameBytes.length), nameBytes, data]);
    return Buffer.concat([Buffer.from([0x00]), encodeLeb128(body.length), body]);
}

export function appendCustomSections(wasm, sections) {
    return Buffer.concat([wasm, ...sections.map(([name, data]) => customSection(name, data))]);
}
