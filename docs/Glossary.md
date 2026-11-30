# Owl glossary

One name for each part of Owl. Use the **plain name** when you report a bug. The code name is
what to search for in the repo. Since 2.0.4 each part has a single name in code (see the renames
at the end).

## Library (the first screen)

| Plain name        | What it is                                                     | In code                                                 |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| Library           | The screen listing your books                                  | `LibraryView` (`src/components/LibraryView.tsx`)        |
| Library header    | The bar at the top with the owl, "Owl", ⚙ and Import PDF       | `<header>`, `.library-header` in `LibraryView`          |
| Library settings  | ⚙ in the library header; opens the settings panel, theme only  | "Settings" button, `settingsOpen` in `LibraryView`      |
| Owl mark          | The owl logo                                                   | `OwlMark` (`icons.tsx`)                                 |
| Import PDF button | Adds a PDF to the shelf                                        | `importButton` in `LibraryView`                         |
| Book card         | One book: cover, title, progress, ⋯ button                     | `BookCard`, `Cover` in `LibraryView`                    |
| Delete dialog     | "Delete this book?" after ⋯ or a long press                    | `ConfirmDelete` in `LibraryView`                        |
| Empty shelf       | "Your shelf is empty" when there are no books                  | in `LibraryView`                                        |
| Version label     | "Owl 2.0.4" at the end of the library (scroll down); text only | `<p>` in `LibraryView`, `VERSION` in `lib/pwaUpdate.ts` |

## Updating

| Plain name      | What it is                                                                  | In code                                                        |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Update pill     | Small "New version · Update" pill under the top bar                         | `UpdatePill`, `.update-pill` (`src/components/UpdatePill.tsx`) |
| Update tick     | The Update button folding into a magenta tick                               | `UpdateTick`, `.update-tick`, `.update-fold`                   |
| Update curtain  | The pulsing grey outline of the screen while the update loads, and after it | `UpdateCurtain`, `ArrivalCurtain`, `.update-curtain-in/-out`   |
| Screen skeleton | The grey outline drawn on the curtain                                       | `ScreenSkeleton`, `.skeleton`                                  |

## Reader (inside a book)

| Plain name      | What it is                                                                          | In code                                                                       |
| --------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Reader          | The whole reading screen                                                            | `ReaderShell`, `.reader-shell` (`src/components/ReaderShell.tsx`)             |
| Page column     | The scrolling pages                                                                 | `PdfReader` (`PdfReader.tsx`): `.pdf-scroller` › `.pdf-track` › `.pdf-page`   |
| Page            | One PDF page: its picture, sharp tiles and invisible text                           | `PdfPage`, `.pdf-page`, `.pdf-canvas`, `.pdf-detail`, `.textLayer`            |
| Table           | The background the pages lie on. Zoomed in, it shows only as the gaps between pages | `--reader-bg` behind `.pdf-scroller`; `.pdf-zoomed`, `.pdf-wide` (2.0.6)      |
| Page preview    | The low-res picture a page shows until its sharp version is drawn                   | `lib/previews.ts`, the page box's background                                  |
| Ghost pages     | Stand-in pages drawn during a very fast fling                                       | `GhostColumn`, `.pdf-ghosts`, `.pdf-ghost`                                    |
| Clock band      | The page-coloured strip behind the iPhone clock                                     | `.clock-band`                                                                 |
| **Reader bars** | The top bar and bottom bar together. A tap on the page shows or hides them          | `barsOpen` state, `barTransition` in `ReaderShell`                            |
| Top bar         | Back, chapter title, Clip, Settings                                                 | `<header>` in `ReaderShell`                                                   |
| Back button     | ‹ to the library                                                                    | "Back to Library"                                                             |
| Chapter title   | The centred title ("Chapter 12"). Tap it for the chapter menu                       | `chapterLabel` (`lib/chapters.ts`)                                            |
| Chapter menu    | The list of chapters under the title                                                | `ChapterMenu`, `.chapter-menu`                                                |
| Clip button     | ✂ in the top bar                                                                    | "Clip passage" button in `ReaderShell`                                        |
| Settings button | ⚙ in the top bar                                                                    | "Reading settings" button in `ReaderShell`                                    |
| Bottom bar      | The scrubber and the page label; page-coloured, like the strip under it             | `<footer>` in `ReaderShell`                                                   |
| Scrubber        | The slider for jumping through the book                                             | `.scrubber`                                                                   |
| Scrub card      | The floating card with a page picture and "Page n of N" while you drag the scrubber | `.scrub-card`, `.scrub-card-page`, `--scrub-knob`, `SCRUB_CARD_W`             |
| Page label      | "Page 12 of 300" under the scrubber                                                 | `scrubLabel` in `ReaderShell`                                                 |
| Live zoom       | The page column scaling under your fingers during a pinch                           | `beginLiveZoom`, `setLiveZoom`, `endLiveZoom`, `.pdf-pinching` in `PdfReader` |
| Page highlight  | The tinted block a long press puts on a paragraph                                   | `usePageHighlight`, `.page-highlight` (`hooks/usePageHighlight.ts`)           |

## Settings panel

| Plain name        | What it is                                                         | In code                                                                         |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Settings panel    | The panel the ⚙ button opens (in the library: theme swatches only) | `SettingsPanel`, `.settings-panel` (`src/components/SettingsPanel.tsx`)         |
| Clips row         | Opens the Clips sheet                                              | `onClips` in `SettingsPanel`                                                    |
| Theme swatches    | Light, Sepia, Dark, Black                                          | `THEMES` in `SettingsPanel`; colours in `index.css`, page tint in `lib/tint.ts` |
| Zoom stepper      | − / percentage / +                                                 | `Stepper` in `SettingsPanel`                                                    |
| Reading switch    | Classic / Spread, the reading mode (2.1); also in Library settings | `onMode` in `SettingsPanel`; `readingMode` in `lib/settings.ts`                 |
| Text size stepper | − / percentage / +, Spread only, in place of the Zoom stepper      | `onTextSize`, `TEXT_SIZES` in `lib/settings.ts`                                 |

## Spread mode (2.1)

| Plain name  | What it is                                                                                         | In code                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Classic     | The PDF as it is, scrolled (the reader before 2.1)                                                 | `PdfReader`, `readingMode: 'classic'`                                           |
| Spread      | The book's text set as pages you turn sideways, one page per screen, portrait only                 | `SpreadReader` (`src/features/spread/SpreadReader.tsx`), `.sp-view`             |
| Reflow      | Rebuilding a PDF page's text as paragraphs, headings, notes and figures                            | `analyse`, `readPage` (`features/spread/extract.ts`), run in the render workers |
| Book page   | One page of Spread (a CSS column)                                                                  | `.sp-flow` columns, `Geometry` in `features/spread/book.ts`                     |
| Section     | A run of up to 6 PDF pages typeset together; it ends on a full book page                           | `Sec`, `.sp-sec` › `.sp-flow`; `typeset` in `book.ts`                           |
| Page strip  | Track of sections that slides one book page per turn                                               | `.sp-track`                                                                     |
| Turn zones  | Outer 30% of the screen on each side: tap to turn back / forward. The middle shows the reader bars | `up` handler in `SpreadReader`                                                  |
| Figure crop | A figure, table or drawn equation, shown as a picture of that part of the PDF page                 | `figure.sp-fig`, `fig` blocks in `extract.ts`                                   |
| Scan strip  | A slice of a page with no text layer, margins and running heads trimmed                            | `figure.sp-scan`; `scanInfo`, `stripsOf` (`features/spread/scan.ts`)            |
| Spot        | A place in the book (page, block, character), the same in both modes                               | `Pos` in `book.ts`; saved as `pdfPage` + `pdfY`                                 |

## Look up

| Plain name      | What it is                                          | In code                                                   |
| --------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Look up pill    | The pill that appears over selected words           | `LookupPill`, `SelectionActions` (`SelectionActions.tsx`) |
| Lookup drawer   | The sheet that slides up with the result            | `LookupDrawer` (`LookupDrawer.tsx`)                       |
| Search bar      | The search field at the top of the drawer           | `.lookup-search`, "Search Wikipedia"                      |
| Context chips   | Names from the page you can add to the search       | "Add context" group in `LookupDrawer`                     |
| Lookup skeleton | The grey placeholder while a lookup loads           | `LookupSkeleton` in `LookupDrawer`                        |
| Lookup card     | The result inside the drawer                        | `LookupCard` (`LookupCard.tsx`)                           |
| Photo           | The picture at the top of the card                  | `Hero` in `LookupCard`                                    |
| Choices list    | "Did you mean…" when a name has several meanings    | `Candidates` in `LookupCard`                              |
| Section snippet | A section of a broader article that covers the name | `Section` in `LookupCard`                                 |
| Map             | The map under the summary, for places               | in `Article` (`LookupCard`)                               |
| Google link     | "Search … on Google" at the bottom                  | `WebSearch` in `LookupCard`                               |
| Refresh button  | Fetches the article from Wikipedia again            | `RefreshButton` in `LookupCard`                           |

## Clips

| Plain name     | What it is                                                       | In code                                         |
| -------------- | ---------------------------------------------------------------- | ----------------------------------------------- |
| Clip Mode      | The screen for marking a passage: tinted range, handles, toolbar | `ClipMode` (`src/features/clip/ClipMode.tsx`)   |
| Clip handles   | The two knobs at the start and end of the passage                | `.clip-handle`, `.clip-knob`                    |
| Clip tint      | The colour over the clipped lines                                | `.clip-tint`, `.clip-tag`                       |
| Clip toolbar   | The bar at the bottom of Clip Mode (Cancel, Save, Export…)       | "Clip toolbar" in `ClipMode`                    |
| Export sheet   | Turns a clip into an image, PDF or Markdown                      | `ExportSheet` (`features/clip/ExportSheet.tsx`) |
| Export options | Format, Size, Style, Image theme                                 | the segmented controls in `ExportSheet`         |
| Clips sheet    | Your saved clips for this book                                   | `ClipsSheet` (`features/clip/ClipsSheet.tsx`)   |

## Colour roles

Colours are named for what they're used for, and each theme sets its own value (`src/index.css`).
The full table, with values, is in `docs/Design.md` (2.1.1). Chrome: `--surface` (anything that
floats), `--fill` / `--fill-strong` (controls at rest / pressed), `--thumb` (selected segment),
`--line` (hairlines), `--fg` / `--muted` (ink), `--accent` (what's selected, magenta), `--cta`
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
