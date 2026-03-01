/**
 * src/editor/tui.ts
 * Built-in minimal terminal text editor for xml-editor.
 *
 * Modes
 * -----
 *   Normal  — arrow keys move cursor, i=insert, q+Enter=save+quit
 *   Insert  — type to edit, arrow keys move cursor, Ctrl+C=back to normal
 *
 * Features
 * --------
 *   • Long lines wrap visually (like `cat`) — never scroll horizontally
 *   • Home / End   — jump to start / end of logical line
 *   • Ctrl+Left / Ctrl+Right  — jump one word at a time
 *   • Ctrl+Backspace           — delete one word to the left
 *   • Ctrl+Shift+Left / Ctrl+Shift+Right — extend word selection
 */

const ESC = '\x1b';
const CLEAR_SCREEN = `${ESC}[2J${ESC}[H`;
const CLEAR_LINE = `${ESC}[2K\r`;
const MOVE = (row: number, col = 1): string => `${ESC}[${row};${col}H`;
const BOLD = `${ESC}[1m`;
const BOLD_OFF = `${ESC}[22m`;
const INVERT = `${ESC}[7m`;   // cursor highlight
const SEL_BG = `${ESC}[44m`;  // blue background for selection
const RESET = `${ESC}[0m`;
const GREEN = `${ESC}[32m`;

type Mode = 'normal' | 'insert';

interface Pos { row: number; col: number }

export interface TuiResult {
  /** The final text content after editing */
  text: string;
}

// ── Line-wrap helpers ────────────────────────────────────────────────────────

/**
 * Split a logical line into visual segments, each at most `cols` chars wide.
 * An empty line always returns one empty segment so it occupies a visual row.
 */
export function wrapLine(line: string, cols: number): string[] {
  if (cols <= 0 || line.length === 0) return [''];
  const segs: string[] = [];
  for (let i = 0; i < line.length; i += cols) {
    segs.push(line.slice(i, i + cols));
  }
  return segs;
}

/** Number of visual rows consumed by a single logical line. */
function visualRowCount(line: string, cols: number): number {
  return wrapLine(line, cols).length;
}

// ── Word-boundary helpers ────────────────────────────────────────────────────

/** Return the column to jump to for a Ctrl+Left (word-start-left) move. */
export function wordStartLeft(line: string, col: number): number {
  let c = col;
  // skip whitespace to the left
  while (c > 0 && /\s/.test(line[c - 1])) c--;
  // skip word chars to the left
  while (c > 0 && /\S/.test(line[c - 1])) c--;
  return c;
}

/** Return the column to jump to for a Ctrl+Right (word-end-right) move. */
export function wordEndRight(line: string, col: number): number {
  let c = col;
  const len = line.length;
  // skip whitespace to the right
  while (c < len && /\s/.test(line[c])) c++;
  // skip word chars to the right
  while (c < len && /\S/.test(line[c])) c++;
  return c;
}

// ── Main editor ──────────────────────────────────────────────────────────────

/**
 * Open the built-in TUI editor for a single tag's text content.
 *
 * @param tagName     Used purely for display in the header
 * @param originalText  The current decoded text of the tag
 * @returns  TuiResult.text — the text as it stood when the user quit
 */
export async function openInBuiltinEditor(
  tagName: string,
  originalText: string
): Promise<TuiResult> {
  // Split into lines; always have at least one
  const lines: string[] = originalText.length > 0 ? originalText.split('\n') : [''];

  let curRow = 0;
  let curCol = 0;
  let scrollTop = 0;
  let mode: Mode = 'normal';
  // Pending normal-mode command (user typed 'q', waiting for Enter to confirm)
  let cmdBuffer = '';
  // Selection: null when no active selection; set to anchor when selecting.
  // The live end of the selection is always (curRow, curCol).
  let selAnchor: Pos | null = null;

  // Undo / redo history (max 100 entries each direction)
  const MAX_UNDO = 100;
  interface Snapshot { lines: string[]; curRow: number; curCol: number }
  const undoStack: Snapshot[] = [];
  const redoStack: Snapshot[] = [];

  const HEADER_ROWS = 2; // header line + separator rule
  const FOOTER_ROWS = 2; // separator rule + instruction line

  return new Promise<TuiResult>((resolve) => {
    function termCols(): number { return process.stdout.columns || 80; }
    function termRows(): number { return process.stdout.rows || 24; }
    function contentRows(): number {
      return Math.max(1, termRows() - HEADER_ROWS - FOOTER_ROWS);
    }

    function clampCursor(): void {
      curRow = Math.max(0, Math.min(curRow, lines.length - 1));
      curCol = Math.max(0, Math.min(curCol, lines[curRow].length));
    }

    // ── Scroll adjustment (visual-row aware) ────────────────────────────────

    function adjustScroll(): void {
      const cr = contentRows();
      const cols = termCols();

      // Scroll up: cursor row is above viewport
      if (curRow < scrollTop) {
        scrollTop = curRow;
        return;
      }

      // Scroll down: keep bumping scrollTop until the cursor's visual row fits
      // within [0, contentRows-1] relative to scrollTop.
      while (true) {
        let visual = 0;
        for (let i = scrollTop; i < curRow; i++) {
          visual += visualRowCount(lines[i], cols);
        }
        visual += Math.floor(curCol / cols); // wrapped segment within curRow
        if (visual < cr) break;
        scrollTop++;
      }
    }

    function hRule(): string { return '-'.repeat(termCols()); }

    // ── Undo / redo ─────────────────────────────────────────────────────────

    /** Snapshot current state onto undoStack and clear redoStack. */
    function pushUndo(): void {
      undoStack.push({ lines: lines.slice(), curRow, curCol });
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      redoStack.length = 0;
    }

    function doUndo(): void {
      if (undoStack.length === 0) return;
      redoStack.push({ lines: lines.slice(), curRow, curCol });
      const snap = undoStack.pop()!;
      lines.splice(0, lines.length, ...snap.lines);
      curRow = snap.curRow;
      curCol = snap.curCol;
      clearSelection();
      clampCursor();
      adjustScroll();
      render();
    }

    function doRedo(): void {
      if (redoStack.length === 0) return;
      undoStack.push({ lines: lines.slice(), curRow, curCol });
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      const snap = redoStack.pop()!;
      lines.splice(0, lines.length, ...snap.lines);
      curRow = snap.curRow;
      curCol = snap.curCol;
      clearSelection();
      clampCursor();
      adjustScroll();
      render();
    }

    // ── Selection helpers ───────────────────────────────────────────────────

    function clearSelection(): void { selAnchor = null; }

    /** Is logical position (logRow, logCol) within the current selection? */
    function isSelected(logRow: number, logCol: number): boolean {
      if (!selAnchor) return false;
      const a = selAnchor;
      const b: Pos = { row: curRow, col: curCol };

      let start: Pos, end: Pos;
      if (a.row < b.row || (a.row === b.row && a.col <= b.col)) {
        start = a; end = b;
      } else {
        start = b; end = a;
      }

      if (logRow < start.row || logRow > end.row) return false;
      if (logRow === start.row && logCol < start.col) return false;
      if (logRow === end.row && logCol >= end.col) return false;
      return true;
    }

    /**
     * Delete all text covered by the current selection and place the cursor
     * at the (now-merged) start position.  No-op when no selection is active.
     */
    function deleteSelection(): void {
      if (!selAnchor) return;
      const a = selAnchor;
      const b: Pos = { row: curRow, col: curCol };

      let start: Pos, end: Pos;
      if (a.row < b.row || (a.row === b.row && a.col <= b.col)) {
        start = { row: a.row, col: a.col };
        end   = { row: b.row, col: b.col };
      } else {
        start = { row: b.row, col: b.col };
        end   = { row: a.row, col: a.col };
      }

      if (start.row === end.row) {
        lines[start.row] =
          lines[start.row].slice(0, start.col) + lines[start.row].slice(end.col);
      } else {
        const prefix = lines[start.row].slice(0, start.col);
        const suffix = lines[end.row].slice(end.col);
        lines[start.row] = prefix + suffix;
        lines.splice(start.row + 1, end.row - start.row);
      }

      curRow = start.row;
      curCol = start.col;
      selAnchor = null;
    }

    // ── Rendering ──────────────────────────────────────────────────────────

    function renderHeader(): void {
      const modeLabel = mode === 'normal' ? 'NORMAL' : 'INSERT';
      const modeColor = mode === 'insert' ? GREEN : '';
      const titlePart = ` xml-editor :: ${tagName} `;
      const modePart = ` [${modeLabel}] `;
      const gap = Math.max(0, termCols() - titlePart.length - modePart.length);
      const line =
        BOLD + titlePart + RESET +
        ' '.repeat(gap) +
        modeColor + BOLD + modePart + RESET;
      process.stdout.write(MOVE(1) + CLEAR_LINE + line);
      process.stdout.write(MOVE(2) + CLEAR_LINE + hRule());
    }

    function renderContent(): void {
      const cr = contentRows();
      const cols = termCols();
      let termRow = HEADER_ROWS + 1;
      let logRow = scrollTop;

      while (termRow <= HEADER_ROWS + cr) {
        process.stdout.write(MOVE(termRow) + CLEAR_LINE);

        if (logRow < lines.length) {
          const line = lines[logRow];
          const segs = wrapLine(line, cols);

          for (
            let segIdx = 0;
            segIdx < segs.length && termRow <= HEADER_ROWS + cr;
            segIdx++
          ) {
            if (segIdx > 0) {
              process.stdout.write(MOVE(termRow) + CLEAR_LINE);
            }

            const seg = segs[segIdx];
            const segStartCol = segIdx * cols;
            let rendered = '';

            for (let ci = 0; ci < seg.length; ci++) {
              const logCol = segStartCol + ci;
              const ch = seg[ci];
              if (logRow === curRow && logCol === curCol) {
                rendered += INVERT + ch + RESET;
              } else if (isSelected(logRow, logCol)) {
                rendered += SEL_BG + ch + RESET;
              } else {
                rendered += ch;
              }
            }

            // Cursor at end of line (past last char) on the last segment
            if (
              logRow === curRow &&
              curCol === line.length &&
              segIdx === segs.length - 1
            ) {
              rendered += INVERT + ' ' + RESET;
            }

            process.stdout.write(rendered);
            termRow++;
          }

          logRow++;
        } else {
          termRow++;
        }
      }
    }

    function renderFooter(): void {
      const sepRow = HEADER_ROWS + contentRows() + 1;
      const footerRow = sepRow + 1;
      process.stdout.write(MOVE(sepRow) + CLEAR_LINE + hRule());

      let instr: string;
      if (mode === 'normal') {
        const qHint = cmdBuffer
          ? `  ${INVERT}${cmdBuffer}${RESET} (press Enter to confirm)`
          : '';
        instr =
          BOLD + 'NORMAL' + RESET +
          '  i=insert  ' +
          BOLD + 'q' + BOLD_OFF + '+Enter=save+quit  ' +
          BOLD + 'C' + BOLD_OFF + '+Enter=cancel  arrows=move' +
          qHint;
      } else {
        instr =
          GREEN + BOLD + 'INSERT' + RESET +
          '  type to edit  arrows=move  Home/End  ' +
          BOLD + 'Ctrl' + BOLD_OFF + '+←/→=word  ' +
          BOLD + 'Ctrl+C' + BOLD_OFF + '=normal mode';
      }
      process.stdout.write(MOVE(footerRow) + CLEAR_LINE + instr);
    }

    function render(): void {
      process.stdout.write(CLEAR_SCREEN);
      renderHeader();
      renderContent();
      renderFooter();
    }

    // ── Cleanup ────────────────────────────────────────────────────────────

    function cleanup(): void {
      process.stdin.removeListener('data', onData);
      if (process.stdin.setRawMode) process.stdin.setRawMode(false);
      process.stdin.pause();
      // Restore terminal: steady-block cursor, reset DECCKM, clear screen
      process.stdout.write('\x1b[2 q');
      process.stdout.write('\x1b[?1l\x1b>');
      process.stdout.write(CLEAR_SCREEN + MOVE(1));
    }

    // ── Arrow key handler (shared between modes) ───────────────────────────

    /**
     * Returns true if key was an arrow key and was handled.
     * `selecting` = true when called from a Ctrl+Shift combo (preserve anchor).
     */
    function handleArrow(key: string, selecting = false): boolean {
      // Both normal (ESC[x) and application cursor key (ESCOx) sequences
      if (key === `${ESC}[A` || key === `${ESC}OA`) {   // Up
        if (!selecting) clearSelection();
        if (curRow > 0) { curRow--; clampCursor(); }
        adjustScroll(); render(); return true;
      }
      if (key === `${ESC}[B` || key === `${ESC}OB`) {   // Down
        if (!selecting) clearSelection();
        if (curRow < lines.length - 1) { curRow++; clampCursor(); }
        adjustScroll(); render(); return true;
      }
      if (key === `${ESC}[C` || key === `${ESC}OC`) {   // Right
        if (!selecting) clearSelection();
        if (curCol < lines[curRow].length) {
          curCol++;
        } else if (curRow < lines.length - 1) {
          curRow++; curCol = 0;
        }
        adjustScroll(); render(); return true;
      }
      if (key === `${ESC}[D` || key === `${ESC}OD`) {   // Left
        if (!selecting) clearSelection();
        if (curCol > 0) {
          curCol--;
        } else if (curRow > 0) {
          curRow--; curCol = lines[curRow].length;
        }
        adjustScroll(); render(); return true;
      }
      return false;
    }

    // ── Normal mode ────────────────────────────────────────────────────────

    function handleNormal(key: string): void {
      // Ctrl-C in normal mode = abandon edits, return original
      if (key === '\x03') {
        cleanup();
        resolve({ text: originalText });
        return;
      }

      // Ctrl+Z = undo
      if (key === '\x1a') { doUndo(); return; }
      // Ctrl+Y = redo
      if (key === '\x19') { doRedo(); return; }

      // Enter = execute pending command
      if (key === '\r' || key === '\n') {
        if (cmdBuffer.toLowerCase() === 'q') {
          cleanup();
          resolve({ text: lines.join('\n') });
          return;
        }
        if (cmdBuffer.toUpperCase() === 'C') {
          cleanup();
          resolve({ text: originalText });
          return;
        }
        // Unknown command — discard
        cmdBuffer = '';
        renderFooter();
        return;
      }

      if (handleArrow(key)) return;

      // Ctrl+Right — jump word right
      if (key === `${ESC}[1;5C` || key === `${ESC}[5C`) {
        curCol = wordEndRight(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }
      // Ctrl+Left — jump word left
      if (key === `${ESC}[1;5D` || key === `${ESC}[5D`) {
        curCol = wordStartLeft(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }

      // Home / End in normal mode
      if (key === `${ESC}[H` || key === `${ESC}OH` || key === `${ESC}[1~`) {
        curCol = 0; clearSelection(); adjustScroll(); render(); return;
      }
      if (key === `${ESC}[F` || key === `${ESC}OF` || key === `${ESC}[4~`) {
        curCol = lines[curRow].length; clearSelection(); adjustScroll(); render(); return;
      }

      // i = enter insert mode (also clears any pending command)
      if (key === 'i') {
        cmdBuffer = '';
        mode = 'insert';
        render();
        return;
      }

      // Printable character → command buffer (only 'q' is meaningful for now)
      if (key >= ' ' && key.length === 1) {
        cmdBuffer = key; // replace, not accumulate — only single-char commands
        renderFooter();
        return;
      }
    }

    // ── Insert mode ────────────────────────────────────────────────────────

    function handleInsert(key: string): void {
      // Ctrl-C = back to normal mode
      if (key === '\x03') {
        mode = 'normal';
        cmdBuffer = '';
        clearSelection();
        render();
        return;
      }

      // Ctrl+Z = undo
      if (key === '\x1a') { doUndo(); return; }
      // Ctrl+Y = redo
      if (key === '\x19') { doRedo(); return; }

      // ── Ctrl+Shift+Right — extend selection one word right (\x1b[1;6C)
      if (key === `${ESC}[1;6C`) {
        if (!selAnchor) selAnchor = { row: curRow, col: curCol };
        curCol = wordEndRight(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }

      // ── Ctrl+Shift+Left — extend selection one word left (\x1b[1;6D)
      if (key === `${ESC}[1;6D`) {
        if (!selAnchor) selAnchor = { row: curRow, col: curCol };
        curCol = wordStartLeft(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }

      // ── Ctrl+Right — jump word right (\x1b[1;5C or \x1b[5C)
      if (key === `${ESC}[1;5C` || key === `${ESC}[5C`) {
        clearSelection();
        curCol = wordEndRight(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }

      // ── Ctrl+Left — jump word left (\x1b[1;5D or \x1b[5D)
      if (key === `${ESC}[1;5D` || key === `${ESC}[5D`) {
        clearSelection();
        curCol = wordStartLeft(lines[curRow], curCol);
        adjustScroll(); render(); return;
      }

      // Regular arrow keys (clear selection)
      if (handleArrow(key)) return;

      // ── Home — go to start of line
      if (key === `${ESC}[H` || key === `${ESC}OH` || key === `${ESC}[1~`) {
        curCol = 0; clearSelection(); adjustScroll(); render(); return;
      }

      // ── End — go to end of line
      if (key === `${ESC}[F` || key === `${ESC}OF` || key === `${ESC}[4~`) {
        curCol = lines[curRow].length; clearSelection(); adjustScroll(); render(); return;
      }

      // ── Enter — split line
      if (key === '\r' || key === '\n') {
        pushUndo();
        clearSelection();
        const before = lines[curRow].substring(0, curCol);
        const after = lines[curRow].substring(curCol);
        lines[curRow] = before;
        lines.splice(curRow + 1, 0, after);
        curRow++; curCol = 0;
        adjustScroll(); render(); return;
      }

      // ── Delete key (\x1b[3~) — delete selection if active, else char to the right
      if (key === `${ESC}[3~`) {
        const atVeryEnd = !selAnchor &&
          curCol === lines[curRow].length &&
          curRow === lines.length - 1;
        if (atVeryEnd) return;
        pushUndo();
        if (selAnchor) {
          deleteSelection();
        } else if (curCol < lines[curRow].length) {
          lines[curRow] =
            lines[curRow].slice(0, curCol) + lines[curRow].slice(curCol + 1);
        } else if (curRow < lines.length - 1) {
          // At end of line: merge the next line in (standard delete-at-EOL behaviour)
          lines[curRow] += lines[curRow + 1];
          lines.splice(curRow + 1, 1);
        }
        adjustScroll(); render(); return;
      }

      // ── Ctrl+Backspace (\x1b\x7f or \x7f) — delete word to the left
      // On mintty with Backspace=^H, Ctrl+Backspace sends \x7f (swapped from xterm).
      // Accepting both \x1b\x7f and bare \x7f covers both configurations.
      // When a selection is active, delete the selection instead.
      if (key === `${ESC}\x7f` || key === '\x7f') {
        if (!selAnchor && curCol === 0 && curRow === 0) return;
        pushUndo();
        if (selAnchor) {
          deleteSelection();
        } else if (curCol === 0) {
          const prevLen = lines[curRow - 1].length;
          lines[curRow - 1] += lines[curRow];
          lines.splice(curRow, 1);
          curRow--; curCol = prevLen;
        } else {
          const newCol = wordStartLeft(lines[curRow], curCol);
          lines[curRow] =
            lines[curRow].slice(0, newCol) + lines[curRow].slice(curCol);
          curCol = newCol;
        }
        adjustScroll(); render(); return;
      }

      // ── Backspace (\x08) — delete selection if active, else one character left
      if (key === '\x08') {
        if (!selAnchor && curCol === 0 && curRow === 0) return;
        pushUndo();
        if (selAnchor) {
          deleteSelection();
        } else if (curCol > 0) {
          lines[curRow] =
            lines[curRow].slice(0, curCol - 1) + lines[curRow].slice(curCol);
          curCol--;
        } else if (curRow > 0) {
          const prevLen = lines[curRow - 1].length;
          lines[curRow - 1] += lines[curRow];
          lines.splice(curRow, 1);
          curRow--; curCol = prevLen;
        }
        adjustScroll(); render(); return;
      }

      // ── Printable character — insert at cursor
      if (key >= ' ' && key.length === 1) {
        pushUndo();
        clearSelection();
        lines[curRow] =
          lines[curRow].slice(0, curCol) + key + lines[curRow].slice(curCol);
        curCol++;
        adjustScroll(); render(); return;
      }
    }

    // ── Main input handler ─────────────────────────────────────────────────

    function onData(key: string): void {
      if (mode === 'normal') {
        handleNormal(key);
      } else {
        handleInsert(key);
      }
    }

    // ── Startup ────────────────────────────────────────────────────────────

    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);

    // Steady block cursor for normal mode
    process.stdout.write('\x1b[2 q');
    render();
  });
}
