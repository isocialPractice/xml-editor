/**
 * src/parser.ts
 * Parses an XML file and returns an ordered list of TagEntry objects,
 * each labelled according to the depth-based scheme:
 *   depth-1 children of root → digit   (1, 2, 3, ...)
 *   depth-2 children          → digit + letters  (1a, 1b, ..., 1z, 1aa, 1ab, ...)
 *   depth-3 children          → parent-label + letters  (1aa, 1ab, ...)
 *
 * Text content is preserved in two forms:
 *   rawText     – decoded from XML entities (what xml2js gives us)
 *   encodedText – re-encoded back to XML entity notation for display / editing
 */

import * as fs from 'fs';
import * as xml2js from 'xml2js';

export interface TagPath {
  /** Root element tag name */
  rootTag: string;
  /**
   * Each segment is { tag, index } meaning result[rootTag][tag][index]
   * for depth-1 children, and so on recursively.
   */
  segments: Array<{ tag: string; index: number }>;
}

export interface TagEntry {
  /** Display label, e.g. "1", "1a", "1b", "2c" */
  label: string;
  /** XML tag name */
  tagName: string;
  /** Depth from root (root's direct children = 1) */
  depth: number;
  /** Decoded text (XML entities resolved) or null for container elements */
  rawText: string | null;
  /** Re-encoded text for display/editing or null */
  encodedText: string | null;
  /** Path into the parsed xml2js tree for later update */
  path: TagPath;
}

/** Convert a 0-based child index to a letter suffix (0→a, 25→z, 26→aa, …) */
function indexToLetters(index: number): string {
  let result = '';
  let n = index;
  do {
    result = String.fromCharCode(97 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

/** Re-encode decoded text back to XML-safe entity notation */
export function xmlEncode(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Decode XML character entities back to plain characters */
export function xmlDecode(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&'); // must be last
}

/** Truncate text to maxLen, appending '...' if truncated */
export function truncate(text: string, maxLen = 100): string {
  if (text.length <= maxLen) return text;
  return text.substring(0, maxLen) + '...';
}

export interface ParsedXml {
  [key: string]: XmlNode;
}

interface XmlNode {
  $?: Record<string, string>;
  _?: string;
  $$?: XmlChild[];
  [key: string]: unknown;
}

interface XmlChild {
  '#name': string;
  $?: Record<string, string>;
  _?: string;
  $$?: XmlChild[];
}

/**
 * Parse an XML file and return both the raw parsed tree and the ordered
 * list of TagEntry objects.
 */
export async function parseXmlFile(
  filePath: string
): Promise<{ parsed: ParsedXml; entries: TagEntry[]; rootTag: string }> {
  const raw = fs.readFileSync(filePath, 'utf8');

  const parsed = await xml2js.parseStringPromise(raw, {
    explicitArray: true,
    explicitChildren: true,
    preserveChildrenOrder: true,
    charkey: '_',
    attrkey: '$',
    childkey: '$$',
    charsAsChildren: false,
    includeWhiteChars: false,
  }) as ParsedXml;

  const rootTag = Object.keys(parsed)[0];
  const rootNode = parsed[rootTag] as XmlNode;

  const entries: TagEntry[] = [];

  walkChildren(
    rootNode.$$ ?? [],
    rootTag,
    [],
    1,
    entries
  );

  return { parsed, entries, rootTag };
}

/**
 * Recursively walk an ordered child array and build TagEntry objects.
 *
 * @param children  The `$$` array of an xml2js node
 * @param rootTag   Top-level element name (for TagPath)
 * @param parentSegments  Path segments accumulated so far
 * @param depth     Current depth (root's direct children = 1)
 * @param entries   Accumulator
 */
function walkChildren(
  children: XmlChild[],
  rootTag: string,
  parentSegments: Array<{ tag: string; index: number }>,
  depth: number,
  entries: TagEntry[],
  parentLabel = ''
): void {
  // Track how many of each tag name we've seen at this level
  const tagCounters: Record<string, number> = {};
  // Track the position of this child in the ordered list (for lettering)
  let childOrdinal = 0;

  for (const child of children) {
    const tagName = child['#name'];

    // Ignore xml2js synthetic text nodes between elements
    if (tagName === '__text__' || tagName === '__cdata__') continue;

    const tagIndex = tagCounters[tagName] ?? 0;
    tagCounters[tagName] = tagIndex + 1;

    // Build this node's label
    let label: string;
    if (depth === 1) {
      // Top-level children of root → simple digit
      label = String(entries.filter((e) => e.depth === 1).length + 1);
    } else {
      label = parentLabel + indexToLetters(childOrdinal);
    }

    // Build path for this node
    const segments: Array<{ tag: string; index: number }> = [
      ...parentSegments,
      { tag: tagName, index: tagIndex },
    ];

    // Extract text content (xml2js decoded)
    let rawText: string | null = null;
    if (typeof child._ === 'string' && child._.trim().length > 0) {
      rawText = child._.trim();
    }

    const encodedText = rawText ? xmlEncode(rawText) : null;

    entries.push({
      label,
      tagName,
      depth,
      rawText,
      encodedText,
      path: { rootTag, segments },
    });

    // Recurse into element children
    if (child.$$ && child.$$.length > 0) {
      walkChildren(child.$$, rootTag, segments, depth + 1, entries, label);
    }

    childOrdinal++;
  }
}

/**
 * Navigate the parsed xml2js tree using a TagPath and return the node.
 * Each segment follows the xml2js structure:
 *   node[tag] is an array; node[tag][index] is the child.
 */
export function resolvePathNode(
  parsed: ParsedXml,
  path: TagPath
): XmlNode | null {
  let cursor: unknown = parsed[path.rootTag];

  for (const seg of path.segments) {
    if (!cursor || typeof cursor !== 'object') return null;
    const nodeAsRecord = cursor as Record<string, unknown>;

    // xml2js stores children under both the $$ ordered array AND the named key
    let arr = nodeAsRecord[seg.tag];
    if (!Array.isArray(arr)) {
      // May not exist at that key in non-explicitChildren nodes
      return null;
    }
    const arr2 = arr as unknown[];
    if (seg.index >= arr2.length) return null;
    cursor = arr2[seg.index];
  }

  return cursor as XmlNode;
}

/**
 * Update the text of a specific tag in the parsed tree and
 * re-serialize the entire XML back to disk.
 *
 * Navigates via the `$$` ordered-child arrays (which always hold proper
 * objects with a `_` text property) rather than the named-property arrays
 * (which store text-only elements as plain strings).
 *
 * @param filePath   Original XML file to overwrite
 * @param parsed     The parsed xml2js tree (will be mutated in-place)
 * @param path       Path to the target node
 * @param newRawText The new decoded (un-encoded) text content
 */
export function updateXmlFile(
  filePath: string,
  parsed: ParsedXml,
  path: TagPath,
  newRawText: string
): void {
  // Walk from root down to the PARENT of the target node via $$ arrays.
  let cursor: XmlNode = parsed[path.rootTag] as XmlNode;

  const parentSegments = path.segments.slice(0, -1);
  const lastSeg = path.segments[path.segments.length - 1];

  for (const seg of parentSegments) {
    if (!cursor.$$) {
      throw new Error(
        `No $$ children at segment "${seg.tag}" during update navigation.`
      );
    }
    let tagCount = 0;
    let found: XmlChild | undefined;
    for (const child of cursor.$$) {
      if (child['#name'] === seg.tag) {
        if (tagCount === seg.index) {
          found = child;
          break;
        }
        tagCount++;
      }
    }
    if (!found) {
      throw new Error(
        `Segment "${seg.tag}[${seg.index}]" not found in $$ children.`
      );
    }
    cursor = found as unknown as XmlNode;
  }

  // Find the target child in cursor.$$
  if (!cursor.$$) {
    throw new Error(`Target parent has no $$ children.`);
  }
  let tagCount = 0;
  let targetChild: XmlChild | undefined;
  for (const child of cursor.$$) {
    if (child['#name'] === lastSeg.tag) {
      if (tagCount === lastSeg.index) {
        targetChild = child;
        break;
      }
      tagCount++;
    }
  }
  if (!targetChild) {
    throw new Error(
      `Target "${lastSeg.tag}[${lastSeg.index}]" not found in $$ children.`
    );
  }

  // Update text — $$ children always have a proper object shape
  targetChild._ = newRawText;

  const builder = new xml2js.Builder({
    renderOpts: { pretty: true, indent: ' ', newline: '\n' },
    xmldec: { version: '1.0', encoding: 'UTF-8' },
    headless: false,
  });

  const standard = toStandardForm(parsed, path.rootTag);
  const xml = builder.buildObject(standard);
  fs.writeFileSync(filePath, xml, 'utf8');
}

/**
 * Convert the explicitChildren-form parsed tree back to a standard
 * xml2js-parseable form suitable for xml2js.Builder.
 *
 * Standard form: { tag: [ { $: attrs, _: text, childTag: [...] } ] }
 */
function toStandardForm(parsed: ParsedXml, rootTag: string): Record<string, unknown> {
  const rootNode = parsed[rootTag] as XmlNode;
  return { [rootTag]: convertNode(rootNode) };
}

function convertNode(node: XmlNode): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  if (node.$) {
    result['$'] = node.$;
  }
  if (typeof node._ === 'string') {
    result['_'] = node._;
  }

  if (node.$$ && node.$$.length > 0) {
    const childMap: Record<string, unknown[]> = {};
    for (const child of node.$$) {
      const tag = child['#name'];
      if (tag === '__text__' || tag === '__cdata__') continue;
      if (!childMap[tag]) childMap[tag] = [];
      (childMap[tag] as unknown[]).push(convertNode(child as unknown as XmlNode));
    }
    for (const [tag, arr] of Object.entries(childMap)) {
      result[tag] = arr;
    }
  }

  return result;
}
