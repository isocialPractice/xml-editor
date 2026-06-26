/**
 * src/display.ts
 * Less-like pager for the xml-editor tag list.
 *
 * Layout (terminal rows):
 *   [0 .. viewportRows-1]  — scrollable tag list
 *   [viewportRows]         — top divider line (full-width)
 *   [viewportRows+1]       — "*** INSTRUCTIONS ***"
 *   [viewportRows+2..+4]   — instruction text (3 lines)
 *   [viewportRows+5]       — bottom divider line (full-width)
 *   [viewportRows+6]       — "> " input prompt
 *
 * Total footer lines = 7. viewportRows = terminalRows - 7.
 */

import * as readline from 'readline';
import { TagEntry, truncate } from './parser';

const FOOTER_LINES = 7;
const MAX_TEXT_LEN = 100;

// ANSI helpers
const ESC = '\x1b';
const CLEAR_SCREEN = `${ESC}[2J${ESC}[H`;
const CLEAR_LINE = `${ESC}[2K\r`;
const MOVE = (row: number, col = 1) => `${ESC}[${row};${col}H`;
const BOLD = `${ESC}[1m`;
const RESET = `${ESC}[0m`;

export interface DisplayResult {
  /** User confirmed selection string, e.g. "1d" or "1d,2c" */
  selection: string;
}

/**
 * Build the full rendered lines for the tag list.
 * Returns an array of pre-formatted strings (no newlines).
 */
export function buildLines(entries: TagEntry[]): string[] {
  const lines: string[] = [];

  // We group lines per depth-1 entry (the "section" containers).
  // Each depth-1 entry and its descendants form a visual group.

  // Collect depth-1 entries
  const topLabels = entries
    .filter((e) => e.depth === 1)
    .map((e) => e.label);

  for (const topLabel of topLabels) {
    // Depth-1 entry itself
    const topEntry = entries.find(
      (e) => e.depth === 1 && e.label === topLabel
    )!;
    const depthIndent = indent(topEntry.depth);
    const hasSubs = entries.some(
      (e) => e.depth > 1 && e.label.startsWith(topLabel)
    );
    const suffix = hasSubs ? ' -----' : '';

    if (topEntry.encodedText) {
      lines.push(
        `${depthIndent}${topEntry.label} ${topEntry.tagName}${suffix}`
      );
      for (const tl of topEntry.encodedText.split('\n')) {
        lines.push(`${depthIndent}  ${truncate(tl, MAX_TEXT_LEN)}`);
      }
      lines.push('');
    } else {
      lines.push(
        `${depthIndent}${topEntry.label} ${topEntry.tagName}${suffix}`
      );
    }

    // Children grouped under this top entry.
    // Require that the character immediately after topLabel is a letter so
    // that e.g. "10a" is not matched when topLabel === "1" (natural sort).
    const children = entries.filter(
      (e) =>
        e.depth > 1 &&
        e.label.startsWith(topLabel) &&
        /^[a-z]/i.test(e.label.slice(topLabel.length)) &&
        !e.label
          .slice(topLabel.length)
          .match(/^[a-z]+[0-9]/) // not a grandchild of a numbered sibling
    );

    for (const child of children) {
      const childIndent = indent(child.depth);
      const labelAndTag = `${child.label} ${child.tagName}:`;

      if (child.encodedText) {
        lines.push(`${childIndent}${labelAndTag}`);
        for (const tl of child.encodedText.split('\n')) {
          lines.push(`${childIndent}  ${truncate(tl, MAX_TEXT_LEN)}`);
        }
        lines.push('');
      } else {
        // Container child
        lines.push(`${childIndent}${labelAndTag}`);
      }

      // Grandchildren
      const grandChildren = entries.filter(
        (e) => e.depth === child.depth + 1 && e.label.startsWith(child.label)
      );
      for (const gc of grandChildren) {
        const gcIndent = indent(gc.depth);
        const gcLabel = `${gc.label} ${gc.tagName}:`;
        if (gc.encodedText) {
          lines.push(`${gcIndent}${gcLabel}`);
          for (const tl of gc.encodedText.split('\n')) {
            lines.push(`${gcIndent}  ${truncate(tl, MAX_TEXT_LEN)}`);
          }
          lines.push('');
        } else {
          lines.push(`${gcIndent}${gcLabel}`);
        }
      }
    }

    // Blank line separator between top-level groups
    lines.push('');
  }

  return lines;
}

function indent(depth: number): string {
  // depth 1 → no indent; depth 2 → 3 spaces; depth 3 → 6 spaces; …
  return ' '.repeat(Math.max(0, (depth - 1) * 3));
}

function hRule(): string {
  const cols = process.stdout.columns || 80;
  return '-'.repeat(cols);
}

function renderFooter(inputBuffer: string): void {
  const cols = process.stdout.columns || 80;
  const totalRows = process.stdout.rows || 24;
  const footerStartRow = totalRows - FOOTER_LINES + 1;

  const rule = '-'.repeat(cols);
  const instrLine1 =
    'Navigate ordered list with arrow keys, scroll wheel, or PgUp or PgDown keys.';
  const instrLine2 =
    'Input prepended digit character label to open in terminal editor.';
  const instrLine3 =
    'q = Quit; [0-9]+[a-z]+ = Open tag (e.g. 2d); ' +
    '[0-9]+[a-z]+,{1,} = Open multiple (e.g. 1d,2d); Enter = Execute';

  process.stdout.write(MOVE(footerStartRow) + CLEAR_LINE + rule);
  process.stdout.write(
    MOVE(footerStartRow + 1) + CLEAR_LINE + `${BOLD}*** INSTRUCTIONS ***${RESET}`
  );
  process.stdout.write(MOVE(footerStartRow + 2) + CLEAR_LINE + instrLine1);
  process.stdout.write(MOVE(footerStartRow + 3) + CLEAR_LINE + instrLine2);
  process.stdout.write(MOVE(footerStartRow + 4) + CLEAR_LINE + instrLine3);
  process.stdout.write(MOVE(footerStartRow + 5) + CLEAR_LINE + rule);
  process.stdout.write(
    MOVE(footerStartRow + 6) + CLEAR_LINE + `> ${inputBuffer}`
  );
}

/**
 * Main interactive pager.
 *
 * Resolves with the user's selection string when Enter is pressed,
 * or resolves with '' when 'q' is pressed.
 */
export async function runPager(entries: TagEntry[]): Promise<string> {
  const allLines = buildLines(entries);

  return new Promise<string>((resolve) => {
    const totalRows = process.stdout.rows || 24;
    const viewportRows = totalRows - FOOTER_LINES;
    let scrollOffset = 0;
    let inputBuffer = '';

    function clampScroll(): void {
      const maxOffset = Math.max(0, allLines.length - viewportRows);
      if (scrollOffset < 0) scrollOffset = 0;
      if (scrollOffset > maxOffset) scrollOffset = maxOffset;
    }

    function render(): void {
      process.stdout.write(CLEAR_SCREEN);

      const visibleLines = allLines.slice(
        scrollOffset,
        scrollOffset + viewportRows
      );
      const cols = process.stdout.columns || 80;

      visibleLines.forEach((line, i) => {
        process.stdout.write(MOVE(i + 1));
        // Truncate if wider than terminal
        process.stdout.write(CLEAR_LINE + line.substring(0, cols));
      });

      renderFooter(inputBuffer);
    }

    // Set up raw mode
    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    // Named handler so cleanup() can remove it — prevents listener accumulation
    // across pager invocations (the memory / "stale listener" leak).
    function onData(key: string): void {
      // Ctrl-C / Ctrl-D → exit
      if (key === '\x03' || key === '\x04') {
        cleanup();
        process.exit(0);
      }

      // Enter
      if (key === '\r' || key === '\n') {
        const sel = inputBuffer.trim();
        // 'q' entered then Enter → quit
        if (sel.toLowerCase() === 'q') {
          cleanup();
          resolve('');
          return;
        }
        if (sel.length > 0) {
          cleanup();
          resolve(sel);
          return;
        }
        return;
      }

      // Backspace
      if (key === '\x7f' || key === '\b') {
        inputBuffer = inputBuffer.slice(0, -1);
        renderFooter(inputBuffer);
        return;
      }

      // Escape sequences (arrows, PgUp/Dn)
      // Normal cursor key mode: ESC [ A / ESC [ B
      if (key === `${ESC}[A`) {
        scrollOffset--;
        clampScroll();
        render();
        return;
      }
      if (key === `${ESC}[B`) {
        scrollOffset++;
        clampScroll();
        render();
        return;
      }
      // Application cursor key mode: ESC O A / ESC O B
      // Emitted when the terminal is left in DECCKM state (e.g. after an
      // abnormal vim exit on Cygwin).  Handle identically to normal mode.
      if (key === `${ESC}OA`) {
        scrollOffset--;
        clampScroll();
        render();
        return;
      }
      if (key === `${ESC}OB`) {
        scrollOffset++;
        clampScroll();
        render();
        return;
      }
      if (key === `${ESC}[5~`) {
        // PgUp
        scrollOffset -= Math.max(1, viewportRows - 1);
        clampScroll();
        render();
        return;
      }
      if (key === `${ESC}[6~`) {
        // PgDn
        scrollOffset += Math.max(1, viewportRows - 1);
        clampScroll();
        render();
        return;
      }

      // Regular printable characters go to input buffer
      if (key >= ' ' && key.length === 1) {
        inputBuffer += key;
        renderFooter(inputBuffer);
        return;
      }
    }

    function cleanup(): void {
      process.stdin.removeListener('data', onData);
      if (process.stdin.setRawMode) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
      process.stdout.write(CLEAR_SCREEN + MOVE(1));
    }

    process.stdin.on('data', onData);

    render();
  });
}

/**
 * Parse a selection string like "1d", "1d,2c", "1d, 2c" into an array
 * of label strings: ["1d"], ["1d","2c"].
 */
export function parseSelection(sel: string): string[] {
  return sel
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[0-9]+[a-z]*$/i.test(s));
}

/** hRule for use outside pager (non-interactive display) */
export { hRule };
