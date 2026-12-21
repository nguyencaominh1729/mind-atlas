/**
 * Lightweight, dependency-free OOXML-capable XML parser that runs identically
 * in Node (Vitest) and browsers without relying on global DOMParser.
 */

export interface XmlElement {
  /** Qualified tag name, e.g. "p:sp" or "Relationship" */
  tag: string;
  /** Namespace-stripped local name, e.g. "sp" or "Relationship" */
  localName: string;
  /** Raw attribute map (both qualified and local names preserved as authored) */
  attrs: Record<string, string>;
  /** Child elements in document order */
  children: XmlElement[];
  /** Direct concatenated text content inside this element */
  text: string;
}

export type XmlParserFn = (xml: string) => XmlElement | null;

function decodeXmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          return match;
        }
      }
    },
  );
}

function getLocalName(qualified: string): string {
  const colonIdx = qualified.indexOf(":");
  return colonIdx >= 0 ? qualified.slice(colonIdx + 1) : qualified;
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const name = match[1];
    const value = decodeXmlEntities(match[2] ?? match[3] ?? "");
    attrs[name] = value;
  }
  return attrs;
}

/**
 * Parses an XML string into a lightweight XmlElement tree.
 */
export function parseXml(xml: string): XmlElement | null {
  const len = xml.length;
  let pos = 0;
  let root: XmlElement | null = null;
  const stack: XmlElement[] = [];

  while (pos < len) {
    const lt = xml.indexOf("<", pos);
    if (lt < 0) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += decodeXmlEntities(xml.slice(pos));
      }
      break;
    }

    if (lt > pos && stack.length > 0) {
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(pos, lt));
    }

    // Comment <!-- ... -->
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      pos = end >= 0 ? end + 3 : len;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      const data = end >= 0 ? xml.slice(lt + 9, end) : xml.slice(lt + 9);
      if (stack.length > 0) {
        stack[stack.length - 1].text += data;
      }
      pos = end >= 0 ? end + 3 : len;
      continue;
    }

    // XML declaration or processing instruction <? ... ?>
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      pos = end >= 0 ? end + 2 : len;
      continue;
    }

    // DOCTYPE or other declaration <! ... >
    if (xml.startsWith("<!", lt)) {
      const end = xml.indexOf(">", lt + 2);
      pos = end >= 0 ? end + 1 : len;
      continue;
    }

    // Closing tag </tag>
    if (xml.startsWith("</", lt)) {
      const end = xml.indexOf(">", lt + 2);
      if (end < 0) break;
      const closeTag = xml.slice(lt + 2, end).trim();
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === closeTag || stack[i].localName === getLocalName(closeTag)) {
          stack.length = i;
          break;
        }
      }
      pos = end + 1;
      continue;
    }

    // Opening tag (must skip '>' inside quoted attribute values)
    let gt = lt + 1;
    let quote: '"' | "'" | null = null;
    while (gt < len) {
      const ch = xml[gt];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      gt++;
    }
    if (gt >= len) break;

    const inner = xml.slice(lt + 1, gt);
    const selfClosing = inner.endsWith("/");
    const cleanInner = selfClosing ? inner.slice(0, -1).trim() : inner.trim();

    const firstSpace = cleanInner.search(/[\s]/);
    const tag = firstSpace >= 0 ? cleanInner.slice(0, firstSpace) : cleanInner;
    const rawAttrs = firstSpace >= 0 ? cleanInner.slice(firstSpace + 1) : "";

    const node: XmlElement = {
      tag,
      localName: getLocalName(tag),
      attrs: rawAttrs.length > 0 ? parseAttributes(rawAttrs) : {},
      children: [],
      text: "",
    };

    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (root === null) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }

    pos = gt + 1;
  }

  return root;
}

export function getAttr(node: XmlElement | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  if (name in node.attrs) return node.attrs[name];
  // Fallback lookup by local attribute name (e.g. "id" matching "r:id")
  for (const [k, v] of Object.entries(node.attrs)) {
    if (getLocalName(k) === name) return v;
  }
  return undefined;
}

export function findChild(
  node: XmlElement | null | undefined,
  localName: string,
): XmlElement | undefined {
  if (!node) return undefined;
  return node.children.find((child) => child.localName === localName);
}

export function findChildren(
  node: XmlElement | null | undefined,
  localName: string,
): XmlElement[] {
  if (!node) return [];
  return node.children.filter((child) => child.localName === localName);
}

export function findDescendants(
  node: XmlElement | null | undefined,
  localName: string,
): XmlElement[] {
  if (!node) return [];
  const results: XmlElement[] = [];
  const stack: XmlElement[] = [...node.children].reverse();
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (cur.localName === localName) {
      results.push(cur);
    }
    for (let i = cur.children.length - 1; i >= 0; i--) {
      stack.push(cur.children[i]);
    }
  }
  return results;
}
