# 0066 The file format in parts, and zip64

- Status: proposed
- Date: 2026-12-09
- Code: in `packages/format`: the archive written as a plan, one parser for bytes and for sources, zip64 (`zip.ts`: `planZip`, `writeZip`, `openZip`, `openZipFrom`, `bytesSource`); the file planned and read from a source (`file.ts`: `planGalatsaFile`, `writeGalatsaFile`, `assemblePlan`, `readGalatsaFileFrom`; `parts.ts`: `readPartsFrom`, `locateAssets`); in `packages/storage`: the texts of two notices; a job started by hand in `.github/workflows/check.yml`.
- Tests: `packages/format/src/zip64.test.ts`, `packages/format/src/same-bytes.test.ts` (with `writer-before-zip64.fixture.ts`), `bench/src/zip64-check.ts`; see [0001](0001-document-model-and-file-format.md) section 15.

## Context

Part 2 of F3-09c (large files; [0065](0065-assets-as-blobs.md) is part 1). Saving a presentation built the whole file in one buffer, and opening read the whole file into one; and a file ended at 4 GiB, which zip without zip64 cannot pass. The users asked for zip64 (D17), and that a file under 4 GiB is written byte for byte as before (the package's rule 6). This part changes only the format's code; saving and opening through it is part 3.

## Decision

**The writer gives a plan.** `planGalatsaFile` gives the parts of the file in order: bytes it made (the archive's headers and directory, `mimetype`, `manifest.json`, `document.json`, `ydoc.bin`, the reduced versions, the thumbnail), each run of them between two assets as one buffer, and the assets by id, size and CRC-32 (`FilePart`). It never sees an asset's bytes; the asset source gives it only the facts (part 1 keeps them beside each asset in the store). `writeGalatsaFile` stays, as the planner with each asset's facts worked out from its bytes and the plan put together in one buffer (`assemblePlan`): one writer, not two. It gives the same bytes as the writer before (`same-bytes.test.ts` compares it with that writer, kept verbatim).

**The reader reads from a source.** A `RandomAccessSource` is a size and `read(start, end)`; `bytesSource` makes one of bytes in memory. One parser (a generator that asks for ranges) runs on bytes (`openZip`, as before) and on a source (`openZipFrom`), so the two cannot read a file differently. From a source, small reads are served from blocks of 64 KiB, two of them, one for the directory and one for the local headers it points to: a directory of Galatsa's own names (about 124 bytes an entry) costs a read per ~500 entries, not two per entry. A presentation of 5 GiB is opened in under ten reads in the tests. Errors of the source pass through as they are; everything else the parser finds is a `FileFormatError`.

`readGalatsaFileFrom` reads and checks the directory, the headers and the small entries as `readGalatsaFile` does, and gives each stored asset as its place in the file, its size and its CRC-32, unread (`AssetInFile`, kind `range`). Whoever copies it into the store reads it in pieces and checks it against its id and CRC-32 (rule 8), and treats one that fails as damaged. An asset another tool compressed has to be inflated and comes as bytes (kind `bytes`, not yet checked against its id).

**Zip64 where needed, in one form.** The form, and what a reader refuses, are in [0001](0001-document-model-and-file-format.md) section 9.1. In short: only the values that do not fit, in the zip64 field of the standard's order, with 0xFFFFFFFF or 0xFFFF in the old fields; both sizes in the local header when either needs it ([APPNOTE 6.3.10](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT) section 4.5.3); the zip64 end record and its locator only when the count, the directory's size or its offset does not fit, without extensible data; versions 4.5 on what uses zip64 (APPNOTE 4.4.3.2). The thresholds are 0xFFFFFFFF and 0xFFFF, the old fields' own markers (APPNOTE 4.4.1.4, 4.4.8, 4.4.16, 4.4.21–4.4.24). Tests lower them (`limits.zip64`), so that every zip64 record is tried with files of a few kilobytes; a writer and a reader must then use the same.

Checked: Info-ZIP's [UnZip](https://infozip.sourceforge.net/UnZip.html) 6.0 (`unzip -t`) and [7-Zip](https://www.7-zip.org/) (`7z t`) read a file of 4 299 163 756 bytes with an asset of 4 298 113 024 bytes and one after it, an archive of 65 545 entries, and a small file with every zip64 field, and our reader reads them with every asset right by its id and CRC-32: locally (Arch Linux, UnZip 6.0-23, 7-Zip 26.06) and in GitHub (Ubuntu 26.04, UnZip 6.0-29ubuntu1, 7-Zip 26.00; `check` run 48310727555, started with `zip64`).

**No new format version.** Readers before zip64 look for the zip64 end locator first and refuse the file as needing a newer version; every zip64 file the writer makes has it (an entry past 4 GiB puts the directory past 4 GiB too).

**No limit on a file's size.** The writer's `too-large` for the whole file and its message about keeping media next to the presentation are gone. What remains: `document.json` and `ydoc.bin` at most 256 MiB each (they are read into memory), and at most 2^18 = 262 144 entries (`MAX_ZIP_ENTRIES`; the reason is in 0001 section 9.7). JavaScript numbers are exact up to 2^53 − 1 (9 PB); a 64-bit value above that is damage.

## Choices about the users' behaviour (Claude's)

- **A file is never refused for its size.** One over 4 GiB is written with zip64. Telling the user that a USB stick formatted as FAT32 will not take it is part 3's.
- **A file with too many entries** is first written without the reduced versions of its images (the notice says it would have had too many parts with them), and only then refused; the notice no longer points to keeping media next to the presentation.
- **Zip64 in another form is "damaged"**, not "needs a newer version": a Galatsa file that another program has rewritten with zip64 of its own does not open. Before, every zip64 file was "needs a newer version", which would now be untrue. Except where the manifest, at its fixed place right after `mimetype`, asks for a newer reader: then the answer is "needs a newer version", so that a later version can change the archive's form without every released reader calling its files damaged ([0001](0001-document-model-and-file-format.md) section 9.4; added after the review of parts 1–3).

## Deviations from the order

The users said on 2026-12-09 not to stop and ask (A33); these were chosen without them.

- **The test of 200 damaged files** did not exist; it is new, in `zip64.test.ts`, half of its files zip64, with damage aimed at the end records among the rest.
- **The test of a real file over 4 GiB** is a job of `check.yml`, started by hand with `zip64`, not a workflow of its own: GitHub starts a workflow by hand only if it exists on the default branch.
- **`packages/storage`**: only the texts of `save-too-large` and `save-without-previews`, in both languages.
- **An archive under 4 GiB with 65 535 entries or more** was refused before and is now written with zip64. It is the one file under 4 GiB that is not as before, and none could be written before.

## Known limitations

- **Read from a source, the reduced versions and the thumbnail are read into memory**, as are `document.json` and `ydoc.bin`. They are small one by one, but a file with thousands of images carries many; they could be located like assets.
- **The plan holds `document.json` and `ydoc.bin` deflated**, and the reduced versions, in memory while the file is written.
- **A located asset is checked by nobody until it is copied**: part 3 must check it (rule 8), or a damaged asset would be taken as good.
- **The reader does not check the version fields**, before zip64 as now; they decide nothing about what the file holds.
- **Archives from other programs** (`openForeignZip`, Office files) still refuse zip64.
- **The bundle sizes** of 0001 section 9.8 were not measured again.

## Alternatives considered

- **Zip64 for every file**, or a zip64 field on every entry of a file that needs it: simpler to write, but every file would change (rule 6), and versions before zip64 could not tell.
- **Accepting any zip64 another program writes** (fields present though they fit, other extra fields, extensible data): more than one way to read the same bytes, which section 9.1 forbids.
- **A second reader for sources**, beside the one for bytes: two parsers that could come to differ. The generator lets one parser serve both.
- **Previews located like assets**: less memory when opening, but the store takes previews as bytes and checks them by their CRC-32 only through the archive; left for part 3.
