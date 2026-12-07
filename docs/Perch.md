# Perch (Owl 2.x)

Perch is the new name for X-Ray. It answers "who or what is this, and where else does the book
mention it?" without leaving the page. X-Ray shipped in 1.6.1 (PR #11) and was removed in 1.8.4
(PR #19). This document is the spec and architecture to rebuild it as Perch in Owl 2.x, once 1.x is
polished. It replaces `docs/xray-rebuild-spec.md`.

The last commit with the full X-Ray implementation is **`23927ca`** (Owl 1.8.3 on `main`).
`git show 23927ca:<path>` recovers any file in §9.

## 0. As built in 2.6 (pranjal's design, 2026-12-05)

2.6 ships Perch with pranjal's design, which replaces parts of this spec. Where the sections
below disagree, this one wins.

- **Entry point: the Owl button** (`PerchIcon`) left of ✂ in the top bar. It opens the lookup drawer
  on a `perch` root view, "On this page" (`PerchList`): the page's people, places, organisations and
  terms with kind dots. A tap pushes a normal Wikipedia lookup; Back returns to the list. The page's
  other names rank disambiguation candidates (the view's `terms`). No row of chips in lookup cards.
- **No pdf.js in the worker.** `perchWorker.ts` is text in, names out (compromise + `capitalisedTerms`);
  the reader hands it text through `ReaderHandle.getPageText(n)`, so Classic PDF, Spread PDF and EPUB
  work the same and no second copy of the PDF is held (M10). The old X-Ray worker already worked
  this way; §3.1 and §4 below describe a design that was never built.
- **Whole book: after the first Owl tap** in a book (not on open), `startIndexing` reads every page
  with `getPageText(n, { idle: true })`: Classic uses the render queue's idle slot (waits out every
  scroll, fling and pinch, Learnings 1); Spread reads raw pdf.js text (never a page layout); an EPUB
  reads its blocks from memory. 10 pages a batch, a 30 ms breath between pages, checkpoint each
  batch, resumes next time. An EPUB's record carries its page cut (`flow`): another cut starts over.
- **In this book**: one line above any lookup of an indexed name once the index is loaded
  ("p. 3 · 4 pages", "so far" while reading); it opens the first mention and a pill per page. A pill
  closes the drawer and jumps with `jumpTo`, so the existing back chip is the return chip.
- **Store: IndexedDB v6** (`perch`, keyPath `bookId`); v5 is `thumbs` (1.9.1). Deleted with its book in
  `deleteBook`'s one transaction.
- **Search on Google** is under every result now (article, choices, section, not found) and under a
  failed lookup (not offline). It still goes to Safari from the Home Screen app, not the in-app sheet
  (Learnings 35: coming back from that sheet froze Owl).
- Nothing of Perch loads before the first tap: worker, compromise, `PerchList`, `InThisBook`, client
  and indexer are all dynamic imports (`tests/e2e/perch-2.6.spec.ts` checks it).

## 0.1 2.6.1 (pranjal: "page-only is quite limiting")

- **In this chapter**, not on this page: the chapter's names from its first page to the one being
  read (nothing ahead, so no spoilers), at most 40 pages, read text-only (`getPageText(n, { plain:
true })`: Spread doesn't lay pages out). The chapter is the outline's chapter level (or an EPUB's
  document); without chapters, "Around this page" = the 10 pages up to this one.
- **Sections** instead of one long list: People, Places, Organisations, Events, Terms, each up to 6
  chips (most pages first, then most mentions), "+N" for the rest. Events are a new kind (wars,
  conferences, launches, IPOs, scandals, "-gate").
- **One person, one name**: a lone surname or first name joins the full name it stands for, the
  chapter's most mentioned one, else the title's or author's ("Musk" → Elon Musk in Isaacson's
  book; the Musk tap used to open the scent). "His brother Kimbal", "Kimbal said" make a person.
  Names the book is known to use count at a sentence's start too ("Musk founded…").
- **Lookups in context**: a Perch tap ranks choices by the chapter's other names plus the book's
  title and author, and an article that is neither the right kind nor mentions any of those
  gives way to Wikipedia's own matches as choices (`lookupInContext`, not cached; a typed search
  still finds the article).
- **In this book** counts a full name's lone surname and first name pages too. The index is read
  again (`PERCH_V` 2); the store's shape is unchanged (no IDB version change).

## 0.2 2.7.6.3 "So far" (pranjal: readers of dense prose forget how a chapter began)

- **So far**, at the top of the Perch list: the chapter's key sentences from its first page to the
  page _before_ the one being read, in order, each with its page number; a tap closes the drawer and
  goes there (the back chip returns). Nothing on or after the current page is read into it, so no
  spoilers; on a chapter's first page there is no So far.
- **On device, extractive** (pranjal chose it over a Claude-written recap, 2026-12-07): the author's own
  sentences, never invented; offline, private, no key. `features/perch/recap.ts`, run in the Perch
  worker with the chapter's names in the same `chapter` request (one round trip). Sentences across a
  page break belong to the page they start on; dialogue, half-quotations, questions, captions and
  fragments drop out. Score = TextRank over TF-IDF overlap + the chapter's recurring names (a full
  name also as its surname) + a name's first appearance + introductions ("The engineer was Tomas
  Reyne") + happening verbs; a sentence that leans on the one before ("This meant…", "The cost he
  gave…") scores lower. One moment per equal stretch of the chapter so far (one per page read, 2–9),
  a near-duplicate gives way to the stretch's next best. Long moments are cut at a clause with "…".
- Book face at Spread's weight 340 (device Sans at 400 with Settings > Font Sans), on a hairline thread
  with accent dots, rising in one after another.
- **2.7.6.31 (pranjal):** a dropdown. The first two moments show; the rest fold under "+N" and a
  chevron (`So far dropdown`) and unfold to their height on the iOS curve, rising in one by one.
- ~75 ms for a 38-page chapter in Node; iPhone untested. Test `tests/e2e/recap-2.7.6.3.spec.ts`,
  fixture `fixtures/make-recap.py`.

## 1. What stays in Owl 1.x (the lookup part)

Only the part of X-Ray that made **lookups** better is kept, and it needs no index, worker or setting:

| Kept                     | Where                                                                                      | What it does                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page text                | `ReaderHandle.getPageText(page)` → `pageTextFromItems()` in `src/lib/terms.ts`             | pdf.js `getTextContent()` items joined with spaces, `hasEOL` → newline, line-end hyphens between lowercase letters joined. Read once, on a lookup tap                   |
| Names near the selection | `nearbyTerms()` in `src/lib/terms.ts` (with `proseText`, `capitalisedTerms`, `isStopWord`) | Up to 2 capitalised names closest to the selected words on their page, then the most frequent                                                                           |
| Context chips            | `LookupDrawer.tsx`                                                                         | `+ {book context}` and those names, one tap each to refine the search                                                                                                   |
| Sense ranking            | `rankCandidates()` / `scoreCandidate()` in `src/services/wikipedia.ts`                     | Disambiguation candidates are ordered by how many of the nearby names they mention (multi-word names count triple), at display time, so one cached list fits every page |

Everything else in this document is **not in 1.x**. As of this PR there is no X-Ray or Perch code left:
no worker, no `compromise`, no Vite worker config, no setting, no IndexedDB store. The one trace is the
IndexedDB v4 upgrade in `src/db/libraryDb.ts`, which deletes the old `bookIndex` store from installs
that still have it. Keep that deletion; don't reuse the name.

## 2. What Perch does

1. **On this page.** From the lookup drawer, a list of the people, places, organisations and coined
   terms on the current page, most mentioned first, each with a coloured kind dot (person sky, place
   emerald, organisation violet, term amber). Tapping one runs a normal lookup pushed on top of the list,
   so Back returns to it.
2. **In this book.** Inside any lookup of an indexed term, one line above the Wikipedia card:
   "p. 3 · 4 pages". Tapping it expands to the first-mention sentence and a pill per page (first 24,
   then "+N more"). A pill closes the drawer and jumps there.
3. **Return.** After a jump, a small "p. N" chip takes the reader back, then disappears.
4. **Better lookups.** The page's entity labels (instead of only the 2 nearby names) rank
   disambiguation candidates.

## 3. Design rules (from what went wrong with X-Ray)

X-Ray was removed because it competed with reading and had too much UI. Perch must follow
[Learnings.md](Learnings.md) rules 1, 5 and 12:

1. **Zero main-thread work while reading.** X-Ray read page text on the main thread through the reader's
   idle queue, which paused for scrolling but not for pinch. Perch opens **its own pdf.js document inside
   a worker** (pdf.js runs `getTextContent()` without a canvas) from the stored `ArrayBuffer`, so the
   reader's queue and main thread are never touched. If a worker-side pdf.js proves impractical on iOS,
   extract all text once at import, in idle slices, and store it.
2. **One entry point, no settings, no descriptions.** No top-bar button, no Off / Page / Book control,
   no progress bar, no "Indexed 120 / 340 pages". The book is indexed silently in the background on
   first open (or at import). Perch shows up only inside the existing lookup drawer.
3. **Nothing loads until it's needed.** All Perch code (worker, tagger, UI) is a dynamic `import()`.
   A test checks no Perch resource loads during plain reading.
4. **Pause for every gesture.** The worker gets a `pause` / `resume` message from the reader's
   `RenderScheduler` (`scrolling` or `held`), so even its CPU use yields to a fling or pinch on a
   low-power iPhone.

## 4. Architecture

```
            (first open of a book, idle, not during gestures)
ReaderShell ── import('features/perch/client') ── postMessage ──▶ workers/perchWorker.ts
                                                                   │  pdf.js (no canvas): getTextContent
                                                                   │  proseText → tagger → entities
                                                                   ▼
                                                    IndexedDB `perch` store (checkpoint per 10 pages)
LookupDrawer ── lazy PerchList / PerchLine ── findEntity(record, query) over the loaded record
```

- Worker: `new Worker(new URL('../../workers/perchWorker.ts', import.meta.url), { type: 'module', name: 'perch' })`
  and Vite `worker: { format: 'es' }` (removed from `vite.config.ts` in this PR; add it back with the worker).
- One worker, created lazily. Requests and responses matched by an incrementing `id`. On `onerror`,
  reject every pending request and terminate; recreate on next use.
- Messages:
  - `{ id, type: 'open', data: ArrayBuffer }` → `{ id, type: 'ready', numPages }`
  - `{ id, type: 'page', page }` → `{ id, type: 'page', entities: ExtractedEntity[] }`
  - `{ id, type: 'index', from, to }` → `{ id, type: 'batch', pages: [{ page, entities }] }` (one per 10 pages)
  - `{ type: 'pause' }`, `{ type: 'resume' }`
  - any failure → `{ id, type: 'error', message }`
- The worker owns the text; the main thread receives entities only.

## 5. Extraction algorithm (worker)

Input: one page's text. Output: `ExtractedEntity { key, label, kind, count, sentence }`, sorted by count
desc, then kind rank (person < place < org < term), then label.

1. `proseText(text)` (in `src/lib/terms.ts`): drop blank lines, page numbers (≤8 chars of digits, dashes,
   dots or roman numerals), ALL-CAPS running headers (≥4 letters, ≤8 words). A short line (≤6 words,
   capitalised, no closing punctuation) is a heading and gets a full stop so it doesn't run into the
   next sentence.
2. Tag with [compromise](https://github.com/spencermountain/compromise) 14.19 (rule-based, ~200 kB, no
   model), or a lighter tagger if one does as well: `doc.people()`, `doc.places()`,
   `doc.organizations()` → `out('array')`. Clean each label (strip possessive `'s`, leading/trailing
   non-letters, collapse spaces); keep it if length > 1, it starts uppercase and isn't a stop word. First
   kind wins per lowercase key.
3. Heuristic candidates: `capitalisedTerms(text)` (in `terms.ts`): runs of capitalised words, acronyms
   (`\p{Lu}{2,}\d*`) and CamelCase, with joiners `of de von van da la the` inside a run ("Bank of
   England") but not "and"; stop words trimmed from both ends; a single plain capitalised word at a
   sentence start doesn't count (acronyms and CamelCase do). Count per lowercase key.
4. Kind for each heuristic term: the tagged kind for the same key; else, if a tagged key overlaps it
   (substring either way), prefer place, then org, then person ("Santa Clara" picks up compromise's
   "Santa" → place); else `term`. Drop keys starting with a digit.
5. Tagged entities the heuristic missed: added if no heuristic key contains them, counted by substring
   occurrences in the lowercased text, label from the first occurrence's casing.
6. `sentence`: the first sentence containing the label (flatten newlines, split with
   `[^.!?]+(?:[.!?]+["'”’)\]]*|$)`), cut to 277 chars + "…" past 280. (The `sentences()` helper was
   deleted from `terms.ts` in 1.8.4; recover it from `23927ca`.)
7. On this page shows the top 40 as `{ label, kind, count }`.

Stop words (`isStopWord` in `terms.ts`): articles, pronouns, conjunctions, common sentence starters,
book furniture (chapter, page, part, section, figure, table, contents, index, introduction, preface,
appendix, notes, acknowledg(e)ments, prologue, epilogue), titles (mr mrs ms dr st), month and day names.

Known gaps to fix in Perch: a name that only ever starts a sentence ("Sega paid…") is missed unless the
tagger knows it; lowercase jargon ("underfill") isn't captured.

## 6. Whole-book index

```ts
type EntityKind = 'person' | 'place' | 'org' | 'term';
interface BookEntity {
  label: string;
  kind: EntityKind;
  pages: number[];
  firstPage: number;
  firstSentence: string;
}
interface PerchRecord {
  bookId: string;
  indexedPages: number;
  totalPages: number;
  entities: Record<string, BookEntity>; // key = lowercased label
  updatedAt: number;
}
```

- **Store:** a new IndexedDB store `perch` (keyPath `bookId`) in a new version (v6; v5 is `thumbs`). Never reuse
  `bookIndex`. Upgrades only add or delete stores; `books`, `files`, `lookupCache` and `clips` are never
  touched.
- **Indexing** (`startIndexing({ bookId, data, onBatch }) → stop()`): load the saved record; start over if
  `totalPages` changed; 10 pages a batch in the worker; merge, prune, `put`, then the next batch. Resumes
  after a reload from `indexedPages`.
  - Merge: new key → `{ label, kind, pages: [page], firstPage: page, firstSentence }`; existing → append
    the page if not already last; upgrade kind from `term` to a tagged kind.
  - Prune: past 6000 keys, drop `term` entries seen on only one page.
  - Stop flag checked between every await. Errors are swallowed; the last checkpoint stands.
- **Lookup:** `findEntity(record, query)` = `entities[q]` or `entities[q without trailing 's]`, with `q`
  lowercased and trimmed.
- **Delete:** a book's `perch` row is deleted in the same transaction as its `books`, `files` and `clips`
  rows (`deleteBook` in `libraryDb.ts`).
- The record is loaded only when the lookup drawer opens, not on every book open (X-Ray loaded it on
  every open even with whole-book off).

Fixture-scale numbers from X-Ray (Chromium emulation): ~70 ms from tap to the On This Page list including
the drawer; the 12-page `chronicle.pdf` indexed in well under 20 s.

## 7. UI

- **Entry point:** the drawer opens only from a selection in 1.x, and Perch keeps it that way. Its
  "On this page" list is one collapsed row of chips at the bottom of every lookup card. If a way in
  without a selection is wanted later, it replaces this row rather than adding a second entry point.
  Confirm with the user before building.
- **In this book line:** one line above the Wikipedia card, "p. N · K pages", expands on tap.
- **Return chip:** "p. N" under the status bar while the drawer is closed, after a jump; moves down
  50 px when the chrome shows; clears after use or on the next page turn.
- **Icon:** SF Symbols look, iOS-native (a perched bird or `text.magnifyingglass`).
- Kind dots: person sky, place emerald, organisation violet, term amber. No legend.
- No text beyond labels, counts and page numbers.

## 8. Tests to bring back

From `tests/e2e/xray.spec.ts` at `23927ca`, renamed for Perch:

- On this page lists Jensen Huang (person), Nvidia, Santa Clara, and no "Chapter".
- Tapping an entity looks it up; Back returns to the list.
- No Perch resource loads before first use.
- The index resumes across a reload.
- Bumpgate: "First mentioned on p. 3", quotes "later dubbed Bumpgate", "Mentioned on 4 pages", jumps to
  p. 7 and returns to p. 4.
- The index is deleted with its book.
- New: **no long task over 50 ms on the main thread while indexing during a fling and a pinch**
  (CDP 4× throttle, the 300-page `atlas.pdf`).
- New: the `perch` store is added without touching the other stores (roll a v4 DB forward).

Real iPhone: index a 300+ page book while flinging and pinching, and it stays at full frame rate.

## 9. Recovering the X-Ray code

Files removed in 1.8.4, all recoverable with `git show 23927ca:<path>`:

- `src/features/xray/client.ts` (worker client), `find.ts` (`findEntity`), `indexer.ts` (checkpointed indexer)
- `src/workers/xrayWorker.ts` (extraction)
- `tests/e2e/xray.spec.ts` (its lookup tests now live in `tests/e2e/lookup-search.spec.ts`)
- The X-Ray parts of `ReaderShell.tsx`, `LookupDrawer.tsx` (`XrayList`, `InThisBook`),
  `SettingsPanel.tsx`, `icons.tsx` (`XrayIcon`, `ReturnIcon`), `types/index.ts` (`EntityKind`,
  `PageEntity`, `BookEntity`, `BookIndexRecord`, `xrayWholeBook`), `libraryDb.ts` (`getBookIndex`,
  `putBookIndex`, `deleteBookIndex`), `settings.ts` (`xray`), `terms.ts` (`sentences`), the `idle` option
  of `getPageText`, and the `compromise` dependency.

Removed in this PR (the last X-Ray remnant): `worker: { format: 'es' }` in `vite.config.ts`.

## 10. Rebuild checklist

- [x] Agree the entry point and icon with the user (§0: the Owl button).
- [x] Worker takes text from the reader, no pdf.js inside (§0, replaces §3.1).
- [x] Paused for gestures: Classic reads in the scheduler's idle slot; Spread reads text only, with breaths (§0).
- [x] `perch` store in IDB v6; row deleted with its book (§6).
- [x] Tagger only inside the worker chunk; nothing loads before first use (§3.3).
- [x] Entity labels feed `rankCandidates` when the drawer has them (§2.4).
- [ ] Tests in §8 pass; real-iPhone fling and pinch at full frame rate.
