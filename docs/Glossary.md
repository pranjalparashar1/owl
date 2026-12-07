# Owl glossary

One name for each part of Owl. Use the **plain name** when you report a bug. The code name is
what to search for in the repo. Since 2.0.4 each part has a single name in code (see the renames
at the end).

## Library (the first screen)

| Plain name          | What it is                                                                             | In code                                                 |
| ------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Library             | The screen listing your books                                                          | `LibraryView` (`src/components/LibraryView.tsx`)        |
| Library header      | The bar at the top with the owl, "Owl", ⚙ and Import                                   | `<header>`, `.library-header` in `LibraryView`          |
| Library settings    | ⚙ in the library header; the settings panel: Reading, Theme, View, Storage             | "Settings" button, `settingsOpen` in `LibraryView`      |
| Owl mark            | The owl logo                                                                           | `OwlMark` (`icons.tsx`)                                 |
| Import button       | Adds a PDF or EPUB to the shelf (was Import PDF button until 2.5)                      | `importButton` in `LibraryView`                         |
| Import menu         | PDF or EPUB under the Import button; each opens a picker for that kind (2.7.5.2)       | `importButton`, `#import-pdf`, `#import-epub`           |
| Book card           | One book: cover, title, progress, ⋯ button (in Shelf the cover alone)                  | `BookCard`, `ShelfBook`, `BookRow` in `LibraryView`     |
| Book options button | ⋯ under a book card; opens the delete dialog                                           | `onMenu` button in `BookCard`                           |
| Delete dialog       | "Delete this book?" after ⋯ or a long press                                            | `ConfirmDelete` in `LibraryView`                        |
| Empty shelf         | "Your shelf is empty" when there are no books                                          | in `LibraryView`                                        |
| Library view        | How the books are laid out (2.7): Expanded, Shelf or List                              | `settings.libraryView`, `view` in `LibraryView`         |
| Shelf               | Shelf view (2.7): small covers standing on a ledge, as many as fit                     | `Shelves`, `.shelf-ledge` in `LibraryView`              |
| Storage sheet       | Library settings > Storage (2.7): space by kind and by book                            | `StorageSheet`, `storageReport` in `libraryDb`          |
| Scrim               | The layer behind a panel, menu or sheet; a tap on it closes what's open                | `data-part="Scrim"`, the `onClick={onClose}` layer      |
| Error screen        | "Couldn't open this book" with Reload and Back to Library                              | `ErrorScreen` (`ErrorBoundary.tsx`)                     |
| Version label       | "Owl 2.1.2" at the end of the library (scroll down). Tap it 7 times for developer mode | `<p>` in `LibraryView`, `VERSION` in `lib/pwaUpdate.ts` |

## Updating

| Plain name      | What it is                                                                  | In code                                                        |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Update pill     | Small "New version · Update" pill under the top bar                         | `UpdatePill`, `.update-pill` (`src/components/UpdatePill.tsx`) |
| Update tick     | The Update button folding into an ink tick                                  | `UpdateTick`, `.update-tick`, `.update-fold`                   |
| Update curtain  | The pulsing grey outline of the screen while the update loads, and after it | `UpdateCurtain`, `ArrivalCurtain`, `.update-curtain-in/-out`   |
| Screen skeleton | The grey outline drawn on the curtain                                       | `ScreenSkeleton`, `.skeleton`                                  |

## Reader (inside a book)

| Plain name      | What it is                                                                                                                                                                | In code                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Reader          | The whole reading screen                                                                                                                                                  | `ReaderShell`, `.reader-shell` (`src/components/ReaderShell.tsx`)             |
| Page column     | The scrolling pages                                                                                                                                                       | `PdfReader` (`PdfReader.tsx`): `.pdf-scroller` › `.pdf-track` › `.pdf-page`   |
| Page            | One PDF page: its picture, sharp tiles and invisible text                                                                                                                 | `PdfPage`, `.pdf-page`, `.pdf-canvas`, `.pdf-detail`, `.textLayer`            |
| Table           | The background the pages lie on. Zoomed in, it shows only as the gaps between pages                                                                                       | `--reader-bg` behind `.pdf-scroller`; `.pdf-zoomed`, `.pdf-wide` (2.0.6)      |
| Page preview    | The low-res picture a page shows until its sharp version is drawn                                                                                                         | `lib/previews.ts`, the page box's background                                  |
| Ghost pages     | Stand-in pages drawn during a very fast fling                                                                                                                             | `GhostColumn`, `.pdf-ghosts`, `.pdf-ghost`                                    |
| Clock band      | The page-coloured strip behind the iPhone clock                                                                                                                           | `.clock-band`                                                                 |
| **Reader bars** | The top bar and bottom bar together. A tap on the page shows or hides them                                                                                                | `barsOpen` state, `barTransition` in `ReaderShell`                            |
| Top bar         | Back, chapter title, Clip, Settings                                                                                                                                       | `<header>` in `ReaderShell`                                                   |
| Back button     | ‹ to the library                                                                                                                                                          | "Back to Library"                                                             |
| Chapter title   | The centred title ("Chapter 12"). Tap it for the chapter menu                                                                                                             | `chapterLabel` (`lib/chapters.ts`)                                            |
| Chapter menu    | The list of chapters under the title                                                                                                                                      | `ChapterMenu`, `.chapter-menu`                                                |
| Clip button     | ✂ in the top bar                                                                                                                                                          | "Clip passage" button in `ReaderShell`                                        |
| Owl button      | The owl in the top bar, left of ✂; opens Perch (who and what is on this page)                                                                                             | "Owl button" in `ReaderShell`, `PerchIcon` (`icons.tsx`)                      |
| Settings button | ⚙ in the top bar                                                                                                                                                          | "Reading settings" button in `ReaderShell`                                    |
| Bottom bar      | The scrubber alone, and only with the Scrubber on (2.5.4.3: no page label)                                                                                                | `<footer>` in `ReaderShell`                                                   |
| Scrubber        | The slider for jumping through the book (18 px knob), one plain track (2.2.9.13: no chapter bands, no fine scrub). Settings can hide it, in Classic and Spread separately | `Scrubber`, `.scrubber`, `settings.scrubber`, `settings.spreadScrubber`       |
| Scrub card      | The floating card with a page picture, "Page n of N" and the chapter while you drag the scrubber                                                                          | `.scrub-card`, `.scrub-card-page`, `--scrub-knob`, `SCRUB_CARD_W`             |
| Back chip       | "‹ 40" after a jump (scrubber, chapter menu, book riffle, gallery): back to the exact spot; gone at the next page turn                                                    | `.back-chip`, `backTo` in `ReaderShell`                                       |
| Live zoom       | The page column scaling under your fingers during a pinch                                                                                                                 | `beginLiveZoom`, `setLiveZoom`, `endLiveZoom`, `.pdf-pinching` in `PdfReader` |
| Page highlight  | The tinted block a long press puts on a paragraph                                                                                                                         | `usePageHighlight`, `.page-highlight` (`hooks/usePageHighlight.ts`)           |

## Settings panel

| Plain name          | What it is                                                                                                                                                                                      | In code                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Settings panel      | The panel the ⚙ button opens (in the library: theme swatches only)                                                                                                                              | `SettingsPanel`, `.settings-panel` (`src/components/SettingsPanel.tsx`)                         |
| Clips row           | Opens the Clips sheet                                                                                                                                                                           | `onClips` in `SettingsPanel`                                                                    |
| Theme swatches      | Light, Sepia, Dark, Black                                                                                                                                                                       | `THEMES` in `SettingsPanel`; colours in `index.css`, page tint in `lib/tint.ts`                 |
| Zoom stepper        | − / percentage / +                                                                                                                                                                              | `Stepper` in `SettingsPanel`                                                                    |
| Reading switch      | Classic / Spread, the reading mode (2.1); also in Library settings                                                                                                                              | `onMode` in `SettingsPanel`; `readingMode` in `lib/settings.ts`                                 |
| Font switch         | Serif / Sans, Spread only (2.5.5): Literata or the device's own sans (SF Pro on iPhone), each name in its face                                                                                  | `onTypeface` in `SettingsPanel`; `typeface` in `lib/settings.ts`; `.sp-view[data-face]`         |
| View switch         | Expanded / Shelf / List, the library view (2.7). Library settings only                                                                                                                          | `onView` in `SettingsPanel`; `libraryView` in `lib/settings.ts`                                 |
| Storage row         | Opens the Storage sheet (2.7): space used, by kind and by book; clears page pictures and lookups. Library settings only                                                                         | `onStorage` in `SettingsPanel`                                                                  |
| Text size stepper   | − / percentage / +, Spread only, in place of the Zoom stepper                                                                                                                                   | `onTextSize`, `TEXT_SIZES` in `lib/settings.ts`                                                 |
| Scrubber switch     | Shows or hides the scrubber (Classic 2.2, Spread 2.2.9.13, each its own). Classic off: the page column scrolls with the device's own scrolling: its scroll indicator, iOS momentum never capped | `scrubber`, `spreadScrubber` in `lib/settings.ts`; `nativeScroll`, `.pdf-native` in `PdfReader` |
| Open in browser row | Classic in a browser tab only (2.2): opens the PDF itself in the browser's own viewer, for its zoom, find and print. Hidden in the Home Screen app                                              | `onOpenInBrowser`, `openInBrowser` in `ReaderShell`                                             |

## Spread mode (2.1)

| Plain name     | What it is                                                                                                                                                                                                                                                                      | In code                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Classic        | The PDF as it is, scrolled (the reader before 2.1)                                                                                                                                                                                                                              | `PdfReader`, `readingMode: 'classic'`                                                                |
| Spread         | The book's text set as pages you turn sideways, one page per screen, portrait only                                                                                                                                                                                              | `SpreadReader` (`src/features/spread/SpreadReader.tsx`), `.sp-view`                                  |
| Reflow         | Rebuilding a PDF page's text as paragraphs, headings, notes and figures                                                                                                                                                                                                         | `analyse`, `readPage` (`features/spread/extract.ts`), run in the render workers                      |
| Book page      | One page of Spread (a CSS column)                                                                                                                                                                                                                                               | `.sp-flow` columns, `Geometry` in `features/spread/book.ts`                                          |
| Section        | A run of up to 6 PDF pages typeset together; it ends on a full book page                                                                                                                                                                                                        | `Sec`, `.sp-sec` › `.sp-flow`; `typeset` in `book.ts`                                                |
| Page strip     | Track of sections that slides one book page per turn                                                                                                                                                                                                                            | `.sp-track`                                                                                          |
| Turn zones     | Outer 25% of the screen on each side: tap to turn back / forward. The middle shows the reader bars. Fixed (2.4's wider zone after a turn removed in 2.4.1)                                                                                                                      | `up` handler in `SpreadReader`                                                                       |
| Figure crop    | A figure, table or drawn equation, shown as a picture of that part of the PDF page                                                                                                                                                                                              | `figure.sp-fig`, `fig` blocks in `extract.ts`                                                        |
| Caption        | Small centred text under (or over) a figure crop, kept on its book page (2.1.3.6)                                                                                                                                                                                               | `.sp-cap`, `cap` blocks in `extract.ts`; `keepTogether` in `book.ts`                                 |
| Folio          | The page number at a book page's outer foot, the same number the reader bars show (2.1.3.15)                                                                                                                                                                                    | `.sp-folio`; `furnish` in `SpreadReader`                                                             |
| Leaf dots      | Dots before the folio when one PDF page takes several screens (2.3): which screen of that page this is, and how many. Over 6, a short line with a moving segment                                                                                                                | `.sp-leaf`, `leaves`/`leafMark` in `SpreadReader`                                                    |
| Folio grip     | The touch area over the folio (2.2): never selects text. Tap = turn forward; hold = the book riffle                                                                                                                                                                             | `.sp-grip`, `gripRef` in `SpreadReader`                                                              |
| Book riffle    | Hold the folio (2.2.1): the page draws back onto a table with its unread pages stacked on the right. Pages are tied to the finger: left riffles forward, right goes back (2.2.4: up and down do nothing), home = the page you started on. Let go to stay; the back chip returns | `beginShuttle`, `riffleMove`, `endShuttle`, `.sp-book`, `.sp-edges`, `[data-book]` in `SpreadReader` |
| Shuttle card   | The card at the top while you riffle: folio number, chapter, a thin owl-colour progress line                                                                                                                                                                                    | `.sp-shuttle`, `cardRef`, `showCard` in `SpreadReader`                                               |
| Haptic switch  | An invisible real iOS switch over a control (2.2.2, Kiron's way): the phone ticks when a tap flips it. On the folio grip, the back chip and the Scrubber switch. Never over a surface people scroll from (2.4.2 took it off book covers: Learnings 45)                          | `HapticSwitch` (`src/components/HapticSwitch.tsx`), `.hx`                                            |
| Chapter opener | A chapter's first book page: its text sunk a fifth of the way down, first line in small caps (2.1.3.15)                                                                                                                                                                         | `.sp-open`, `.sp-first`, `--sp-sink`; `typeset` in `book.ts`                                         |
| Scan strip     | A slice of a page with no text layer, margins and running heads trimmed                                                                                                                                                                                                         | `figure.sp-scan`; `scanInfo`, `stripsOf` (`features/spread/scan.ts`)                                 |
| Spot           | A place in the book (page, block, character), the same in both modes                                                                                                                                                                                                            | `Pos` in `book.ts`; saved as `pdfPage` + `pdfY`                                                      |
| Gallery        | Pinch the page closed (2.7): the book's pages hang on a wall, framed, a plaque under each, a chapter's pages under its title; the page itself flies into its frame (2.7.1). Tap one and it flies out to read; × goes back; its pages are drawn as the fingers close (2.7.2)     | `Gallery`, `.gallery`; `beginPinch`, `flyIn`, `leaveGallery` (`SpreadReader`); `Mover` (`flight.ts`) |
| Gallery page   | One framed page on the wall and its plaque (page number). The page you were on has an owl-colour frame. Tap it, or spread two fingers over it, to go there                                                                                                                      | `Piece`, `.gallery-piece`, `.gallery-frame`, `.gallery-plaque` in `Gallery`                          |
| Gallery close  | × at the top right of the gallery: back to the page you were on (so does Escape)                                                                                                                                                                                                | "Back to page n" in `Gallery`                                                                        |
| Gallery title  | The chapter on screen (2.7.6). Tap for the chapter menu: a pick glides the wall to that chapter and you stay in the gallery                                                                                                                                                     | `label`, `goTo`, `ChapterMenu` `under` in `Gallery`                                                  |
| Gallery bar    | iOS scroll indicator at the right edge (2.7.6), seen while the wall moves. Hold and drag it to cross the book                                                                                                                                                                   | `.gallery-bar`, `grabBar` in `Gallery`                                                               |

## EPUB (2.5)

| Plain name | What it is                                                                                                                            | In code                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| EPUB book  | An EPUB on the shelf. Always read in Spread (no Classic, Zoom or Open in browser)                                                     | `format: 'epub'`, `openEpub` (`features/epub/epub.ts`) |
| EPUB page  | In an EPUB, about a screen of text at the default size (600 characters), cut between paragraphs. Folio, scrubber, clips count in them | `PAGE_CHARS`, `flows` in `epub.ts`                     |
| Picture    | An EPUB's own image, at its own size scaled with the text, true colours in every theme                                                | `figure.sp-pic`, `src` on a `fig` block                |

## Look up

| Plain name          | What it is                                                      | In code                                                   |
| ------------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| Look up pill        | The pill that appears over selected words                       | `LookupPill`, `SelectionActions` (`SelectionActions.tsx`) |
| Lookup drawer       | The sheet that slides up with the result                        | `LookupDrawer` (`LookupDrawer.tsx`)                       |
| Search bar          | The search field at the top of the drawer                       | `.lookup-search`, "Search Wikipedia"                      |
| Drawer grabber      | The short bar at the top of the drawer; tap to expand or shrink | "Expand lookup" button in `LookupDrawer`                  |
| Lookup back button  | ‹ back to the previous result                                   | "Back to results" in `LookupDrawer`                       |
| Lookup close button | × that closes the drawer                                        | "Close lookup" in `LookupDrawer`                          |
| Retry button        | "Retry" after a lookup fails                                    | in `LookupDrawer`                                         |
| Context chips       | Names from the page you can add to the search                   | "Add context" group in `LookupDrawer`                     |
| Lookup skeleton     | The grey placeholder while a lookup loads                       | `LookupSkeleton` in `LookupDrawer`                        |
| Lookup card         | The result inside the drawer                                    | `LookupCard` (`LookupCard.tsx`)                           |
| Photo               | The picture at the top of the card                              | `Hero` in `LookupCard`                                    |
| Choices list        | "Did you mean…" when a name has several meanings                | `Candidates` in `LookupCard`                              |
| Section snippet     | A section of a broader article that covers the name             | `Section` in `LookupCard`                                 |
| Map                 | The map under the summary, for places                           | in `Article` (`LookupCard`)                               |
| Google link         | "Search … on Google" at the bottom                              | `WebSearch` in `LookupCard`                               |
| Wikipedia link      | "Read full article on Wikipedia" (or this section)              | `pageUrl` links in `LookupCard`                           |
| Refresh button      | Fetches the article from Wikipedia again                        | `RefreshButton` in `LookupCard`                           |

## Perch (2.6)

Perch is Owl's X-Ray: who and what the book names, without leaving the page. See [Perch.md](Perch.md).

| Plain name      | What it is                                                                                                                                   | In code                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Perch           | The lookup drawer opened from the Owl button: the chapter's names first, lookups on top                                                      | `perch` request and `PerchState` in `LookupDrawer`                            |
| Perch list      | "In this chapter" (2.6.1; was On this page): the chapter's names so far, in sections (People, Places, Organisations, Events, Terms) of chips | `PerchList` (`features/perch/PerchList.tsx`)                                  |
| So far          | 2.7.6.3: the top of the Perch list, the chapter's key sentences before this page, in order, each with its page; a tap goes there             | `SoFar` (`features/perch/PerchList.tsx`), `recap` (`features/perch/recap.ts`) |
| So far dropdown | 2.7.6.31: under the first two moments of So far, "+N" and a chevron; unfolds the rest of the chapter's moments                               | `SoFar` (`features/perch/PerchList.tsx`)                                      |
| Kind dot        | The coloured dot before a Perch section: people sky, places emerald, organisations violet, events rose, terms amber                          | `SECTIONS`, `--kind-*` roles                                                  |
| In this book    | "p. 88 · 6 pages" above a lookup of a name the book mentions; opens the first mention and its pages                                          | `InThisBook` (`features/perch/InThisBook.tsx`)                                |
| Page pill       | One page number under In this book; closes the drawer and goes there (the back chip returns)                                                 | in `InThisBook`                                                               |
| Perch index     | The whole book's names, read in the reader's idle time after the first Owl tap, saved every 10 pages                                         | `startIndexing` (`features/perch/indexer.ts`), IDB `perch`                    |
| Perch worker    | Finds the names in the reader's text (compromise + capitalised terms), joins a lone surname to its full name, off the main thread; no pdf.js | `workers/perchWorker.ts`, `features/perch/client.ts`                          |

## Clips

| Plain name       | What it is                                                       | In code                                          |
| ---------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| Clip Mode        | The screen for marking a passage: tinted range, handles, toolbar | `ClipMode`; in Spread `ClipModeSpread` (2.4.5.2) |
| Clip handles     | The two knobs at the start and end of the passage                | `.clip-handle`, `.clip-knob`                     |
| Clip tint        | The colour over the clipped lines                                | `.clip-tint`, `.clip-tag`                        |
| Clip toolbar     | The bar at the bottom of Clip Mode (Cancel, the pages, Export)   | "Clip toolbar" in `ClipMode`                     |
| Export sheet     | Turns a clip into an image, PDF or Markdown                      | `ExportSheet` (`features/clip/ExportSheet.tsx`)  |
| Export options   | Format, Style, Image theme, colour of the next highlight (2.5.4) | the segmented controls in `ExportSheet`          |
| Export header    | Adjust, Save and × at the top of the export sheet                | in `ExportSheet`                                 |
| Export preview   | The picture of the clip as it will export; tap to see it larger  | "Clip preview" in `ExportSheet`                  |
| Export actions   | Copy, Share and Download at the bottom of the export sheet       | in `ExportSheet`                                 |
| Clips sheet      | Your saved clips for this book                                   | `ClipsSheet` (`features/clip/ClipsSheet.tsx`)    |
| Clips header     | Select and × at the top of the Clips sheet                       | in `ClipsSheet`                                  |
| Clip row         | One saved clip: go to it, Export, delete (or pick it in Select)  | `clips.map` rows in `ClipsSheet`                 |
| Mini-PDF actions | Combine, Share and Download for picked clips                     | `combine`, `dossier` in `ClipsSheet`             |

## Developer mode (2.1.2)

Tap the version label 7 times (a hint shows at "3 taps to go"). The flag is `owl.dev` in
`localStorage`; with it off, none of this loads (`src/features/dev/`, a lazy chunk).

| Plain name     | What it is                                                                                    | In code                                                       |
| -------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Dev hint       | The "3 taps to go" and "Developer mode on" pill while you tap the version label               | `devHint` in `LibraryView`                                    |
| Owl dev button | The floating owl on every screen in developer mode; drag it up or down, or to the other side  | `OwlButton`, `#owl-dev` (`features/dev/DevMode.tsx`)          |
| Dev menu       | What the owl opens: Borders, Labels, Frames, the state readout and Exit                       | `DevMenu` in `DevMode.tsx`                                    |
| Borders        | Yellow hitboxes of every part; red when under 44 pt or overlapping another target             | `drawBorders` (`features/dev/borders.ts`)                     |
| Unusable area  | Carbon grey: the safe-area insets iOS keeps (status bar, home indicator, island), live values | `drawUnusable` in `borders.ts`, `insets()` (`dev/measure.ts`) |
| Edge blur band | Hatched strip under the status bar, to 1.45 × the top inset, where iOS blurs (Learnings 28)   | `drawUnusable` in `borders.ts`                                |
| Labels         | Taps become a scanner: a tap names the part under it instead of pressing it                   | `useScanner` (`features/dev/scanner.ts`)                      |
| Scan card      | The card a scan shows: plain name, what it is, code name, size in pt, colour roles            | `ScanCard` in `DevMode.tsx`                                   |
| Frame meter    | fps and the slowest frame of the last second, main thread, with a strip of recent frames      | `FrameMeter` in `DevMode.tsx`                                 |
| State readout  | Version, theme, mode, zoom, page, screen, safe area and service worker, in the dev menu       | `readState` (`dev/measure.ts`)                                |

## Colour roles

Colours are named for what they're used for, and each theme sets its own value (`src/index.css`).
The full table, with values, is in `docs/Design.md` (2.1.1). Chrome: `--surface` (anything that
floats), `--fill` / `--fill-strong` (controls at rest / pressed), `--thumb` (selected segment),
`--line` (hairlines), `--fg` / `--muted` (ink), `--accent` (what's selected, ink), `--cta`
(the Update button and clip knobs), `--danger` (delete, errors), `--tint` (bar icons, the ink),
`--pill` / `--pill-fg` (Look up pill), `--chrome` (library and Clip Mode bars), `--scrub-knob`.
Reading: `--reader-bg` (page), `--reader-ink` (Spread's text), `--reader-bar` (reader bars; the
page colour).

| Plain name        | What it is                                              | In code             |
| ----------------- | ------------------------------------------------------- | ------------------- |
| Segmented control | A row of choices on one track (Reading, Export options) | `.seg`, `.seg-on`   |
| Fill              | The translucent ink every control rests on              | `--fill`, `bg-fill` |

## Renames in 2.0.4

These parts had two names, or shared one with another part. Each now has one name:

| Was                                                               | Now                                                               | Why                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------- |
| `chrome` state ("the chrome")                                     | `barsOpen` / reader bars                                          | "chrome" is also the bar colour token                          |
| `UpdateToast`, `.update-toast`                                    | `UpdatePill`, `.update-pill`                                      | It's a pill; "toast" was a second name                         |
| `ReaderSettings`                                                  | `SettingsPanel`                                                   | Matches `.settings-panel`; `lib/settings.ts` is the saved data |
| `ClipOverlay`                                                     | `ClipMode`                                                        | The screen is called Clip Mode everywhere else                 |
| `features/excerpt/`                                               | `features/clip/`                                                  | "Excerpt" was a second name for clips                          |
| `'vault'` (Export opened from the Clips sheet)                    | `'clips'`                                                         | "Vault" was a second name for the Clips sheet                  |
| `usePageSelect`, `.page-select`                                   | `usePageHighlight`, `.page-highlight`                             | The comments already called it the page highlight              |
| `.status-shield`                                                  | `.clock-band`                                                     | The name used in conversation                                  |
| `.scrub-preview`, `.scrub-thumb`, `--scrub-thumb`, `CARD_W`       | `.scrub-card`, `.scrub-card-page`, `--scrub-knob`, `SCRUB_CARD_W` | "Preview" also means the low-res page pictures                 |
| `beginPreview` / `setPreview` / `endPreview` ("zoom preview")     | `beginLiveZoom` / `setLiveZoom` / `endLiveZoom`                   | Same clash with page previews                                  |
| Clip Mode's toolbar labelled "Clip passage", like the Clip button | "Clip toolbar"                                                    | Two parts shared one label                                     |
| two `Skeleton` components                                         | `LookupSkeleton`, `ScreenSkeleton`                                | Two different placeholders shared one name                     |
