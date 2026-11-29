# Function audit (Owl 1.8.4, executed in 1.8.5)

Status: section 10 records what 1.8.5 did with it.

An MIT Axiomatic Design audit of Owl: the functional requirements (FRs), the design parameters (DPs) that
satisfy them, the design matrix between the two, whether that matrix is lower triangular, and what to
delete or change. Design rule: Musk's five steps (question every requirement, delete, simplify,
accelerate, automate), in that order.

Code base at the start of this audit: 8,611 lines in `src/` (PdfReader.tsx alone 1,460), 1,919 lines of
e2e tests, 94 kB gzip entry chunk.

## 1. Method, in short

Axiomatic Design (Suh, MIT) writes a design as {FR} = [A]{DP}, where A<sub>ij</sub> = X when DP<sub>j</sub>
affects FR<sub>i</sub>.

- **Independence axiom:** keep the FRs independent. A **diagonal** matrix is _uncoupled_ (each DP touches
  one FR). A **lower-triangular** matrix is _decoupled_: still fine, as long as the DPs are set in order
  (top to bottom). Anything else is **coupled**: changing one DP to fix one FR breaks another, and no
  order of adjustment converges.
- **Information axiom:** of the designs that satisfy the independence axiom, the one with the least
  information content wins. In practice: fewer DPs, fewer options, fewer code paths. This is where
  Musk's "delete" comes in.
- **Test for coupling:** a pair FR<sub>i</sub> ↔ FR<sub>j</sub> is irreducibly coupled when DP<sub>j</sub>
  affects FR<sub>i</sub> _and_ DP<sub>i</sub> affects FR<sub>j</sub>. No reordering of rows and columns can
  make such a matrix triangular.

In the matrices below **X** is a strong dependence and **x** a weak one; the diagonal is in bold.
An X above the diagonal that survives reordering is a coupling (marked ⚠).

## 2. Customer needs and constraints

- **CN1** Read PDF books on an iPhone, in portrait and landscape, as smoothly as a native reader.
- **CN2** Understand a name or term without leaving the page.
- **CN3** Share a passage as an image, PDF or text.
- **CN4** Work offline, keep everything on the device.

Constraints: Home Screen PWA on iOS WebKit (see [Learnings.md](Learnings.md) §2), no backend, pdf.js
renders on the main thread, 120 Hz target, design rule "delete everything unnecessary".

## 3. FR / DP hierarchy

### Level 0

|     | FR                                                                     | DP          |
| --- | ---------------------------------------------------------------------- | ----------- |
| 0   | Let a reader on an iPhone read a PDF, understand it, and share from it | The Owl PWA |

### Level 1

|     | FR                                                | DP                    | Code                                                                                                                                | Lines  |
| --- | ------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Keep books on the device                          | Library store         | `db/libraryDb.ts` (books, files), `services/importBook.ts`, `LibraryView.tsx`, `StorageSheet.tsx`                                   | 600    |
| 2   | Paint pages legibly                               | Page painter          | `PdfReader.tsx` (`drawPage`, `PdfPage`, fit zoom, pinch), `lib/tint.ts`, `lib/pageImages.ts`                                        | ~1,100 |
| 3   | Move through the book smoothly and keep the place | Scroll geometry       | `PdfReader.tsx` (size table, `RenderScheduler`, mount window, restore), `lib/previews.ts`, scrubber + chapters in `ReaderShell.tsx` | ~900   |
| 4   | Explain a selected term                           | Lookup pipeline       | `hooks/useTextSelection.ts`, `LookupPill.tsx`, `LookupDrawer.tsx`, `LookupCard.tsx`, `services/wikipedia.ts`, `lib/terms.ts`        | 1,470  |
| 5   | Share a passage                                   | Excerpt module (lazy) | `features/clip/*`, `hooks/usePageHighlight.ts`, clips store                                                                         | 2,580  |
| 6   | Work offline and stay current                     | Service worker        | `vite.config.ts` (Workbox), `lib/pwaUpdate.ts`, `UpdatePill.tsx`                                                                    | 90     |
| 7   | Contain failures                                  | Error boundary        | `ErrorBoundary.tsx`, error screens                                                                                                  | 60     |

### Level 2 (where the couplings are)

**Under FR2 + FR3, the reading core**

|     | FR                                                      | DP                                                                                                                   |
| --- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Draw each visible page at screen resolution             | Two-pass canvas: first pass ≤2× DPR / 2.2 MP, sharp idle pass ≤4.5 MP (`drawPage`, `PdfPage`)                        |
| 2.2 | Match the reading theme, photos kept                    | Baked tint with photo restore (`tintCanvas`, `pageImageMatrices`), pre-drawn swap + View Transition (`prepareTheme`) |
| 2.3 | Fit the text column to the safe area by default         | `fitZoom` from `findTextBox` (6 pages of `getTextContent`) + `.safe-probe` insets                                    |
| 2.4 | Zoom on demand                                          | Pinch and stepper: scroller transform preview, rubber band, `zoomAt`                                                 |
| 2.5 | Make the text selectable                                | pdf.js `TextLayer` per live page                                                                                     |
| 3.1 | Lay the pages out                                       | Size table (lazy probe ±20) + `geo` (tops, heights)                                                                  |
| 3.2 | Keep every gesture at frame rate                        | `RenderScheduler` gate (`scrolling`, `held`) and priority                                                            |
| 3.3 | Never show a blank page                                 | Preview JPEG cache (240 px) + spacers                                                                                |
| 3.4 | Jump to any page                                        | Scrubber with 160 px thumbnails (own render path + LRU), chapter menu, `goToPage`                                    |
| 3.5 | Keep the place across rotation, zoom, layout and reopen | Anchor `{page, frac}` + layout-effect restore + progress funnel                                                      |
| 3.6 | Offer two layouts                                       | `flow`: horizontal snap carousel (Pages) or virtualized column (Scroll)                                              |

**Under FR4 + FR5, the selection features**

|     | FR                                  | DP                                                                                                                                         |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 4.1 | Know what's selected                | Selection store (`useTextSelection`, with a `block` flag)                                                                                  |
| 4.2 | Offer a lookup                      | Look up pill (`LookupPill`, which also holds the Clip pill)                                                                                |
| 4.3 | Find the article                    | `lookup()` + `lookupCache` (TTL, LRU, `LIST_VERSION`)                                                                                      |
| 4.4 | Pick the right sense                | `nearbyTerms` + `rankCandidates` + context chips + book `contextTag` chip                                                                  |
| 4.5 | Show the answer                     | Drawer with detents, card, map, Google link                                                                                                |
| 4.6 | Choose who answers (Owl, iOS, both) | `lookupMode` setting + selection save/restore                                                                                              |
| 5.1 | Mark a passage                      | Clip Mode (handles, tap-to-snap, forces Scroll layout), Clip pill, long-press page select (`usePageHighlight`)                             |
| 5.2 | Make the export                     | `compose.ts`, `image.ts`, `pdf.ts`, `text.ts`: 3 formats × 2 styles × 4 themes × 3 ratios × footer × 2 highlight colours, plus 2 PDF types |
| 5.3 | Hand it off                         | `share.ts` (Share sheet / Download)                                                                                                        |
| 5.4 | Keep clips                          | `clips` store, Clips sheet, Mini-PDF dossier                                                                                               |

## 4. Design matrices (as built)

### Level 1

| FR \ DP           | DP1 Library | DP2 Painter | DP3 Geometry | DP4 Lookup | DP5 Excerpt | DP6 SW | DP7 Boundary |
| ----------------- | ----------- | ----------- | ------------ | ---------- | ----------- | ------ | ------------ |
| FR1 Keep books    | **X**       |             |              |            |             |        |              |
| FR2 Paint         |             | **X**       | X ⚠          |            |             |        |              |
| FR3 Move smoothly |             | X           | **X**        |            | X ⚠         |        |              |
| FR4 Explain term  |             | X           | x            | **X**      | X ⚠         |        |              |
| FR5 Share passage |             | X           | X            | X          | **X**       |        |              |
| FR6 Offline       |             |             |              | X          |             | **X**  |              |
| FR7 Failures      | x           | x           |              |            |             |        | **X**        |

**Not lower triangular.** Three pairs are irreducibly coupled:

- **FR2 ↔ FR3** (painter and geometry). The size table sets every render's scale, and the renders (and
  previews) write real page sizes back into the size table. Every render also costs main-thread time
  that the gestures need.
- **FR3 ↔ FR5** (geometry and Clip). Entering Clip Mode switches the reader to Scroll layout (DP5 → FR3),
  and Clip's handles read page box positions from that layout every frame (DP3 → FR5).
- **FR4 ↔ FR5** (lookup and Clip). Long-press page select writes a `block` flag into the lookup's
  selection store and clears the native selection (DP5 → FR4), and the Clip pill lives inside the lookup
  pill and reads the same store (DP4 → FR5).

### Level 2, reading core (FR2 + FR3)

Rows and columns in the order that comes closest to triangular.

| FR \ DP        | 3.2 Gate | 2.3 Fit | 2.4 Zoom | 3.6 Layout | 3.1 Sizes | 2.1 Canvas | 2.2 Tint | 2.5 Text | 3.3 Previews | 3.4 Thumbs | 3.5 Restore |
| -------------- | -------- | ------- | -------- | ---------- | --------- | ---------- | -------- | -------- | ------------ | ---------- | ----------- |
| 3.2 Frame rate | **X**    | X ⚠     |          |            |           | X ⚠        | X ⚠      | X ⚠      | X ⚠          |            |             |
| 2.3 Fit        |          | **X**   |          |            |           |            |          |          |              |            |             |
| 2.4 Zoom       | X        | X       | **X**    | X ⚠        |           |            |          |          |              |            |             |
| 3.6 Layout     |          | X       | X        | **X**      |           |            |          |          |              |            |             |
| 3.1 Sizes      |          | X       | X        | X          | **X**     | X ⚠        |          |          | X ⚠          |            |             |
| 2.1 Canvas     | X        | X       | X        | X          | X         | **X**      |          |          |              |            |             |
| 2.2 Theme      |          |         |          |            |           | X          | **X**    |          |              |            |             |
| 2.5 Selectable | X        |         |          |            |           |            |          | **X**    |              |            |             |
| 3.3 No blanks  | X        |         |          |            | X         | X          | X        |          | **X**        |            |             |
| 3.4 Jump       |          |         |          | X          | X         |            | X        |          |              | **X**      |             |
| 3.5 Keep place |          | X       | X        | X          | X         |            |          |          |              |            | **X**       |

Couplings found (each one has already caused a shipped bug, see [Learnings.md](Learnings.md)):

| #      | Coupling                                               | Evidence                                                                                                                                                                                                    | Bugs it caused                                                            |
| ------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **C1** | Sizes ↔ canvas (FR3.1 ↔ FR2.1)                         | `draw()` in `PdfPage` calls `onRealSize` and bails when its guessed size is wrong; `renderPreview` calls `reportSize`; scale comes from `sizes`                                                             | S5 (text moving while reading), extra renders after every size correction |
| **C2** | Gate vs. everyone who uses the main thread (FR3.2 row) | The gate only holds work that goes _through_ it. `findTextBox` (6 × `getTextContent` at open), `getPageText` (lookup), `renderThumbnail` (scrubber) and `prepareTheme` bypass it                            | S2, S3, S11 (pinch wasn't gated until 1.8.4), X-Ray's indexer             |
| **C3** | Zoom ↔ layout (FR2.4 ↔ FR3.6)                          | `zoomAt`, `restore`, `locate`, `goToPage`, `next`, `prev`, `renderPage` and the fit CSS all branch on `paged` (28 branches in `PdfReader.tsx`); Pages slots are scroll containers inside a scroll container | S1, S3b, S10 (sideways pan at fit), S11 (Pages mounted every page)        |
| **C4** | Two low-res page paths (FR3.3, FR3.4)                  | `renderThumbnail` and `renderPreview` both render + tint a small page, with separate caches (48 thumbnails, 320 previews)                                                                                   | Information content only; double theme-invalidation code                  |

### Level 2, selection features (FR4 + FR5)

| FR \ DP          | 4.1 Store | 4.6 Mode | 4.2 Pill | 4.3 Fetch | 4.4 Rank | 4.5 Drawer | 5.1 Mark | 5.2 Export | 5.3 Hand off | 5.4 Keep |
| ---------------- | --------- | -------- | -------- | --------- | -------- | ---------- | -------- | ---------- | ------------ | -------- |
| 4.1 Selected     | **X**     | X ⚠      |          |           |          |            | X ⚠      |            |              |          |
| 4.6 Who answers  | X         | **X**    | X        |           |          |            |          |            |              |          |
| 4.2 Offer lookup | X         | X        | **X**    |           |          |            | X ⚠      |            |              |          |
| 4.3 Article      |           |          |          | **X**     |          |            |          |            |              |          |
| 4.4 Right sense  |           |          |          | X         | **X**    |            |          |            |              |          |
| 4.5 Show         |           |          |          | X         | X        | **X**      |          |            |              |          |
| 5.1 Mark         | X         | X        | X        |           |          |            | **X**    |            |              |          |
| 5.2 Export       |           |          |          |           |          |            | X        | **X**      |              |          |
| 5.3 Hand off     |           |          |          |           |          |            |          | X          | **X**        |          |
| 5.4 Keep         |           |          |          |           |          |            | X        | X          |              | **X**    |

| #      | Coupling                                      | Evidence                                                                                                                                                                 |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **C5** | Selection store ↔ page select (FR4.1 ↔ FR5.1) | `usePageHighlight` calls `setBlockSelection()` on the lookup's store and removes the native selection; `readSelection` then ignores real selections while `block` is set |
| **C6** | Lookup mode ↔ selection (FR4.1 ↔ FR4.6)       | `both` mode saves the selection range, clears it, and restores it when the drawer closes; `native` still shows the Clip pill, so "Owl stays out of the way" isn't true   |
| **C7** | Lookup pill ↔ Clip (FR4.2 ↔ FR5.1)            | One component renders both pills; `text=''` means "Clip only"                                                                                                            |
| **C8** | Clip ↔ layout (FR5.1 ↔ FR3.6, from level 1)   | `flow={clip ? 'scrolled' : settings.flow}` in `ReaderShell.tsx`; `ClipMode` waits two frames for the switch, then follows page boxes in a per-frame loop                 |

The lookup chain itself (4.3 → 4.4 → 4.5) and the export chain (5.1 → 5.2 → 5.3, 5.4) are already
lower triangular. They are the healthiest parts of the code.

## 5. Does Owl need to be lower triangular?

**Yes for the reading core, and decoupled (triangular) is enough; uncoupled (diagonal) isn't needed.**

Nearly every stutter in Learnings §1 is an off-diagonal X in the FR3.2 row: some DP doing main-thread work
the gate didn't know about. Every fix so far added a guard for one more DP (text layers in 1.1.1, sizes in
1.3, previews in 1.8.1, pinch in 1.8.4). A triangular matrix ends that loop: once FR3.2 is satisfied _by
construction_ (every main-thread job goes through one gate, and the gate never runs anything during a
gesture), adding a new DP can't break it.

The selection couplings (C5–C7) are smaller but are why mode and Clip bugs keep needing special cases.
Deleting is cheaper than decoupling for most of them.

The target order (the order in which DPs must be fixed, top to bottom):

> 3.2 Gate → 2.3 Fit → 2.4 Zoom → 3.1 Sizes → 2.1 Canvas → 2.2 Tint → 2.5 Text → 3.3 Previews (incl. jump) → 3.5 Restore,
> then 4.1 Store → 4.2 Pill → 4.3 → 4.4 → 4.5, then 5.1 → 5.2 → 5.3 / 5.4.

## 6. Design changes to get there

### M1. One gate for the main thread (fixes C2)

Rule: no pdf.js call outside `RenderScheduler`. Route `findTextBox`, `getPageText` and `prepareTheme`
through `request()` at the right priority (prepareTheme and getPageText answer a tap, so they go first;
findTextBox is idle work). With that, the FR3.2 row has only its diagonal X left, and the gate's effect on
the other FRs (when they run) sits below the diagonal. Scrubber thumbnails go with M3.

Size: ~30 lines changed. Risk: low. **Recommended for 1.8.5.**

### M2. Sizes before paint (fixes C1)

Make the size table the only writer of sizes. A page becomes `active` only once its real size is known
(the probe covers the active range first, at top priority); `draw()` and `renderPreview()` stop calling
`reportSize`/`onRealSize`. Then 3.1 → 2.1 is one-way.

Size: −15 / +20 lines. Risk: medium (opening a book must still paint page 1 at once; page 1 and the start
page are already measured up front). **Recommended for 1.8.5.**

### M3. One low-res page path (fixes C4)

The scrubber shows the 240 px preview JPEG (already themed, cached, decoded off the main thread). If a page
has none yet, it renders one through the gate at top priority. Delete `renderThumbnail`, the thumbnail LRU
and its theme invalidation.

Size: about −70 lines. Risk: low. **Recommended for 1.8.5.**

### M4. One layout (fixes C3 and C8): your call

Pages mode (horizontal snap carousel) is behind most of the reader's complexity: 28 `paged` branches, slots
that are scroll views inside a scroll view (S3b, S10), its own mount rule (S11), and Clip Mode has to switch
away from it (C8). Scroll mode already virtualizes, previews, fits and pinches. Two ways to make it one
layout:

- **a. Keep only Scroll.** Delete Pages mode and the Layout setting. Next/previous page and the tap zones
  scroll by one page. Clip Mode stops switching layout.
- **b. Keep only Scroll, with page snap.** Same, plus `scroll-snap-type: y` with a snap point per page top,
  so a flick lands on a page like a paged reader. Still one geometry.

Either deletes about 200 lines of `PdfReader.tsx` and ~50 lines of CSS, removes C3 and C8, and halves the
layout tests. It removes a mode you asked for in 1.1, so it needs your decision. **Recommendation: b**, if
you mostly read in Scroll; otherwise keep both and do M1–M3 first.

### M5. Selection store without page-highlight writes (fixes C5)

`usePageHighlight` keeps its own tiny `pageBlock` store; `useTextSelection` reports only the real selection.
The shell shows the Clip pill when either is set, and the lookup pill only for a real selection.

Size: ~25 lines changed. Risk: low. **Recommended for 1.8.5** (or delete page select: see D6).

### M6. Split the pills (fixes C7)

`SelectionActions` in the shell renders two independent buttons, `LookupPill` and `ClipPill`. No
`text=''` convention.

Size: ~0 net. Risk: none. **Recommended**, together with M5.

## 7. Deletions

### Done in this PR (no behaviour change)

| What                                                                                                                              | Why it's dead                                                                                  | Lines |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----- |
| `LookupOptions.context`, `contextFor`, context cache keys, context retry search, `LookupResult.context` (`wikipedia.ts`, `types`) | No caller has passed a context since 1.7.1 (the drawer passes only `exactTitle` and `refresh`) | −36   |
| `worker: { format: 'es' }` (`vite.config.ts`)                                                                                     | Only the X-Ray worker used it; pdf.js loads its worker by URL. The build emits the same chunks | −1    |
| `BOOK_STORES` indirection (`libraryDb.ts`)                                                                                        | Was there for the X-Ray `bookIndex` store; now two names                                       | −1    |
| `.pl-safe`, `.pr-safe`, `.animate-pop-in` (`index.css`)                                                                           | Not used anywhere                                                                              | −9    |
| `docs/xray-rebuild-spec.md`                                                                                                       | Replaced by [Perch.md](Perch.md)                                                               | —     |

### Recommended deletions (behaviour changes, each small)

| #   | Delete                                                                                                                                                                 | FR it removes or merges | Why it's unnecessary                                                                                                                                                                                             | Lines             | Risk                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------- |
| D1  | **Lookup modes** (Wiki / iOS / Both)                                                                                                                                   | FR4.6                   | iOS shows its own Copy / Look Up bar next to any selection anyway, so "Both" is what "Wiki" already does, minus the selection coming back. Removes C6, a settings row, selection save/restore                    | ~−80 incl. tests  | Low                                                         |
| D2  | **Storage sheet**                                                                                                                                                      | FR1.4                   | The lookup cache is already bounded (500 entries, 30 days); iOS Settings shows the app's storage. Removes a header button, `StorageSheet.tsx`, `storageCounts`, `clearLookupCache`, `formatBytes`, `StorageIcon` | ~−170 incl. tests | Low                                                         |
| D3  | **Clean-text PDF**                                                                                                                                                     | part of FR5.2           | The cropped PDF is already vector and searchable; Editorial covers "re-set the text". Removes `exportCleanPdf`, the PDF-type picker                                                                              | ~−60              | Low                                                         |
| D4  | **Export micro-options**: footer toggle (always on), white highlight (amber only)                                                                                      | part of FR5.2           | Two controls that change a few pixels                                                                                                                                                                            | ~−30              | Low                                                         |
| D5  | **Book context tag** (`contextTag`, `seedContextTag`, `withContext`, the `+ context` chip, the context in the Google link)                                             | part of FR4.4           | The book title in searches caused the Epping bug; since 1.8.2 it can't be edited; the names near the selection do the ranking                                                                                    | ~−50              | Low                                                         |
| D6  | **Long-press page select** (`usePageHighlight.ts`, `.page-highlight`, `block`)                                                                                         | part of FR5.1           | It exists only to hide iOS's blue wash and menu on a whole-page long-press. The Clip pill and tap-to-snap already mark a page in two taps. Alternative to M5                                                     | ~−140             | Medium: brings back the iOS menu on a whole-page long-press |
| D7  | **Legacy migrations**: EPUB "Unsupported · tap to delete" (`isSupportedBook`), the 1.4 `wiki-images` cache delete at startup, the pre-1.1.1 list filter in `fromCache` | —                       | They cleaned up data from 1.0–1.4 on one device; they have run                                                                                                                                                   | ~−35 incl. a test | Low once your library shows no "Unsupported" row            |
| D8  | **Arrow-key paging** in `PdfReader`                                                                                                                                    | —                       | No keyboard on the iPhone                                                                                                                                                                                        | −8                | None                                                        |
| D9  | Duplicate helpers: `LIST` and `ENDS_SENTENCE` regexes (3 copies), `findTextBox` vs. the export's text column in `layout.ts`                                            | —                       | One copy each                                                                                                                                                                                                    | ~−30              | None                                                        |

Keep: the IndexedDB v4 upgrade that deletes `bookIndex` (it protects devices that skipped 1.8.4), the error
boundary, focus traps and labels, the update toast (iOS resumes Home Screen apps, so silent updates may
never apply), previews, the two-pass canvases, the lookup pipeline, Clip Mode, Editorial, carousels and the
dossier.

### Totals

|                                                       | Lines (src + tests)                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| This PR                                               | −47                                                                                                         |
| 1.8.5, no decision needed: M1–M3, M5–M6, D2–D4, D7–D9 | ≈ −400                                                                                                      |
| Your decisions: D1 lookup modes, D5 book context      | ≈ −130 more                                                                                                 |
| Your decision: M4 one layout                          | ≈ −250 more                                                                                                 |
| Your decision: D6 page select (instead of M5)         | ≈ −140 more                                                                                                 |
| **All of it**                                         | **≈ −1,000 lines, about 10% of `src/` and its tests**, two fewer settings rows, one fewer sheet, one layout |

## 8. The design matrix after the changes

With M1–M3, M5, M6 and D1, D5 (and M4 b), the reading core and the selection features become:

| FR \ DP              | 3.2 Gate | 2.3 Fit | 2.4 Zoom | 3.1 Sizes | 2.1 Canvas | 2.2 Tint | 2.5 Text | 3.3 Previews | 3.5 Restore | 4.1 Store | 4.2 Look up | 4.3–4.5 Lookup | 5.1 Mark | 5.2–5.4 Export |
| -------------------- | -------- | ------- | -------- | --------- | ---------- | -------- | -------- | ------------ | ----------- | --------- | ----------- | -------------- | -------- | -------------- |
| 3.2 Frame rate       | **X**    |         |          |           |            |          |          |              |             |           |             |                |          |                |
| 2.3 Fit              | X        | **X**   |          |           |            |          |          |              |             |           |             |                |          |                |
| 2.4 Zoom             | X        | X       | **X**    |           |            |          |          |              |             |           |             |                |          |                |
| 3.1 Sizes            | X        | X       | X        | **X**     |            |          |          |              |             |           |             |                |          |                |
| 2.1 Canvas           | X        | X       | X        | X         | **X**      |          |          |              |             |           |             |                |          |                |
| 2.2 Theme            |          |         |          |           | X          | **X**    |          |              |             |           |             |                |          |                |
| 2.5 Selectable       | X        |         |          |           |            |          | **X**    |              |             |           |             |                |          |                |
| 3.3 No blanks / jump | X        |         |          | X         | X          | X        |          | **X**        |             |           |             |                |          |                |
| 3.5 Keep place       |          | X       | X        | X         |            |          |          |              | **X**       |           |             |                |          |                |
| 4.1 Selected         |          |         |          |           |            |          | X        |              |             | **X**     |             |                |          |                |
| 4.2 Offer lookup     |          |         |          |           |            |          |          |              |             | X         | **X**       |                |          |                |
| 4.3–4.5 Answer       |          |         |          |           |            |          | X        |              |             |           | X           | **X**          |          |                |
| 5.1 Mark             |          |         |          | X         |            |          | X        |              |             | X         |             |                | **X**    |                |
| 5.2–5.4 Export       |          |         |          |           | X          | X        | X        |              |             |           |             |                | X        | **X**          |

**Lower triangular.** Every X is on or below the diagonal, so the design is decoupled: fix the DPs top to
bottom and nothing above breaks. Without M4 the same holds if Clip Mode is made to work in Pages layout too;
deleting Pages mode is the cheaper way.

## 9. Suggested order

1. **1.8.5 (no decision needed):** M1, M2, M3, M5 + M6, D2, D3, D4, D7, D8, D9. Pure simplification; the
   e2e suite plus a fling/pinch bench at 4× throttle must stay green.
2. **Your decisions:** D1 (lookup modes), D5 (book context), M4 (one layout), D6 (page select).
3. **2.x:** Perch, built against the triangular core: its worker sits under the gate (row 3.2), and its
   only UI is inside the lookup drawer (row 4.3–4.5). See [Perch.md](Perch.md).

## 10. Executed in 1.8.5

Done: **M1, M2, M3, M4a, M5, M6** and **D1, D2, D3, D4, D5, D7, D9**. Skipped on purpose:

- **M4b** (`scroll-snap-type: y`): pure scroll instead, so a pinch or a pan near a page edge is never
  pulled back to a snap point.
- **D6**: long-press page select stays, decoupled by M5 (its own `pageBlock` store in
  `usePageHighlight.ts`), so iOS's full-page blue wash stays suppressed.
- **D8**: arrow-key paging stays for desktop testing and iPad keyboards.
- **D9, second half**: `findTextBox` stays separate from `layout.ts`. Sharing it would pull the export's
  layout code into the reader's first load and change how the default zoom is measured.

What each one became:

| Item | In the code                                                                                                                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M1   | Every pdf.js call (fit probe, outline, page text, theme re-renders, scrubber previews, size probes) goes through `RenderScheduler` via `viaGate`. Urgent entries are marked `keep` so leaving the visible range never strands a promise.                           |
| M2   | `Size.real`: a page becomes active (canvas + text) only once its real size is known; a size probe for the visible range runs first in the queue (`BIAS_SIZE`).                                                                                                     |
| M3   | Previews paint at the guessed size straight away and never write the size table; the scrubber reuses them (`previewUrl`), so the second thumbnail cache is gone.                                                                                                   |
| M4a  | One vertical scroller. Pages mode, the `flow` setting and the Layout row are deleted. Edge taps, arrow keys and the page buttons scroll one page (85% of a screen when zoomed past the default). Clip Mode no longer switches layouts. `pointAt` is vertical only. |
| M5   | `usePageHighlight()` owns the page block in a module store; `useTextSelection` only reports the selection.                                                                                                                                                         |
| M6   | `SelectionActions.tsx`: one bar holding `LookupPill` and `ClipPill`.                                                                                                                                                                                               |
| D1   | Lookup modes deleted: the pill is always offered and the selection is cleared when the drawer opens.                                                                                                                                                               |
| D2   | Storage sheet, its button and icon, `storageCounts` and `clearLookupCache` deleted.                                                                                                                                                                                |
| D3   | Clean-text PDF and the PDF type picker deleted; PDF export is the cropped facsimile.                                                                                                                                                                               |
| D4   | Footer always on; amber is the only highlight.                                                                                                                                                                                                                     |
| D5   | Book context tag deleted (import, record type, drawer chip, Google query).                                                                                                                                                                                         |
| D7   | `isSupportedBook`, the "Unsupported" card, the old `wiki-images` cache purge and the pre-1.1.1 list filter deleted.                                                                                                                                                |
| D9   | `LIST` and `ENDS_SENTENCE` live once, in `layout.ts`.                                                                                                                                                                                                              |

Two bugs turned up while doing it, both fixed: a size probe that confirmed a guessed size still
triggered a scroll restore, which cancelled a page turn in flight; and the open-time restore could run
before the pages existed (now it waits for `ready`).

Result: `src/` −553 lines (7,425 left, PdfReader.tsx 1,388), tests −152 (48 tests, all green), entry chunk
92.9 kB gzip.

Bench (Atlas, iPhone 14 emulation, CDP 4× CPU throttle, median of 5): frames over 25 ms / long-task
time.

| Build                                     | 12,000 px/s fling | 150→300 px pinch |
| ----------------------------------------- | ----------------- | ---------------- |
| 1.8.4, Pages (old default)                | n/a (sideways)    | 7 / 216 ms       |
| 1.8.4, Scroll                             | 8 / 0 ms          | 55 / 752 ms      |
| 1.8.5 (Scroll only, `content-visibility`) | 5 / 0 ms          | 45 / 566 ms      |

The pinch's cost in emulation is the compositor commit of the mounted canvases (headless Chromium
composites in software). `content-visibility: auto` on off-screen pages cut it by about a fifth. On an
iPhone canvases are GPU layers, so this needs a check on the device: if a pinch in 1.8.5 feels heavier
than 1.8.4's Pages mode, the next step is to hide off-screen canvases during the gesture.
