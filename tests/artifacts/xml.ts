// tests/artifacts/xml.ts
//
// A strict, dependency-free XML well-formedness check.
//
// Node ships no XML parser and this build adds no dependencies, so rather than
// assert "the string contains <urlset>" — which would pass for output no parser
// could read — the sitemap test runs the generated document through this. It
// enforces the parts that actually break real sitemaps: unbalanced tags, a bare
// `&`, unquoted attributes and more than one root element.
//
// The parser is itself tested (see xml.test.ts) so that a green sitemap test
// cannot mean "the checker accepts everything".

export class XmlError extends Error {}

interface Token {
  readonly kind: "open" | "close" | "selfclose" | "text" | "decl" | "comment";
  readonly name: string;
}

const NAME = /^[A-Za-z_:][A-Za-z0-9._:-]*/u;
const ENTITY = /&(?:#[0-9]+|#x[0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);/gu;

function checkText(text: string): void {
  const withoutEntities = text.replace(ENTITY, "");
  if (withoutEntities.includes("&")) {
    throw new XmlError("Unescaped '&' in character data — it must be written &amp;");
  }
  if (withoutEntities.includes("<")) {
    throw new XmlError("Unescaped '<' in character data — it must be written &lt;");
  }
}

function checkAttributes(raw: string): void {
  let rest = raw.trim();
  while (rest.length > 0) {
    const nameMatch = NAME.exec(rest);
    if (nameMatch === null) throw new XmlError(`Malformed attribute near "${rest.slice(0, 24)}"`);
    rest = rest.slice(nameMatch[0].length).trimStart();
    if (!rest.startsWith("=")) throw new XmlError(`Attribute ${nameMatch[0]} has no value`);
    rest = rest.slice(1).trimStart();
    const quote = rest.charAt(0);
    if (quote !== '"' && quote !== "'") {
      throw new XmlError(`Attribute ${nameMatch[0]} value is not quoted`);
    }
    const end = rest.indexOf(quote, 1);
    if (end === -1) throw new XmlError(`Attribute ${nameMatch[0]} value is not closed`);
    checkText(rest.slice(1, end));
    rest = rest.slice(end + 1).trimStart();
  }
}

function tokenize(source: string): readonly Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < source.length) {
    const next = source.indexOf("<", index);
    if (next === -1) {
      checkText(source.slice(index));
      break;
    }
    if (next > index) {
      checkText(source.slice(index, next));
    }

    if (source.startsWith("<!--", next)) {
      const end = source.indexOf("-->", next);
      if (end === -1) throw new XmlError("Unterminated comment");
      tokens.push({ kind: "comment", name: "" });
      index = end + 3;
      continue;
    }
    if (source.startsWith("<?", next)) {
      const end = source.indexOf("?>", next);
      if (end === -1) throw new XmlError("Unterminated processing instruction");
      tokens.push({ kind: "decl", name: "" });
      index = end + 2;
      continue;
    }

    const end = source.indexOf(">", next);
    if (end === -1) throw new XmlError("Unterminated tag");
    const inner = source.slice(next + 1, end);
    if (inner.length === 0) throw new XmlError("Empty tag <>");

    if (inner.startsWith("/")) {
      const nameMatch = NAME.exec(inner.slice(1));
      if (nameMatch === null) throw new XmlError("Malformed closing tag");
      if (inner.slice(1 + nameMatch[0].length).trim().length > 0) {
        throw new XmlError("Closing tag carries attributes");
      }
      tokens.push({ kind: "close", name: nameMatch[0] });
    } else {
      const selfClosing = inner.endsWith("/");
      const body = selfClosing ? inner.slice(0, -1) : inner;
      const nameMatch = NAME.exec(body);
      if (nameMatch === null) throw new XmlError(`Malformed tag <${inner.slice(0, 24)}>`);
      checkAttributes(body.slice(nameMatch[0].length));
      tokens.push({ kind: selfClosing ? "selfclose" : "open", name: nameMatch[0] });
    }
    index = end + 1;
  }

  return tokens;
}

/** Throws XmlError when `source` is not well-formed XML. Returns the root name. */
export function parseXml(source: string): string {
  const tokens = tokenize(source);
  const stack: string[] = [];
  let root: string | null = null;
  let depth = 0;

  for (const token of tokens) {
    if (token.kind === "open") {
      if (depth === 0) {
        if (root !== null) throw new XmlError("More than one root element");
        root = token.name;
      }
      stack.push(token.name);
      depth += 1;
    } else if (token.kind === "selfclose") {
      if (depth === 0) {
        if (root !== null) throw new XmlError("More than one root element");
        root = token.name;
      }
    } else if (token.kind === "close") {
      const open = stack.pop();
      if (open === undefined) throw new XmlError(`Closing tag </${token.name}> with nothing open`);
      if (open !== token.name) {
        throw new XmlError(`Mismatched tags: <${open}> closed by </${token.name}>`);
      }
      depth -= 1;
    }
  }

  if (stack.length > 0) throw new XmlError(`Unclosed element <${stack[stack.length - 1] ?? "?"}>`);
  if (root === null) throw new XmlError("No root element");
  return root;
}
