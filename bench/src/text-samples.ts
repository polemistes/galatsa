// SPDX-License-Identifier: GPL-3.0-or-later

// The test set of texts for measuring and checking line breaks across browser
// engines (docs/adr/0032-same-text-everywhere.md): Norwegian, English and
// Greek, long words, lists, mixed styles, numbers and punctuation, laid out in
// all three bundled families, regular, bold and italic, at several widths.
// Pure data: used by the measuring page (text-layout.ts), the end-to-end
// tests (tests/e2e/text-engines.spec.ts) and the comparison (text-compare.ts).

/** One run of rich text, in the JSON form of a Y.Text delta. */
export interface SampleOp {
  readonly insert: string;
  readonly attributes?: { readonly [key: string]: string | boolean };
}

export interface TextSample {
  readonly id: string;
  readonly delta: readonly SampleOp[];
}

const B = { bold: true } as const;
const I = { italic: true } as const;

export const TEXT_SAMPLES: readonly TextSample[] = [
  {
    id: "norsk",
    delta: [
      {
        insert:
          "Bjørnstjerne Bjørnsons «Ja, vi elsker dette landet» ble skrevet 1859–1868. " +
          "Æ, Ø og Å står sist i alfabetet; søndag på Ålesund, tørrfisk og blåbærsyltetøy.\n",
      },
    ],
  },
  {
    id: "english",
    delta: [
      {
        insert:
          "The quick brown fox jumps over the lazy dog, while fifty-five officers fly " +
          "off to find the waffle office. Ligatures: fi, fl, ffi, ffl.\n",
      },
    ],
  },
  {
    id: "greek",
    delta: [
      {
        insert:
          "Η γρήγορη καφέ αλεπού πηδάει πάνω από τον τεμπέλη σκύλο. " +
          "Τόνοι και διαλυτικά: ά έ ή ί ό ύ ώ ϊ ϋ ΐ ΰ. ΑΘΗΝΑ, Θεσσαλονίκη.\n",
      },
    ],
  },
  {
    id: "long-words",
    delta: [
      {
        insert:
          "Arbeidsmiljøombudsmannsfullmektigstillingsbeskrivelse og " +
          "Donaudampfschifffahrtsgesellschaftskapitän, se " +
          "https://example.org/en/veldig/lang/adresse/uten/mellomrom?a=1&b=2\n",
      },
    ],
  },
  {
    id: "lists",
    delta: [
      { insert: "Dagsorden for møtet" },
      { insert: "\n" },
      { insert: "Velkommen og opprop av alle som er til stede" },
      { insert: "\n", attributes: { list: "bullet" } },
      { insert: "Godkjenning av innkalling og saksliste" },
      { insert: "\n", attributes: { list: "bullet" } },
      { insert: "Første punkt med en lang tekst som går over flere linjer" },
      { insert: "\n", attributes: { list: "ordered" } },
      { insert: "Andre punkt" },
      { insert: "\n", attributes: { list: "ordered" } },
      { insert: "Tredje punkt, med «sitat» og 25 %" },
      { insert: "\n", attributes: { list: "ordered" } },
    ],
  },
  {
    id: "mixed-styles",
    delta: [
      { insert: "Noe er " },
      { insert: "fet", attributes: B },
      { insert: ", noe er " },
      { insert: "kursiv", attributes: I },
      { insert: " og noe er " },
      { insert: "begge deler", attributes: { bold: true, italic: true } },
      { insert: "; ord som er del" },
      { insert: "vis fete", attributes: B },
      { insert: " og " },
      { insert: "farget", attributes: { color: "#c0392b" } },
      { insert: " tekst midt i en setning som går videre.\n" },
    ],
  },
  {
    id: "numbers",
    delta: [
      {
        insert:
          "Prisen var 1 234,50 kr (inkl. mva.) – 50 % – 3/4 – 2026-12-01 – " +
          "kl. 10.30–12.00 – e-post@eksempel.no – selv-hjelp, CD-ROM, T-skjorte.\n",
      },
    ],
  },
  {
    id: "spaces",
    delta: [
      {
        insert:
          "  To  mellomrom  mellom  ordene,   og tre her;    og fire.  \n" +
          "\n" +
          "Et avsnitt etter et tomt avsnitt.\n",
      },
    ],
  },
  {
    id: "title",
    delta: [{ insert: "Galatsa: presentasjoner på et uendelig lerret\n" }],
  },
  {
    id: "paragraphs",
    delta: [
      {
        insert:
          "Første avsnitt er kort.\n" +
          "Andre avsnitt er lengre og har nok tekst til at det må brytes over flere " +
          "linjer i de fleste boksene, også de brede.\n" +
          "Tredje.\n",
      },
    ],
  },
];

/** Families, as element types store them. */
export const SAMPLE_FAMILIES = ["sans", "serif", "mono"] as const;
/** Whole-text weights and slants: regular, bold, italic. */
export const SAMPLE_LOOKS = [
  { id: "regular", bold: false, italic: false },
  { id: "bold", bold: true, italic: false },
  { id: "italic", bold: false, italic: true },
] as const;
/**
 * Box widths in font sizes: from a narrow column (3) where long words must be
 * broken, through the width of new text (12, NEW_TEXT_WIDTH of the text
 * extension), to a wide title (30).
 */
export const SAMPLE_WIDTHS = [3, 6, 9, 12, 18, 30] as const;
/** Font size of the samples, in world units: body text's (it only scales). */
export const SAMPLE_FONT_SIZE = 24;

export interface SampleCase {
  readonly key: string;
  readonly sample: TextSample;
  readonly family: (typeof SAMPLE_FAMILIES)[number];
  readonly bold: boolean;
  readonly italic: boolean;
  /** Box width in world units. */
  readonly width: number;
}

/** Every sample in every family, look and width. */
export function sampleCases(): SampleCase[] {
  const out: SampleCase[] = [];
  for (const sample of TEXT_SAMPLES)
    for (const family of SAMPLE_FAMILIES)
      for (const look of SAMPLE_LOOKS)
        for (const em of SAMPLE_WIDTHS)
          out.push({
            key: `${sample.id}/${family}/${look.id}/${em}`,
            sample,
            family,
            bold: look.bold,
            italic: look.italic,
            width: em * SAMPLE_FONT_SIZE,
          });
  return out;
}
