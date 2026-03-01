/**
 * src/editor.ts
 * Opens one or more tag entries in the user's terminal text editor,
 * captures the saved content, and writes it back to the XML file.
 *
 * Supports two editor paths:
 *   - Built-in TUI (editor === BUILTIN_EDITOR): no subprocess, no temp files
 *   - External editor (vim, nano, …):   temp-file round-trip via spawnSync
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { ParsedXml, TagEntry, updateXmlFile, xmlEncode } from './parser';
import { BUILTIN_EDITOR } from './config';
import { openInBuiltinEditor } from './editor/tui';

// Dedicated temp directory — mirrors %TEMP%\xml-editor on Windows,
// /tmp/xml-editor on Linux/macOS.
const TEMP_DIR = path.join(os.tmpdir(), 'xml-editor');
const TEMP_FILE = path.join(TEMP_DIR, 'temp.txt');
const CHANGES_FILE = path.join(TEMP_DIR, 'changes.txt');

/**
 * Open a single TagEntry in the terminal editor.
 *
 * Built-in editor path (editor === BUILTIN_EDITOR):
 *   - No temp files; the TUI handles everything in memory.
 *
 * External editor path (vim, nano, …):
 *   - Writes rawText to a temp file, spawns the editor synchronously,
 *     then reads the file back and compares to the original.
 *
 * In both cases the result is compared to the original and the XML file
 * is updated only when a real change is detected.
 *
 * @param xmlFilePath  Path to the original XML file (will be overwritten)
 * @param parsed       The live parsed xml2js tree (will be mutated in-place)
 * @param entry        The TagEntry to edit
 * @param editor       Editor name or BUILTIN_EDITOR sentinel
 */
export async function openInEditor(
  xmlFilePath: string,
  parsed: ParsedXml,
  entry: TagEntry,
  editor: string
): Promise<void> {
  if (editor === BUILTIN_EDITOR) {
    await openWithBuiltin(xmlFilePath, parsed, entry);
    return;
  }
  openWithExternal(xmlFilePath, parsed, entry, editor);
}

// ── Built-in editor path ────────────────────────────────────────────────────

async function openWithBuiltin(
  xmlFilePath: string,
  parsed: ParsedXml,
  entry: TagEntry
): Promise<void> {
  const originalValue = entry.rawText ?? '';
  const { text: changes } = await openInBuiltinEditor(entry.tagName, originalValue);

  if (changes.trim() !== originalValue.trim()) {
    const newValue = changes.trim();
    updateXmlFile(xmlFilePath, parsed, entry.path, newValue);
    entry.rawText = newValue;
    entry.encodedText = xmlEncode(newValue);
    console.log(`Updated <${entry.tagName}>`);
  } else {
    console.log(`No changes made to xml tag <${entry.tagName}>`);
  }
}

// ── External editor path ────────────────────────────────────────────────────

function openWithExternal(
  xmlFilePath: string,
  parsed: ParsedXml,
  entry: TagEntry,
  editor: string
): void {
  // Ensure the dedicated temp directory exists (cross-platform)
  fs.mkdirSync(TEMP_DIR, { recursive: true });

  const originalValue = entry.rawText ?? '';
  fs.writeFileSync(TEMP_FILE, originalValue, 'utf8');

  try {
    // Hand the terminal over to the editor synchronously
    const result = spawnSync(editor, [TEMP_FILE], {
      stdio: 'inherit',
      shell: false,
    });

    // Reset terminal cursor-key mode after the editor exits.
    // Vim (especially on Cygwin) can leave the terminal in application
    // cursor keys mode (DECCKM, \x1b[?1h), which causes arrow keys to
    // emit ESC O A / ESC O B instead of ESC [ A / ESC [ B once the shell
    // regains control, producing visible "^[OA^[OB" output.
    process.stdout.write('\x1b[?1l\x1b>');

    if (result.error) {
      throw result.error;
    }

    // Read saved content, then copy to changes file
    const changes = fs.readFileSync(TEMP_FILE, 'utf8');
    fs.writeFileSync(CHANGES_FILE, changes, 'utf8');

    // Trim trailing whitespace/newlines for comparison
    if (changes.trim() !== originalValue.trim()) {
      const newValue = changes.trim();
      updateXmlFile(xmlFilePath, parsed, entry.path, newValue);
      entry.rawText = newValue;
      entry.encodedText = xmlEncode(newValue);
      console.log(`Updated <${entry.tagName}>`);
    } else {
      console.log(`No changes made to xml tag <${entry.tagName}>`);
    }
  } finally {
    // Clean up both temp files
    for (const f of [TEMP_FILE, CHANGES_FILE]) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

// ── Multi-edit orchestration ────────────────────────────────────────────────

/**
 * Open multiple TagEntries one at a time, in order.
 * Re-parses the file after each edit so the parsed tree stays up-to-date
 * (avoids stale references when editing multiple tags).
 */
export async function openMultipleInEditor(
  xmlFilePath: string,
  parsed: ParsedXml,
  selectedEntries: TagEntry[],
  editor: string,
  reparseFn: (filePath: string) => Promise<{
    parsed: ParsedXml;
    entries: TagEntry[];
    rootTag: string;
  }>
): Promise<TagEntry[]> {
  let currentParsed = parsed;
  let currentEntries = selectedEntries;

  for (const entry of selectedEntries) {
    // Find the same entry in the current (possibly re-parsed) tree
    const current = currentEntries.find((e) => e.label === entry.label);
    if (!current) {
      console.error(
        `Warning: label "${entry.label}" not found after re-parse; skipping.`
      );
      continue;
    }

    await openInEditor(xmlFilePath, currentParsed, current, editor);

    // Re-parse so the next iteration has fresh data
    const reparsed = await reparseFn(xmlFilePath);
    currentParsed = reparsed.parsed;
    currentEntries = reparsed.entries;
  }

  return currentEntries;
}
