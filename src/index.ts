#!/usr/bin/env node
/**
 * src/index.ts
 * Entry point for the xml-editor CLI tool.
 *
 * Usage:
 *   xml-editor <file.xml>
 *   xml-editor --editor vim <file.xml>
 *   xml-editor --set-default
 *   xml-editor --help
 *   xml-editor --version
 */

import * as path from 'path';
import * as fs from 'fs';
import { parseXmlFile, TagEntry, ParsedXml } from './parser';
import { runPager, parseSelection } from './display';
import { openMultipleInEditor } from './editor';
import {
  resolveEditor,
  runSetDefault,
  COMPATIBLE_EDITORS,
  verifyEditor,
  selectEditorForSession,
} from './config';

// --------------------------------------------------------------------------
// Version / help
// --------------------------------------------------------------------------

const VERSION = '1.0.0';

const HELP = `
xml-editor v${VERSION}
Browse and edit XML tag data directly in your terminal text editor.

USAGE
  xml-editor [options] <file.xml>

OPTIONS
  -h, --help, /?          Show this help message
  -v, --version           Print version
  --editor <name>         Use a specific terminal editor for this session
                          Example: xml-editor --editor vim file.xml
  --set-default           Interactively set the default terminal editor
  -o, --open <label>      Open a single tag directly (skips the pager)
                          Example: xml-editor data.xml --open 1a
  -m, --open-multiple <labels>  Open multiple tags directly, comma-separated
                          Example: xml-editor data.xml --open-multiple 1a,1b

EXAMPLES
  xml-editor data.xml
  xml-editor --editor nano data.xml
  xml-editor --set-default
  xml-editor data.xml --open 1a
  xml-editor data.xml --open-multiple 1a,1b

COMPATIBLE EDITORS
  ${COMPATIBLE_EDITORS.join(', ')}

SELECTION SYNTAX (inside the pager)
  1d            Open tag labelled "1d" in your terminal editor
  1d,2d         Open tags "1d" then "2d", one at a time
  q             Quit
  Enter         Execute typed selection

REPOSITORY
  https://github.com/isocialPractice/xml-editor
`.trim();

// --------------------------------------------------------------------------
// Argument parsing
// --------------------------------------------------------------------------

interface CliArgs {
  help: boolean;
  version: boolean;
  setDefault: boolean;
  editor?: string;
  filePath?: string;
  open?: string;
  openMultiple?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args = argv.slice(2); // strip 'node' and script path
  const result: CliArgs = {
    help: false,
    version: false,
    setDefault: false,
  };

  let i = 0;
  while (i < args.length) {
    const arg = args[i];

    if (arg === '-h' || arg === '--help' || arg === '/?') {
      result.help = true;
    } else if (arg === '-v' || arg === '--version') {
      result.version = true;
    } else if (arg === '--set-default') {
      result.setDefault = true;
    } else if (arg === '-o' || arg === '--open') {
      i++;
      if (i >= args.length) {
        console.error('Error: --open requires a value. Example: --open 1a');
        process.exit(1);
      }
      result.open = args[i];
    } else if (arg === '-m' || arg === '--open-multiple') {
      i++;
      if (i >= args.length) {
        console.error('Error: --open-multiple requires a value. Example: --open-multiple 1a,1b');
        process.exit(1);
      }
      result.openMultiple = args[i];
    } else if (arg === '--editor') {
      i++;
      if (i >= args.length) {
        console.error('Error: --editor requires a value. Example: --editor vim');
        process.exit(1);
      }
      result.editor = args[i];
    } else if (!arg.startsWith('-')) {
      result.filePath = path.resolve(arg);
    } else {
      console.error(`Unknown option: ${arg}`);
      console.error('Run `xml-editor --help` for usage.');
      process.exit(1);
    }

    i++;
  }

  return result;
}

// --------------------------------------------------------------------------
// Main
// --------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv);

  if (args.help) {
    console.log(HELP);
    process.exit(0);
  }

  if (args.version) {
    console.log(`xml-editor v${VERSION}`);
    process.exit(0);
  }

  if (args.setDefault) {
    await runSetDefault();
    // runSetDefault calls process.exit internally
    return;
  }

  if (!args.filePath) {
    console.error('Error: No XML file specified.');
    console.error('Usage: xml-editor [options] <file.xml>');
    console.error('Run `xml-editor --help` for more information.');
    process.exit(1);
  }

  if (!fs.existsSync(args.filePath)) {
    console.error(`Error: File not found: ${args.filePath}`);
    process.exit(1);
  }

  // Resolve editor — falls back to built-in if nothing else is configured
  let editor = resolveEditor(args.editor);

  // Verify the resolved editor can actually start and exit cleanly.
  // If it fails (e.g. vim reporting E1187 / defaults.vim missing on Cygwin),
  // prompt the user to pick a working alternative for this session.
  if (!verifyEditor(editor)) {
    editor = await selectEditorForSession(editor);
  }

  // Parse the XML file
  let { parsed, entries } = await parseXmlFile(args.filePath);

  if (entries.length === 0) {
    console.error('No tag entries found in the XML file.');
    process.exit(1);
  }

  // -o / --open or -m / --open-multiple: bypass pager and open directly
  if (args.open !== undefined || args.openMultiple !== undefined) {
    const selectionStr = args.openMultiple ?? args.open!;
    const labels = parseSelection(selectionStr);

    if (labels.length === 0) {
      console.error(`Error: Invalid selection "${selectionStr}".`);
      process.exit(1);
    }

    const selectedEntries = labels
      .map((lbl) => {
        const found = entries.find(
          (e) => e.label.toLowerCase() === lbl.toLowerCase()
        );
        if (!found) {
          console.error(`Error: Label "${lbl}" not found.`);
          process.exit(1);
        }
        return found!;
      });

    const reparseFn = (filePath: string) => parseXmlFile(filePath);
    await openMultipleInEditor(
      args.filePath,
      parsed,
      selectedEntries,
      editor,
      reparseFn
    );
    process.exit(0);
  }

  // Main loop: show pager, handle selection, loop back
  while (true) {
    const selection = await runPager(entries);

    if (selection === '') {
      // User pressed 'q' — exit cleanly
      break;
    }

    const labels = parseSelection(selection);
    if (labels.length === 0) {
      // Invalid input — show pager again (no-op)
      continue;
    }

    // Find entries matching the selected labels
    const selectedEntries = labels
      .map((lbl) => {
        const found = entries.find(
          (e) => e.label.toLowerCase() === lbl.toLowerCase()
        );
        if (!found) {
          // Print a brief warning after pager clears but before re-entering
          process.stdout.write(`\nLabel "${lbl}" not found.\n`);
        }
        return found;
      })
      .filter((e): e is TagEntry => e !== undefined);

    if (selectedEntries.length === 0) {
      continue;
    }

    // Re-parse helper for multi-edit re-sync
    const reparseFn = (filePath: string) => parseXmlFile(filePath);

    // Open selected entries in terminal editor, one at a time
    const updatedEntries = await openMultipleInEditor(
      args.filePath,
      parsed,
      selectedEntries,
      editor,
      reparseFn
    );

    // Re-parse after all edits to keep the pager view fresh
    const reparsed = await parseXmlFile(args.filePath);
    parsed = reparsed.parsed;
    entries = reparsed.entries;
  }

  process.exit(0);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`xml-editor error: ${message}`);
  process.exit(1);
});
