import { MAX_OUTPUT_CHARS, MAX_SNAPSHOT_CHARS } from '../shared/protocol.js';

export function boundedSnapshot(
  serialize: (scrollback: number) => string,
  scrollback: number,
  maxChars = MAX_SNAPSHOT_CHARS,
): string | null {
  for (let rows = scrollback; ; rows = Math.floor(rows / 2)) {
    const data = serialize(rows);
    if (data.length <= maxChars) {
      return data;
    }
    if (rows === 0) {
      return null;
    }
  }
}

export function* outputChunks(data: string, maxChars = MAX_OUTPUT_CHARS): Generator<string> {
  for (let start = 0; start < data.length;) {
    let end = Math.min(start + maxChars, data.length);
    const last = data.charCodeAt(end - 1);
    const next = data.charCodeAt(end);
    if (end > start + 1 && last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      end -= 1;
    }
    yield data.slice(start, end);
    start = end;
  }
}
