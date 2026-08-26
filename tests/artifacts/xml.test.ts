// The XML checker's own tests. Without these, "the sitemap parses" would only
// prove that the checker never says no.
import { describe, expect, it } from "vitest";
import { XmlError, parseXml } from "./xml";

describe("the XML well-formedness checker", () => {
  it("accepts a minimal valid document and reports its root", () => {
    expect(parseXml('<?xml version="1.0"?><a><b/></a>')).toBe("a");
  });

  it("rejects mismatched tags", () => {
    expect(() => parseXml("<a><b></a></b>")).toThrow(XmlError);
  });

  it("rejects an unclosed element", () => {
    expect(() => parseXml("<a><b></b>")).toThrow(XmlError);
  });

  it("rejects a bare ampersand in text", () => {
    expect(() => parseXml("<a>tom & jerry</a>")).toThrow(XmlError);
  });

  it("accepts an escaped ampersand", () => {
    expect(parseXml("<a>tom &amp; jerry</a>")).toBe("a");
  });

  it("rejects a bare ampersand inside an attribute", () => {
    expect(() => parseXml('<a href="/x?a=1&b=2"/>')).toThrow(XmlError);
  });

  it("rejects an unquoted attribute value", () => {
    expect(() => parseXml("<a href=/x></a>")).toThrow(XmlError);
  });

  it("rejects two root elements", () => {
    expect(() => parseXml("<a/><b/>")).toThrow(XmlError);
  });

  it("ignores comments and declarations", () => {
    expect(parseXml('<?xml version="1.0"?><!-- hi --><a/>')).toBe("a");
  });
});
