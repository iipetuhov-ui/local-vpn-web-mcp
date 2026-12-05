import * as cheerio from "cheerio";

export interface ExtractedPage {
  title: string;
  description?: string;
  text: string;
  links: Array<{ text: string; url: string }>;
}

export function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[\t\f\v ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function truncateText(value: string, maximum: number): { text: string; truncated: boolean } {
  if (value.length <= maximum) return { text: value, truncated: false };
  return {
    text: `${value.slice(0, maximum)}\n\n[Output truncated at ${maximum} characters]`,
    truncated: true,
  };
}

export function extractPage(html: string, baseUrl: string, maxLinks = 30): ExtractedPage {
  const $ = cheerio.load(html);
  $("script, style, noscript, template, svg").remove();
  $("br, p, div, article, section, header, footer, li, tr, h1, h2, h3, h4, h5, h6").append("\n");

  const title = normalizeText($("title").first().text());
  const description = $('meta[name="description"]').attr("content")?.trim() || undefined;
  const body = $("body");
  const text = normalizeText(body.length > 0 ? body.text() : $.root().text());

  const links: Array<{ text: string; url: string }> = [];
  const seen = new Set<string>();
  $("a[href]").each((_index, element) => {
    if (links.length >= maxLinks) return false;
    try {
      const url = new URL($(element).attr("href") || "", baseUrl);
      if (!["http:", "https:"].includes(url.protocol) || seen.has(url.toString())) return;
      seen.add(url.toString());
      links.push({ text: normalizeText($(element).text()).slice(0, 300), url: url.toString() });
    } catch {
      // Ignore malformed links in the source document.
    }
  });

  return { title, description, text, links };
}

export function decodeBody(bytes: Uint8Array, contentType: string): string {
  const match = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType);
  const charset = match?.[1]?.toLowerCase() || "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function isTextualContent(contentType: string): boolean {
  const type = contentType.toLowerCase();
  return (
    type.startsWith("text/") ||
    /(?:json|xml|javascript|x-www-form-urlencoded|yaml|csv|svg)/.test(type) ||
    type === ""
  );
}
