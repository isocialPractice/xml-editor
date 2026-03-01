/**
 * tests/tui.test.ts
 *
 * Unit and module tests for the built-in terminal text editor (src/editor/tui.ts).
 *
 * For every test that produces a text result, the expected and actual values are
 * written to temp files, compared via file read, and then deleted.  An afterEach
 * guard verifies that no temp files were accidentally left behind.
 *
 * Temp file locations:
 *   {TMPDIR}/xml-editor/built-in-editor-test/expectedOutput.txt
 *   {TMPDIR}/xml-editor/built-in-editor-test/testOutput.txt
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  openInBuiltinEditor,
  wrapLine,
  wordStartLeft,
  wordEndRight,
} from '../src/editor/tui';

// ── Constants ───────────────────────────────────────────────────────────────

const ESC = '\x1b';
const TEST_DIR = path.join(os.tmpdir(), 'xml-editor', 'built-in-editor-test');
const EXPECTED_FILE = path.join(TEST_DIR, 'expectedOutput.txt');
const TEST_OUTPUT_FILE = path.join(TEST_DIR, 'testOutput.txt');

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Write expected and actual values to their respective temp files, assert
 * equality by reading the files back, then delete both files.
 */
async function assertOutputFiles(
  expected: string,
  actual: string
): Promise<void> {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  fs.writeFileSync(EXPECTED_FILE, expected, 'utf8');
  fs.writeFileSync(TEST_OUTPUT_FILE, actual, 'utf8');

  const readExpected = fs.readFileSync(EXPECTED_FILE, 'utf8');
  const readActual = fs.readFileSync(TEST_OUTPUT_FILE, 'utf8');

  // Delete before asserting so afterEach can verify they are gone
  fs.unlinkSync(EXPECTED_FILE);
  fs.unlinkSync(TEST_OUTPUT_FILE);

  expect(readActual).toBe(readExpected);
}

/**
 * Drive the built-in TUI with a sequence of raw key strings.
 *
 * Mocks:
 *  - process.stdin.setRawMode → no-op (not available in test environment)
 *  - process.stdout.write → suppressed (prevents ANSI noise in test output)
 *
 * After calling openInBuiltinEditor (which registers the data listener) each
 * key is emitted on process.stdin so the TUI handler receives it.
 *
 * Returns the TuiResult.text that the editor resolved with.
 */
async function simulateEditor(
  tagName: string,
  initialText: string,
  keySequence: string[]
): Promise<string> {
  // Suppress raw-mode call
  const origSetRawMode = (process.stdin as NodeJS.ReadStream).setRawMode as
    | ((mode: boolean) => NodeJS.ReadStream)
    | undefined;
  if ((process.stdin as NodeJS.ReadStream).setRawMode) {
    (process.stdin as any).setRawMode = () => process.stdin;
  }

  // Suppress stdout writes (ANSI rendering noise)
  const origWrite = process.stdout.write.bind(process.stdout);
  (process.stdout as any).write = () => true;

  try {
    const promise = openInBuiltinEditor(tagName, initialText);

    // Feed each keystroke; setImmediate lets the promise handler tick first
    for (const key of keySequence) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      process.stdin.emit('data', key);
    }

    return (await promise).text;
  } finally {
    if (origSetRawMode !== undefined) {
      (process.stdin as any).setRawMode = origSetRawMode;
    }
    (process.stdout as any).write = origWrite;
  }
}

// ── afterEach: verify temp files were cleaned up ────────────────────────────

afterEach(() => {
  const leftoverExpected = fs.existsSync(EXPECTED_FILE);
  const leftoverActual = fs.existsSync(TEST_OUTPUT_FILE);

  if (leftoverExpected) {
    fs.unlinkSync(EXPECTED_FILE);
  }
  if (leftoverActual) {
    fs.unlinkSync(TEST_OUTPUT_FILE);
  }

  expect(leftoverExpected).toBe(false);
  expect(leftoverActual).toBe(false);
});

// ── Unit tests: wrapLine ─────────────────────────────────────────────────────

describe('wrapLine (unit)', () => {
  test('empty line returns one empty segment', () => {
    expect(wrapLine('', 80)).toEqual(['']);
  });

  test('line shorter than cols returns one segment', () => {
    expect(wrapLine('hello', 80)).toEqual(['hello']);
  });

  test('line exactly cols wide returns one segment', () => {
    const s = 'a'.repeat(80);
    expect(wrapLine(s, 80)).toEqual([s]);
  });

  test('line one char over cols wraps into two segments', () => {
    const s = 'a'.repeat(81);
    expect(wrapLine(s, 80)).toEqual(['a'.repeat(80), 'a']);
  });

  test('line 160 chars wraps into exactly two segments', () => {
    const s = 'a'.repeat(160);
    const segs = wrapLine(s, 80);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toHaveLength(80);
    expect(segs[1]).toHaveLength(80);
  });

  test('cols <= 0 returns single empty segment', () => {
    expect(wrapLine('hello', 0)).toEqual(['']);
    expect(wrapLine('hello', -1)).toEqual(['']);
  });
});

// ── Unit tests: wordStartLeft ────────────────────────────────────────────────

describe('wordStartLeft (unit)', () => {
  test('from start of line returns 0', () => {
    expect(wordStartLeft('hello world', 0)).toBe(0);
  });

  test('from end of single word returns 0', () => {
    expect(wordStartLeft('hello', 5)).toBe(0);
  });

  test('from end of second word jumps to start of second word', () => {
    // "hello world" → positions: h=0 e=1 l=2 l=3 o=4 ' '=5 w=6 o=7 r=8 l=9 d=10
    expect(wordStartLeft('hello world', 11)).toBe(6);
  });

  test('from middle of word jumps to start of that word', () => {
    expect(wordStartLeft('hello world', 9)).toBe(6);
  });

  test('from space between words jumps over space to previous word start', () => {
    expect(wordStartLeft('hello world', 6)).toBe(0);
  });
});

// ── Unit tests: wordEndRight ─────────────────────────────────────────────────

describe('wordEndRight (unit)', () => {
  test('from end of line returns line length', () => {
    expect(wordEndRight('hello world', 11)).toBe(11);
  });

  test('from start of single word returns word length', () => {
    expect(wordEndRight('hello', 0)).toBe(5);
  });

  test('from start of first word jumps to end of first word', () => {
    expect(wordEndRight('hello world', 0)).toBe(5);
  });

  test('from space between words jumps to end of next word', () => {
    expect(wordEndRight('hello world', 5)).toBe(11);
  });

  test('from middle of word jumps to end of that word', () => {
    expect(wordEndRight('hello world', 7)).toBe(11);
  });
});

// ── TUI: save ────────────────────────────────────────────────────────────────

describe('TUI save', () => {
  test('save with no edits returns original text', async () => {
    // Normal mode immediately: q + Enter saves
    const result = await simulateEditor('tag', 'original text', ['q', '\r']);
    await assertOutputFiles('original text', result);
  });

  test('type text in insert mode then save', async () => {
    // Start with empty content; enter insert mode, type "hello", return to
    // normal, then q+Enter to save
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o',
      '\x03',   // Ctrl+C → normal mode
      'q', '\r', // save+quit
    ]);
    await assertOutputFiles('hello', result);
  });

  test('save preserves multi-line content', async () => {
    // Use Enter in insert mode to create two lines
    const result = await simulateEditor('tag', '', [
      'i',
      'l', 'i', 'n', 'e', '1',
      '\r',                  // Enter → split line
      'l', 'i', 'n', 'e', '2',
      '\x03',                // back to normal
      'q', '\r',             // save
    ]);
    await assertOutputFiles('line1\nline2', result);
  });
});

// ── TUI: cancel ─────────────────────────────────────────────────────────────

describe('TUI cancel', () => {
  test('C+Enter in normal mode returns original text unchanged', async () => {
    // Type something in insert mode, then cancel — original must be returned
    const result = await simulateEditor('tag', 'original', [
      'i',
      'x', 'y', 'z',  // would produce "xyzoriginal" if saved
      '\x03',         // back to normal
      'C', '\r',      // cancel
    ]);
    await assertOutputFiles('original', result);
  });

  test('Ctrl+C in normal mode returns original text', async () => {
    const result = await simulateEditor('tag', 'keep me', [
      'i',
      'd', 'e', 'l', 'e', 't', 'e',
      '\x03',  // back to normal
      '\x03',  // Ctrl+C in normal mode = cancel
    ]);
    await assertOutputFiles('keep me', result);
  });
});

// ── TUI: normal backspace ────────────────────────────────────────────────────

describe('TUI backspace (normal, no selection)', () => {
  test('backspace deletes one character to the left', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'a', 'b',
      '\x08',   // Backspace → deletes 'b'
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('a', result);
  });

  test('backspace at start of line merges with previous line', async () => {
    const result = await simulateEditor('tag', 'line1\nline2', [
      'i',
      // cursor starts at row 0, col 0
      // move to start of row 1 using Down arrow then Home
      `${ESC}[B`,    // Down
      `${ESC}[H`,    // Home → col 0 on line2
      '\x08',        // Backspace at col 0 → merge line2 into line1
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('line1line2', result);
  });

  test('backspace at absolute start (row 0, col 0) is no-op', async () => {
    const result = await simulateEditor('tag', 'abc', [
      'i',
      `${ESC}[H`,   // Home → col 0
      '\x08',       // no-op
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('abc', result);
  });
});

// ── TUI: normal delete key ───────────────────────────────────────────────────

describe('TUI delete key (no selection)', () => {
  test('delete key removes character to the right of cursor', async () => {
    const result = await simulateEditor('tag', 'abc', [
      'i',
      `${ESC}[H`,      // Home → col 0
      `${ESC}[3~`,     // Delete → removes 'a'
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('bc', result);
  });

  test('delete key at EOL merges the next line', async () => {
    const result = await simulateEditor('tag', 'line1\nline2', [
      'i',
      `${ESC}[F`,      // End → col 5 (after 'line1')
      `${ESC}[3~`,     // Delete at EOL → merges line2
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('line1line2', result);
  });

  test('delete key at very end (last line, last col) is no-op', async () => {
    const result = await simulateEditor('tag', 'abc', [
      'i',
      `${ESC}[F`,      // End → col 3 on last (only) line
      `${ESC}[3~`,     // Delete at very end → no-op
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('abc', result);
  });
});

// ── TUI: word wrapping preservation ─────────────────────────────────────────

describe('TUI word wrap', () => {
  test('long line is preserved exactly when saved without edits', async () => {
    const longLine = 'word '.repeat(30).trimEnd(); // 149 chars > 80 cols
    const result = await simulateEditor('tag', longLine, ['q', '\r']);
    await assertOutputFiles(longLine, result);
  });

  test('typing after wrapped line appends at end', async () => {
    const longLine = 'a'.repeat(80); // exactly one wrap to second visual row
    const result = await simulateEditor('tag', longLine, [
      'i',
      `${ESC}[F`,  // End of line (visual or logical)
      '!',         // append one char
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('a'.repeat(80) + '!', result);
  });

  test('backspace on second visual row removes correct character', async () => {
    // Line is 81 chars (spans 2 visual rows at 80 cols terminal width).
    // Use End to land past the last char on the second visual row, then
    // Backspace to delete the last char.
    const line = 'a'.repeat(81);
    const result = await simulateEditor('tag', line, [
      'i',
      `${ESC}[F`,  // End → col 81 (on second visual row)
      '\x08',      // Backspace → removes last 'a' (col 80)
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('a'.repeat(80), result);
  });

  test('delete on second visual row removes correct character', async () => {
    // Same setup: 81-char line, navigate to col 80 (first char of 2nd visual
    // row) via End then one Left, and delete that character.
    const line = 'a'.repeat(80) + 'b';
    const result = await simulateEditor('tag', line, [
      'i',
      `${ESC}[F`,   // End → col 81
      `${ESC}[D`,   // Left → col 80 (the 'b', first char of 2nd visual row)
      `${ESC}[3~`,  // Delete → removes 'b' at col 80
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('a'.repeat(80), result);
  });
});

// ── TUI: backspace with word selection ───────────────────────────────────────

describe('TUI backspace with word selection', () => {
  test('Ctrl+Shift+Left selects word, Backspace deletes selection', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd',
      // cursor at col 11; Ctrl+Shift+Left selects "world" (cols 6–11)
      `${ESC}[1;6D`,
      '\x08',        // Backspace on selection → deletes "world"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello ', result);
  });

  test('Ctrl+Shift+Right selects word, Backspace deletes selection', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd',
      // Move to start, then Ctrl+Shift+Right to select "hello"
      `${ESC}[H`,      // Home → col 0
      `${ESC}[1;6C`,   // Ctrl+Shift+Right: anchor=0, curCol→5
      '\x08',          // Backspace on "hello" selection
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles(' world', result);
  });
});

// ── TUI: delete key with word selection ──────────────────────────────────────

describe('TUI delete key with word selection', () => {
  test('Ctrl+Shift+Left selects word, Delete key deletes selection', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd',
      `${ESC}[1;6D`,   // Ctrl+Shift+Left: selects "world"
      `${ESC}[3~`,     // Delete key on selection
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello ', result);
  });

  test('Ctrl+Shift+Right selects word, Delete key deletes selection', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd',
      `${ESC}[H`,      // Home
      `${ESC}[1;6C`,   // Ctrl+Shift+Right: selects "hello"
      `${ESC}[3~`,     // Delete on selection
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles(' world', result);
  });
});

// ── TUI: key combos ──────────────────────────────────────────────────────────

describe('TUI key combos', () => {
  test('Home moves cursor to col 0 (insert mode)', async () => {
    // Start at end of "abc", press Home, then Delete → removes 'a'
    const result = await simulateEditor('tag', 'abc', [
      'i',
      `${ESC}[F`,   // End → col 3
      `${ESC}[H`,   // Home → col 0
      `${ESC}[3~`,  // Delete 'a'
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('bc', result);
  });

  test('End moves cursor to end of line (insert mode)', async () => {
    const result = await simulateEditor('tag', 'hello', [
      'i',
      `${ESC}[F`,  // End → col 5
      '!',         // append
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello!', result);
  });

  test('Home / End work in normal mode', async () => {
    // In normal mode, End → col 5 for "hello", then i + '!' appends
    const result = await simulateEditor('tag', 'hello', [
      `${ESC}[F`,  // End in normal mode
      'i',
      '!',
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello!', result);
  });

  test('Ctrl+Right jumps to end of next word (insert mode)', async () => {
    // "hello world": start at col 0, Ctrl+Right → col 5 (end of "hello"),
    // press Delete → removes the space at col 5
    const result = await simulateEditor('tag', 'hello world', [
      'i',
      `${ESC}[H`,      // Home → col 0
      `${ESC}[1;5C`,   // Ctrl+Right → col 5
      `${ESC}[3~`,     // Delete space
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('helloworld', result);
  });

  test('Ctrl+Left jumps to start of previous word (insert mode)', async () => {
    // "hello world" cursor starts at col 0; use End to reach col 11, then
    // Ctrl+Left jumps to col 6 (start of "world"), then Delete removes 'w'.
    const result = await simulateEditor('tag', 'hello world', [
      'i',
      `${ESC}[F`,      // End → col 11
      `${ESC}[1;5D`,   // Ctrl+Left → col 6 (start of "world")
      `${ESC}[3~`,     // Delete 'w'
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello orld', result);
  });

  test('Ctrl+Right jumps word in normal mode', async () => {
    // In normal mode: "hello world", Ctrl+Right → col 5, then i + '!' inserts
    const result = await simulateEditor('tag', 'hello world', [
      `${ESC}[H`,      // Home in normal mode
      `${ESC}[1;5C`,   // Ctrl+Right → col 5
      'i', '!',
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello! world', result);
  });

  test('Ctrl+Left jumps word in normal mode', async () => {
    // In normal mode: "hello world" at col 11 (End), Ctrl+Left → col 6,
    // then i + '!' inserts before 'w'
    const result = await simulateEditor('tag', 'hello world', [
      `${ESC}[F`,      // End in normal mode → col 11
      `${ESC}[1;5D`,   // Ctrl+Left → col 6
      'i', '!',
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello !world', result);
  });
});

// ── TUI: undo / redo ─────────────────────────────────────────────────────────

describe('TUI undo / redo', () => {
  test('Ctrl+Z undoes last typed character', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o',
      '\x1a',          // Ctrl+Z → undoes 'o' → "hell"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hell', result);
  });

  test('multiple Ctrl+Z undoes multiple characters', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'a', 'b', 'c',
      '\x1a', '\x1a', // undo twice → "a"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('a', result);
  });

  test('Ctrl+Z then Ctrl+Y redoes the undone change', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o',
      '\x1a',   // undo 'o' → "hell"
      '\x19',   // redo 'o' → "hello"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello', result);
  });

  test('Ctrl+Z works in normal mode', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'x', 'y',
      '\x03',   // back to normal
      '\x1a',   // Ctrl+Z in normal mode → undoes 'y'
      'q', '\r',
    ]);
    await assertOutputFiles('x', result);
  });

  test('Ctrl+Y works in normal mode', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'x', 'y',
      '\x03',  // normal
      '\x1a',  // undo 'y' → "x"
      '\x19',  // redo → "xy"
      'q', '\r',
    ]);
    await assertOutputFiles('xy', result);
  });

  test('undo after Enter (line split) restores single line', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'a', 'b',
      '\r',    // split: line0="ab", line1=""  (cursor at row 1, col 0)
      '\x1a',  // undo: back to "ab" on one line
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('ab', result);
  });

  test('undo after Ctrl+Backspace word delete restores word', async () => {
    const result = await simulateEditor('tag', '', [
      'i',
      'h', 'e', 'l', 'l', 'o',
      '\x7f',   // Ctrl+Backspace (mintty) → deletes "hello"
      '\x1a',   // undo → restores "hello"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello', result);
  });
});

// ── Full module test ─────────────────────────────────────────────────────────

describe('TUI full module test', () => {
  test('complete editing session: type, word-select, delete, undo, save', async () => {
    // 1. Start empty
    // 2. Type "hello world"
    // 3. Ctrl+Shift+Left selects "world" (cols 6–11)
    // 4. Delete on selection → "hello "
    // 5. Undo → "hello world"
    // 6. Type "!" at end → "hello world!"
    // 7. Save
    const result = await simulateEditor('tagName', '', [
      'i',
      'h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd',
      `${ESC}[1;6D`,   // Ctrl+Shift+Left: select "world"
      `${ESC}[3~`,     // Delete selection → "hello "
      '\x1a',          // Undo → "hello world"
      `${ESC}[F`,      // End → col 11
      '!',             // Append '!'
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('hello world!', result);
  });

  test('cancel ignores all edits regardless of complexity', async () => {
    const result = await simulateEditor('tagName', 'keep this', [
      'i',
      'd', 'e', 'l', 'e', 't', 'e', ' ', 'm', 'e',
      '\r',            // add a new line
      'm', 'o', 'r', 'e', ' ', 't', 'e', 'x', 't',
      '\x03',          // back to normal
      'C', '\r',       // cancel — must return "keep this"
    ]);
    await assertOutputFiles('keep this', result);
  });

  test('multi-line editing with undo/redo round-trip', async () => {
    const result = await simulateEditor('tagName', '', [
      'i',
      'f', 'i', 'r', 's', 't',
      '\r',            // line split
      's', 'e', 'c', 'o', 'n', 'd',
      '\x1a',          // undo 'd' → "secon"
      '\x1a',          // undo 'n' → "seco"
      '\x19',          // redo 'n' → "secon"
      '\x19',          // redo 'd' → "second"
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('first\nsecond', result);
  });

  test('word-jump navigation round-trip stays on correct content', async () => {
    // "one two three": jump to start of "two" (Ctrl+Right from 0 → 3, nope)
    // Actually: "one two three"
    //   Ctrl+Right from col 0 → col 3 (end of "one")
    //   Ctrl+Right from col 3 → col 7 (end of " two" = after 'o')
    //   Actually wordEndRight skips whitespace then word chars:
    //     from col 0: skip no whitespace (o), skip word 'o','n','e' → col 3
    //     from col 3: skip ' ' → col 4, skip 't','w','o' → col 7
    //     from col 7: skip ' ' → col 8, skip 't','h','r','e','e' → col 13
    // Insert '!' at col 7 (after "two") → "one two!three" ? No, wait:
    //   Actually col 7 = after 'o' in "two", still before the space.
    //   Wait: "one two three"
    //          0123456789012  → "one"=0-2, ' '=3, "two"=4-6, ' '=7, "three"=8-12
    //   wordEndRight from 0: skip no ws at 'o', skip 'o','n','e' → col 3
    //   wordEndRight from 3: skip ' ' → col 4, skip 't','w','o' → col 7
    // So at col 7 we are just after 'two' (before the second space).
    // Inserting '!' there gives "one two! three" (wait, col 7 is the space).
    // Let me recount: "one two three"
    //  0='o' 1='n' 2='e' 3=' ' 4='t' 5='w' 6='o' 7=' ' 8='t' 9='h' 10='r' 11='e' 12='e'
    // wordEndRight from 0: skip no ws ('o'), skip 'o','n','e' → col 3
    // wordEndRight from 3: skip ' ' → col 4, skip 't','w','o' → col 7
    // Insert at col 7: slice(0,7)="one two" + '!' + slice(7)=" three" = "one two! three"
    const result = await simulateEditor('tagName', 'one two three', [
      'i',
      `${ESC}[H`,      // Home → col 0
      `${ESC}[1;5C`,   // Ctrl+Right → col 3
      `${ESC}[1;5C`,   // Ctrl+Right → col 7
      '!',             // insert at col 7
      '\x03', 'q', '\r',
    ]);
    await assertOutputFiles('one two! three', result);
  });
});
