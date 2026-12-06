# Owl design language (2.1.1, owl accents 2.1.3.1)

Everything that isn't the page is chrome: the settings panel, library, sheets, drawers, pills and
reader bars. The page and its ink (`--reader-bg`, `--reader-ink`, `lib/tint.ts`) are the reading
colours and are out of scope here.

One idea: **chrome is the theme's ink and paper.** Every chrome colour is either the theme's paper
(a surface), or the theme's ink at some strength (text, fills, lines), plus one accent. No iOS blue,
no slate. The accent is an owl's colour picked per theme (2.1.3.1, pranjal): barn-owl gold on Light,
tawny rufous on Sepia, the gold eye of a snowy owl on Dark, tawny amber on Black. It was magenta in
2.1.1 and the ink in 2.1.2.6. Each is at least 4.5:1 on its theme's paper and surface, so it can carry
text and thin rings.

## Colour roles

Each theme sets these in `src/index.css`. Components use only these names (Tailwind `bg-fill`,
`text-accent`, …), never a literal colour, never `dark:`.

| Role            | What it's for                                                                                                                      | Light                                                                           | Sepia     | Dark                                                                            | Black     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- | --------- |
| `--bg`          | Library background                                                                                                                 | `#faf7f2`                                                                       | `#efe5cf` | `#121212`                                                                       | `#000000` |
| `--surface`     | Anything that floats: settings panel, menus, sheets, drawers, dialogs                                                              | `#ffffff`                                                                       | `#f8f0dd` | `#1c1b1a`                                                                       | `#141312` |
| `--fg`          | Ink: text, bar icons (`--tint`), primary buttons                                                                                   | `#1c1917`                                                                       | `#3b2d1c` | `#f3ede3`                                                                       | `#f3ede3` |
| `--muted`       | Secondary text, section labels, inactive segments                                                                                  | `#78716c`                                                                       | `#86704f` | `#a39d93`                                                                       | `#a39d93` |
| `--fill`        | Every control's resting background: rows, steppers, segment tracks, chips                                                          | ink 6%                                                                          | ink 7%    | ink 7%                                                                          | ink 8%    |
| `--fill-strong` | Pressed controls, the drawer grabber, skeletons                                                                                    | ink 12%                                                                         | ink 15%   | ink 13%                                                                         | ink 13%   |
| `--thumb`       | The selected segment, sitting on a `--fill` track                                                                                  | `#ffffff`                                                                       | `#fffaf0` | ink 16%                                                                         | ink 16%   |
| `--line`        | Hairlines only: bar borders, popover edges, separators                                                                             | ink 10%                                                                         | ink 14%   | ink 11%                                                                         | ink 11%   |
| `--accent`      | What's selected: swatch ring, checks, spinners, selection and clip tints                                                           | `#9a5c0c`                                                                       | `#8f4318` | `#e8b64a`                                                                       | `#e39552` |
| `--accent-fg`   | Words on a filled accent (a picked clip)                                                                                           | `--bg`                                                                          | `--bg`    | `--bg`                                                                          | `--bg`    |
| `--pill`        | The Look up pill, with `--pill-fg` (`--accent-fg`) words                                                                           | accent                                                                          | accent    | accent                                                                          | accent    |
| `--cta`         | Update, primary buttons, clip knobs, with `--cta-fg` (`--accent-fg`)                                                               | accent                                                                          | accent    | accent                                                                          | accent    |
| `--danger`      | Delete and error text                                                                                                              | `#d70015`                                                                       | `#b3261e` | `#ff6961`                                                                       | `#ff6961` |
| `--kind-*`      | Perch's section dots (2.6): `person` sky, `place` emerald, `org` violet, `event` rose (2.6.1), `term` amber; dots only, never text | sky `#0284c7` emerald `#059669` violet `#7c3aed` rose `#e11d48` amber `#d97706` | as Light  | sky `#38bdf8` emerald `#34d399` violet `#a78bfa` rose `#fb7185` amber `#fbbf24` | as Dark   |
| `--dev-hit`     | Developer mode only: a hitbox in Borders, the scanned part (2.1.2)                                                                 | `#ffd60a`                                                                       | `#ffd60a` | `#ffd60a`                                                                       | `#ffd60a` |
| `--dev-bad`     | Developer mode only: a target under 44 pt, overlapping targets, slow frames                                                        | `#ff453a`                                                                       | `#ff453a` | `#ff453a`                                                                       | `#ff453a` |
| `--switch-knob` | The knob of a switch (Scrubber, 2.2), the scrubber knob's off-white                                                                | `#ffffff`                                                                       | `#fffaf0` | `#fbf7f0`                                                                       | `#fbf7f0` |

"Ink n%" is `--fg` at that alpha. Fills are translucent on purpose: a control takes its colour from
whatever it sits on, so it can never clash with the surface (2.1's beige stepper on a white panel,
the dark themes' slate panels under warm text). 2.1.1.1 took Dark and Black a step darker (pranjal).
Accent, pill and CTA are kept as separate roles (all the owl colour since 2.1.3.2) so one can change
without touching the others. Paper on the accent is 5.0:1 or better in every theme. Ink on paper is over 15:1 in every theme. The accent is 5.0 (Light), 5.6
(Sepia), 9.2 (Dark) and 7.7:1 (Black) on surface or paper, whichever is lower. Tints of the accent (text
selection, Owl's highlight, the clip band) are the accent at 16–35%, a warm wash the ink reads through.

A book's reading progress is a 4 px accent bar (the scrubber's fill is the accent too, 2.1.3.2) on a paper track (`bg-bg/70`) along the cover's foot,
so it reads on any cover. The reader bars (`--reader-bar`, the page colour), the library and Clip
Mode bars (`--chrome`) and the scrubber keep their own roles.

2.7 adds no colour. The Storage sheet's bar splits by kind in the accent and its tints (books the
accent, page pictures 58%, lookups 30%) and `--fill-strong` for the rest. The Shelf view's ledge is
`--fill` over `--fill-strong` with one soft shadow. The Spread gallery is page, not chrome: its wall
is the page with 9% of its ink (the riffle's table is 12%), frames are the page colour with a hairline
of ink and a shadow down the wall, plaques and the chapter's wall text are ink at 60% and 72%, and the
page you were on is ringed in the accent.

2.7.5 (pranjal: the wall felt dated) gives the gallery its own room: `--gallery-wall`, a deep tone of
the theme's owl (Light walnut `#2a2017`, Sepia oxblood `#301b12`, Dark umber `#231d16`, Black
`#0d0906`), lit from above by the accent at 16% (`--wall-light`). Its words are `--gallery-ink`
(`#f3ede3`, 60% plaques, 72% wall text) and what's selected is `--gallery-accent`, the dark themes'
owl eye (`#e8b64a` on Light and Dark, `#e39552` on Sepia and Black), since Light's and Sepia's own
accents are too dark to read on it. The pinch's table is the same wall. The Chapter scrub's card is
chrome (`--surface`, `--fg`, `--muted`).

## Controls

| Control             | Look                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| Row (Clips, lists)  | `bg-fill rounded-xl`, 44 px tall, press `bg-fill-strong`. No ring.                     |
| Segmented control   | `.seg` track (`--fill`, 4 px inset, `rounded-xl`), `.seg-on` thumb (`--thumb`, shadow) |
| Stepper             | Same track as a segmented control; − value + are 36 px buttons inside it               |
| Primary button      | Owl colour: `bg-cta text-cta-fg`, `rounded-xl`, 15 semibold. One per sheet             |
| Secondary button    | `bg-fill`, same size as primary                                                        |
| Destructive button  | `bg-fill text-danger`, semibold (iOS alert style, not a red slab)                      |
| Ask button (Update) | `bg-cta text-cta-fg`, like the primary button, set apart by being a pill               |
| Close (×) button    | `bg-fill rounded-full p-2`                                                             |
| Search field        | `bg-fill rounded-full`, no border, no focus ring                                       |

Every tap target is at least 44 px (the swatches, stepper and segmented tracks are 44 px tall).

## Shape

| Radius | Token / class   | Used for                                                                                |
| ------ | --------------- | --------------------------------------------------------------------------------------- |
| 20 px  | `rounded-sheet` | Everything floating: settings panel, chapter menu, sheets, delete dialog, lookup drawer |
| 12 px  | `rounded-xl`    | Controls and cards: rows, tracks, buttons, scrub card                                   |
| 8 px   | `rounded-lg`    | Things inside a control: segment thumbs, stepper buttons                                |
| full   | `rounded-full`  | Pills, chips, round icon buttons, the search field                                      |

Popovers (settings panel, chapter menu, scrub card, update pill) have a hairline (`ring-1
ring-line`) plus one shadow (`--shadow-float`); in the dark themes the hairline does the work.
Sheets rise from the bottom over a 40% black scrim and need neither. A picture of a page (export
preview, scrub card page, book covers) keeps a hairline so white paper doesn't melt into white
surfaces.

## Type

System sans (SF Pro) for chrome, serif only for the Owl wordmark, book titles and lookup article
text. Sizes: 17 semibold (sheet titles), 15 (rows and buttons), 14 (controls, secondary rows),
13 (supporting text), 12 (section labels, uppercase, `tracking-wider`, `--muted`; captions), 11
(tiny badges). No half sizes.

## Rules

1. A new colour is a new role in all four themes, added to this table in the same commit.
2. Controls never get a ring; only floating surfaces and swatches do.
3. One accent per theme, from an owl: "selected", "asks for action" (Look up, Update, primary
   buttons) and reading progress are the accent; everything else is ink at some strength. A new colour needs pranjal's say-so.
