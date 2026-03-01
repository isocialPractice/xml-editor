/**
 * src/config.ts
 * Manages the persistent configuration for xml-editor:
 *   - default terminal text editor
 *   - set-default workflow
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';

// Mainstream full-screen terminal editors known to work reliably with
// stdio:'inherit' spawning.  Less-common editors (ne, joe, pico, mcedit,
// jed) are omitted — they are more likely to have initialisation or terminal-
// state issues.
export const COMPATIBLE_EDITORS = [
  'nano',
  'vim',
  'vi',
  'emacs',
  'micro',
];

/** Sentinel value used to select the built-in TUI editor */
export const BUILTIN_EDITOR = 'builtin';

export interface AppConfig {
  defaultEditor: string;
}

function configDir(): string {
  return path.join(os.homedir(), '.config', 'xml-editor');
}

function configFile(): string {
  return path.join(configDir(), 'config.json');
}

export function readConfig(): Partial<AppConfig> {
  try {
    const raw = fs.readFileSync(configFile(), 'utf8');
    return JSON.parse(raw) as Partial<AppConfig>;
  } catch {
    return {};
  }
}

export function writeConfig(cfg: Partial<AppConfig>): void {
  const dir = configDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const current = readConfig();
  const merged = { ...current, ...cfg };
  fs.writeFileSync(configFile(), JSON.stringify(merged, null, 2), 'utf8');
}

/**
 * Return the editor to use, in priority order:
 *   1. CLI flag --editor <name>
 *   2. Persistent config defaultEditor
 *   3. $EDITOR / $VISUAL env vars
 *   4. First compatible editor found in PATH
 *   5. Built-in editor (always available)
 */
export function resolveEditor(flagEditor?: string): string {
  if (flagEditor) {
    return flagEditor;
  }
  const cfg = readConfig();
  if (cfg.defaultEditor) {
    return cfg.defaultEditor;
  }
  const envEditor = process.env['EDITOR'] || process.env['VISUAL'];
  if (envEditor) {
    return envEditor;
  }
  return findFirstAvailableEditor() ?? BUILTIN_EDITOR;
}

export function findFirstAvailableEditor(): string | null {
  const available = getAvailableEditors();
  return available.length > 0 ? available[0] : null;
}

export function getAvailableEditors(): string[] {
  return COMPATIBLE_EDITORS.filter((e) => isEditorAvailable(e));
}

export function isEditorAvailable(editor: string): boolean {
  const result = spawnSync('which', [editor], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim().length > 0;
}

/**
 * Verify that an editor can actually start and exit cleanly in a
 * non-interactive way.  Returns false if the editor is absent, times out,
 * exits non-zero, or produces known initialisation errors (e.g. vim's
 * E1187 "Failed to source defaults.vim" on misconfigured Cygwin installs).
 *
 * This is intentionally separate from isEditorAvailable() — a binary can
 * be on PATH but still be broken.
 */
export function verifyEditor(editor: string): boolean {
  // The built-in editor is always available
  if (editor === BUILTIN_EDITOR) return true;

  if (!isEditorAvailable(editor)) return false;

  const base = path.basename(editor).replace(/\.exe$/i, '').toLowerCase();

  if (base === 'vim' || base === 'vi') {
    // Run vim in command-line (non-interactive) mode with an empty stdin.
    // A healthy vim exits 0 with no stderr output.
    // A broken install (e.g. missing defaults.vim) writes E1187 to stderr.
    const result = spawnSync(editor, ['-c', 'q!'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      input: '',
      timeout: 5000,
      encoding: 'utf8',
    });
    if (result.error || result.status !== 0) return false;
    const stderr = result.stderr ?? '';
    if (/E1187|defaults\.vim/i.test(stderr)) return false;
    return true;
  }

  // For nano, emacs, micro, and any future additions: a plain --version
  // check is sufficient — if the binary starts and reports its version it
  // is usable.
  const result = spawnSync(editor, ['--version'], {
    stdio: 'pipe',
    timeout: 5000,
    encoding: 'utf8',
  });
  return !result.error && result.status === 0;
}

/**
 * Prompt the user to pick a working editor for the current session only.
 * Unlike interactiveSelectEditor(), this returns the chosen editor string
 * rather than saving it as the default or calling process.exit().
 * The filtered list only contains editors that pass verifyEditor().
 */
export async function selectEditorForSession(
  failedEditor: string
): Promise<string> {
  const external = getAvailableEditors().filter(
    (e) => e !== failedEditor && verifyEditor(e)
  );

  // Built-in editor is always offered as a fallback
  const options: string[] = [...external, BUILTIN_EDITOR];

  console.log(`\nEditor "${failedEditor}" did not pass the viability check.`);
  console.log('Select a working editor to use for this session:\n');
  external.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
  console.log(`  ${external.length + 1}. (built-in) xml-editor text editor`);
  console.log(
    '\n(Run `xml-editor --set-default` to make an external editor choice permanent.)\n'
  );

  const readline = await import('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise<string>((resolve) => {
    rl.question('> ', (answer) => {
      rl.close();
      const trimmed = answer.trim();
      let chosen: string | undefined;
      const num = parseInt(trimmed, 10);
      if (!isNaN(num) && num >= 1 && num <= options.length) {
        chosen = options[num - 1];
      } else if (trimmed === BUILTIN_EDITOR || trimmed === 'builtin') {
        chosen = BUILTIN_EDITOR;
      } else if (external.includes(trimmed)) {
        chosen = trimmed;
      }

      if (!chosen) {
        console.error(`Invalid selection: "${trimmed}"`);
        process.exit(1);
      }

      resolve(chosen);
    });
  });
}

/**
 * Interactive prompt to select a default editor from those available.
 * Throws (exits) after selection to communicate the new default.
 */
export async function interactiveSelectEditor(): Promise<never> {
  const available = getAvailableEditors();

  if (available.length === 0) {
    const list = COMPATIBLE_EDITORS.map((e) => `  ${e}`).join('\n');
    console.error(
      `No terminal text editor is dedicated. Please install one of:\n${list}`
    );
    process.exit(1);
  }

  console.log('No default terminal text editor was detected.');
  console.log(
    'Please select editor to use for this application from below:\n'
  );
  available.forEach((e, i) => {
    console.log(`  ${i + 1}. ${e}`);
  });
  console.log('');

  const readline = await import('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise<never>((_, reject) => {
    rl.question('> ', (answer) => {
      rl.close();
      const trimmed = answer.trim();
      // Accept either the number or the editor name
      let chosen: string | undefined;
      const num = parseInt(trimmed, 10);
      if (!isNaN(num) && num >= 1 && num <= available.length) {
        chosen = available[num - 1];
      } else if (available.includes(trimmed)) {
        chosen = trimmed;
      }

      if (!chosen) {
        console.error(`Invalid selection: "${trimmed}"`);
        process.exit(1);
      }

      writeConfig({ defaultEditor: chosen });
      console.log(
        `\nThe default terminal for this application has been set to \`${chosen}\`. ` +
          `To change this run \`xml-editor --set-default\`.`
      );
      process.exit(0);
      reject(new Error('unreachable'));
    });
  });
}

/**
 * Run the --set-default interactive flow unconditionally.
 * Always includes the built-in editor as an option.
 */
export async function runSetDefault(): Promise<never> {
  const available = getAvailableEditors();
  const options: string[] = [...available, BUILTIN_EDITOR];

  console.log('Select editor to use as default for xml-editor:\n');
  available.forEach((e, i) => {
    console.log(`  ${i + 1}. ${e}`);
  });
  console.log(`  ${available.length + 1}. (built-in) xml-editor text editor`);
  console.log('');

  const readline = await import('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise<never>((_, reject) => {
    rl.question('> ', (answer) => {
      rl.close();
      const trimmed = answer.trim();
      let chosen: string | undefined;
      const num = parseInt(trimmed, 10);
      if (!isNaN(num) && num >= 1 && num <= options.length) {
        chosen = options[num - 1];
      } else if (trimmed === BUILTIN_EDITOR || trimmed === 'built-in') {
        chosen = BUILTIN_EDITOR;
      } else if (available.includes(trimmed)) {
        chosen = trimmed;
      }

      if (!chosen) {
        console.error(`Invalid selection: "${trimmed}"`);
        process.exit(1);
      }

      writeConfig({ defaultEditor: chosen });
      const displayName = chosen === BUILTIN_EDITOR ? '(built-in)' : chosen;
      console.log(
        `\nThe default terminal for this application has been set to \`${displayName}\`. ` +
          `To change this run \`xml-editor --set-default\`.`
      );
      process.exit(0);
      reject(new Error('unreachable'));
    });
  });
}
