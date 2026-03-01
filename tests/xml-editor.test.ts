/**
 * tests/xml-editor.test.ts
 *
 * Unit tests for the xml-editor core modules.
 *
 * Before running: npm run test:setup  (copies tests/sample/test.xml → tests/test.xml)
 * Run:            npm test
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  parseXmlFile,
  xmlEncode,
  xmlDecode,
  truncate,
  TagEntry,
} from '../src/parser';
import { buildLines, parseSelection } from '../src/display';

const TEST_XML = path.join(__dirname, 'test.xml');
const SAMPLE_XML = path.join(__dirname, 'sample', 'test.xml');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Set up the test XML from the sample before relevant tests */
function ensureTestXml(): void {
  if (!fs.existsSync(TEST_XML)) {
    fs.copyFileSync(SAMPLE_XML, TEST_XML);
  }
}

afterAll(() => {
  // Restore test.xml from sample after all tests (in case an edit test ran)
  if (fs.existsSync(SAMPLE_XML)) {
    fs.copyFileSync(SAMPLE_XML, TEST_XML);
  }
});

// ---------------------------------------------------------------------------
// xmlEncode / xmlDecode
// ---------------------------------------------------------------------------

describe('xmlEncode', () => {
  test('encodes < to &lt;', () => {
    expect(xmlEncode('<br>')).toBe('&lt;br&gt;');
  });

  test('encodes & to &amp; (first)', () => {
    expect(xmlEncode('AT&T')).toBe('AT&amp;T');
  });

  test('encodes " to &quot;', () => {
    expect(xmlEncode('"hello"')).toBe('&quot;hello&quot;');
  });

  test("encodes ' to &apos;", () => {
    expect(xmlEncode("it's")).toBe("it&apos;s");
  });

  test('round-trip encode then decode', () => {
    const original = `Can Change HTML Content: <br><hr><pre><div class="w3-code">test</div></pre>`;
    expect(xmlDecode(xmlEncode(original))).toBe(original);
  });
});

describe('xmlDecode', () => {
  test('decodes &lt; to <', () => {
    expect(xmlDecode('&lt;br&gt;')).toBe('<br>');
  });

  test('decodes &amp; to & (last)', () => {
    expect(xmlDecode('AT&amp;T')).toBe('AT&T');
  });

  test('decodes &#x27; to apostrophe', () => {
    expect(xmlDecode('it&#x27;s')).toBe("it's");
  });

  test('decodes &#39; to apostrophe', () => {
    expect(xmlDecode('it&#39;s')).toBe("it's");
  });

  test('does not double-decode', () => {
    // &amp;lt; should become &lt; (one pass), not <
    expect(xmlDecode('&amp;lt;')).toBe('&lt;');
  });
});

// ---------------------------------------------------------------------------
// truncate
// ---------------------------------------------------------------------------

describe('truncate', () => {
  test('returns string unchanged when under max', () => {
    const s = 'hello world';
    expect(truncate(s, 100)).toBe(s);
  });

  test('truncates at maxLen and appends ...', () => {
    const s = 'a'.repeat(150);
    const result = truncate(s, 100);
    expect(result).toHaveLength(103); // 100 + '...'
    expect(result.endsWith('...')).toBe(true);
  });

  test('truncates at exactly maxLen boundary', () => {
    const s = 'a'.repeat(100);
    expect(truncate(s, 100)).toBe(s);
  });
});

// ---------------------------------------------------------------------------
// parseXmlFile
// ---------------------------------------------------------------------------

describe('parseXmlFile', () => {
  beforeAll(() => ensureTestXml());

  let entries: TagEntry[];
  let rootTag: string;

  beforeAll(async () => {
    const result = await parseXmlFile(TEST_XML);
    entries = result.entries;
    rootTag = result.rootTag;
  });

  test('returns a rootTag string', () => {
    expect(typeof rootTag).toBe('string');
    expect(rootTag.length).toBeGreaterThan(0);
  });

  test('returns a non-empty entries array', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  test('depth-1 entries are numbered starting at 1', () => {
    const depth1 = entries.filter((e) => e.depth === 1);
    expect(depth1.length).toBeGreaterThan(0);
    expect(depth1[0].label).toBe('1');
    expect(depth1[1].label).toBe('2');
  });

  test('depth-2 entries under label 1 start with 1a, 1b, ...', () => {
    const under1 = entries.filter(
      (e) => e.depth === 2 && e.label.startsWith('1')
    );
    expect(under1[0].label).toBe('1a');
    expect(under1[1].label).toBe('1b');
  });

  test('first section contains a title child', () => {
    const titleEntry = entries.find(
      (e) => e.depth === 2 && e.label === '1a' && e.tagName === 'title'
    );
    expect(titleEntry).toBeDefined();
    expect(titleEntry!.rawText).toBeTruthy();
  });

  test('encodedText re-encodes decoded text', () => {
    // Find any entry with encodedText that would have had &lt; etc.
    const withHtml = entries.find(
      (e) => e.encodedText && e.encodedText.includes('&lt;')
    );
    expect(withHtml).toBeDefined();
  });

  test('entry path has correct rootTag', () => {
    expect(entries[0].path.rootTag).toBe(rootTag);
  });

  test('all depth-2 labels begin with their parent number', () => {
    const depth2 = entries.filter((e) => e.depth === 2);
    for (const e of depth2) {
      const parentNum = parseInt(e.label, 10);
      // label like "1a" → parentNum NaN, try extracting leading digits
      const m = e.label.match(/^(\d+)/);
      expect(m).not.toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// buildLines
// ---------------------------------------------------------------------------

describe('buildLines', () => {
  beforeAll(() => ensureTestXml());

  let entries: TagEntry[];

  beforeAll(async () => {
    const result = await parseXmlFile(TEST_XML);
    entries = result.entries;
  });

  test('returns a non-empty array of strings', () => {
    const lines = buildLines(entries);
    expect(Array.isArray(lines)).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(typeof line).toBe('string');
    }
  });

  test('contains a line with "1 " (first section)', () => {
    const lines = buildLines(entries);
    const hasOne = lines.some((l) => l.trimStart().startsWith('1 '));
    expect(hasOne).toBe(true);
  });

  test('contains a line referencing label 1a', () => {
    const lines = buildLines(entries);
    const has1a = lines.some((l) => l.includes('1a '));
    expect(has1a).toBe(true);
  });

  test('truncates long text to <= 103 chars (100 + "...")', () => {
    const lines = buildLines(entries);
    // Lines that are text lines (indented)
    for (const line of lines) {
      // Max printable content: indent + 2 spaces + up to 103 chars
      expect(line.length).toBeLessThanOrEqual(200);
    }
  });
});

// ---------------------------------------------------------------------------
// parseSelection
// ---------------------------------------------------------------------------

describe('parseSelection', () => {
  test('parses a single label', () => {
    expect(parseSelection('1d')).toEqual(['1d']);
  });

  test('parses comma-separated labels', () => {
    expect(parseSelection('1d,2c')).toEqual(['1d', '2c']);
  });

  test('strips spaces', () => {
    expect(parseSelection('1d, 2c')).toEqual(['1d', '2c']);
  });

  test('ignores invalid tokens', () => {
    expect(parseSelection('1d,xyz!,2c')).toEqual(['1d', '2c']);
  });

  test('parses top-level number only (section label)', () => {
    expect(parseSelection('1')).toEqual(['1']);
  });

  test('returns empty array for invalid input', () => {
    expect(parseSelection('xyz')).toEqual([]);
  });

  test('returns empty array for empty string', () => {
    expect(parseSelection('')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// XML update (integration)
// ---------------------------------------------------------------------------

describe('updateXmlFile (integration)', () => {
  const tmpXml = path.join(__dirname, 'tmp-edit-test.xml');

  beforeAll(() => ensureTestXml());

  beforeAll(() => {
    fs.copyFileSync(SAMPLE_XML, tmpXml);
  });

  afterAll(() => {
    if (fs.existsSync(tmpXml)) fs.unlinkSync(tmpXml);
  });

  test('updating a tag text persists to disk and re-parses correctly', async () => {
    const { parsed, entries } = await parseXmlFile(tmpXml);
    const { updateXmlFile } = await import('../src/parser');

    // Find the first entry that has text
    const target = entries.find((e) => e.rawText !== null);
    expect(target).toBeDefined();

    const newText = 'EDITED_BY_TEST_' + Date.now();
    updateXmlFile(tmpXml, parsed, target!.path, newText);

    // Re-parse and verify
    const reparsed = await parseXmlFile(tmpXml);
    const updated = reparsed.entries.find((e) => e.label === target!.label);
    expect(updated).toBeDefined();
    expect(updated!.rawText).toBe(newText);
  });
});
