// BibTeX for international papers.
// Official metadata (src/data/doi-meta.json, looked up by DOI) is used when available;
// otherwise the entry is built from the fields in publications.yaml.

const STOP = new Set(["a", "an", "the", "on", "of", "for", "in", "and", "to", "with", "by"]);
// Surnames of more than one word, for papers without official metadata ("Given Family" order)
const FAMILY = ["Ottakam Thotiyl"];

const plain = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const escape = (s) => String(s).replace(/([&%#_$])/g, "\\$1");
const pages = (s) => String(s).replace(/\s*[-\u2010-\u2015]+\s*/g, "--");

/** Keep acronyms and formulas (PVC, TiB2, 3D) from being lower-cased by bibliography styles. */
const title = (s) =>
  escape(s)
    .split(/(\s+|(?<=[-/@–])|(?=[@/]))/)
    .map((w) => (/[A-Za-z0-9].*[A-Z]/.test(w) ? w.replace(/^([("'“]*)(.*?)([)"'”:;,.]*)$/, "$1{$2}$3") : w))
    .join("");

/** "Dong-Soo Choi*, and Sang-Youn Kim†" -> [["Choi", "Dong-Soo"], ["Kim", "Sang-Youn"]] */
export function splitAuthors(text) {
  return text
    .replace(/[*†‡]/g, "")
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+/)
    .map((a) => a.trim())
    .filter(Boolean)
    .map((a) => {
      const fam = FAMILY.find((f) => a.endsWith(" " + f)) ?? a.split(/\s+/).pop();
      return [fam, a.slice(0, a.length - fam.length).trim()];
    });
}

/** "Journal, Vol. 6, No. 21, 11199-11211, 2023" -> { name, volume, number, pages } */
export function parseVenue(text) {
  const name = text.split(/,\s*(?=Vol\.|No\.|pp\.|DOI|(?:[A-Z][a-z]{2}\.\s*)?\d{4}\s*$)/)[0].trim();
  const rest = text.slice(name.length);
  return {
    name,
    volume: rest.match(/Vol\.\s*(\w+)/)?.[1],
    number: rest.match(/No\.\s*(\w+)/)?.[1],
    pages: rest.match(/pp\.\s*(\d+\s*-\s*\d+)/)?.[1] ?? rest.match(/,\s*(\d+-\d+|\d{4,})(?=,)/)?.[1],
  };
}

export const hasBibtex = (p) => !/domestic/.test(p.type);

export function bibtex(p, meta) {
  const v = parseVenue(p.venue);
  const m = meta?.[p.doi?.toLowerCase()];
  const conf = p.type === "conference";
  const authors = m?.authors ?? splitAuthors(p.authors);
  const year = m?.year ?? p.year;
  const word = p.title.split(/[\s\-–/:]+/).map(plain).find((w) => w && !STOP.has(w)) ?? "";
  const fields = [
    ["title", title(p.title)],
    ["author", authors.map(([f, g]) => escape(g ? `${f}, ${g}` : f)).join(" and ")],
    [conf ? "booktitle" : "journal", escape(m?.container ?? v.name)],
    ["series", m?.series && escape(m.series)],
    ["volume", m ? m.volume : v.volume],
    ["number", m ? m.number : v.number],
    ["pages", (m ? m.pages : v.pages) && pages(m ? m.pages : v.pages)],
    ["year", year],
    ["publisher", conf && m?.publisher ? escape(m.publisher) : undefined],
    ["doi", p.doi],
  ].filter(([, x]) => x !== undefined && x !== null && x !== "");
  const w = Math.max(...fields.map(([k]) => k.length));
  return `@${conf ? "inproceedings" : "article"}{${plain(authors[0][0])}${year ?? ""}${word},\n${fields
    .map(([k, x]) => `  ${k.padEnd(w)} = {${x}}`)
    .join(",\n")}\n}`;
}
