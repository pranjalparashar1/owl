# Learnings

What caused Owl's stutters, bugs and errors from 1.0 (PR #1) to 1.8.4 (PR #19), and the rule each one
left behind. Read this first when something breaks. Each entry is: **symptom**, cause, fix, version, rule.

Sources: PRs #1–#19 (`pranjalparashar1/owl`, formerly `Owlreader`), the project's threads, and the
1.1.1 spec. "Emulation" means Playwright Chromium emulating an iPhone 14; it is not WebKit.

## The rules, in one list

1. **No pdf.js work while a finger or momentum is moving.** Scroll, fling, pinch and zoom animations all
   hold the render queue (`RenderScheduler.scrolling` / `.held`). Any new pdf.js call goes through the
   scheduler or runs only on an explicit tap.
2. **Touch listeners are passive.** A non-passive `touchmove` makes every scroll wait on JavaScript.
3. **No CSS `filter`, `backdrop-filter` or canvas `ctx.filter`.** iOS Safari lacks `ctx.filter`, and
   CSS filters on page-sized layers are re-run while scrolling. Themes are baked into the bitmap with
   blend modes (`src/lib/tint.ts`).
4. **Move things with `transform` and `opacity` only**, on one layer, with CSS transitions (they run on
   the compositor at the display's rate). JS per frame writes at most one style.
5. **Nothing changes React state or the DOM mid-scroll** except the mount window (one
   binary search per frame, no pdf.js).
6. **The page you land on paints first.** Rank work by the landing page, ahead before behind,
   canvases before text layers, and drop work for pages you left.
7. **Never leave the screen blank.** Every page box paints its cached preview as a background.
8. **Fewer native scroll views.** On iOS every `overflow: auto` element is a scroll view. Since 1.8.5
   there is exactly one. `overflow: hidden` is still pannable by a finger on iOS: to lock an axis, use
   `overflow: clip` on a box exactly as wide as the screen.
9. **Never trust a search with extra words added.** Search the word alone; let the page's own names
   rank the senses at display time.
10. **Cache what's right, version what's derived.** Bump `LIST_VERSION` when the way a cached result
    is built changes, so stale results refetch by themselves.
11. **IndexedDB upgrades only add or delete stores.** Never rewrite `books`, `files`, `lookupCache` or
    `clips`. Test an upgrade by rolling a real database back and filling every store.
12. **Delete before you optimise** (1.8.2 rule, Musk's five steps). A feature that competes with
    reading for the main thread goes (X-Ray, 1.8.4).
13. **Emulation passing is not iPhone passing.** Every PR lists what still needs a real device.
14. **Check the whole brief against `main`** before calling a release done (1.5 shipped a third of its
    scope).
15. **A no-op update must stay a no-op.** Confirming a value that was already right must not trigger
    layout work (S12).
16. **Colours are tokens, checked in every theme.** A component names what a colour is for (`tint`,
    `pill`, `pill-fg`, `surface`), never a literal or another role's token; a theme test checks contrast
    in all four themes (R14).
17. **Owl's colours run from pink to purple** (2.0.3.5, 2.0.3.6). Not plain blue: violet #8051f2
    read as blue on the phone (R19). The Look up pill is the theme's ink in Light and Sepia and
    magenta orchid `#c0459b` in Dark and Black (white words 4.6:1, 4.1:1 or more on the page).
    Since 2.1.1 the accent for what's selected is magenta in every theme too (iOS blue and amber
    are gone, rule 33).
18. **A pinch runs at 60 Hz in JavaScript on iOS.** Anything that must look 120 Hz is drawn by the
    compositor: CSS transitions, including the short linear one per pinch step (S15).
19. **While something scales, only bitmaps show.** A scaled layer re-paints its own content at
    each new scale, so images, shadows and text under the canvases are hidden mid-pinch (S17).
20. **A zoom never throws away what's sharp.** Stretch the tiles with the page until their redraw
    lands, redraw the screen first, and spring back to where the layout will put the page, so
    nothing blurs or jumps as the fingers lift (S16).
21. **The theme is on the page before the first paint** (inline script), never set by React (R21).
22. **Testing and PRs scale with the version bump** (pranjal, 2.0.3.9). Owl has one main user, no
    sensitive data and no payments, so speed wins below a minor bump:
    - **Patch and 3rd digit** (2.0.1.5 → 2.0.1.6, 2.0.1 → 2.0.2): commit straight to `main`, no PR,
      0–10% testing (at most the spec for what changed). Deploy runs `npm run build` (tsc + vite)
      first, so a broken build never publishes. pranjal tests on the phone.
    - **Minor** (2.1 → 2.2): a PR with basic checks (build, lint, `@smoke`).
    - **Major** (2.x → 3.0): a PR with the full suite, benches, screenshots and a device pass.
    - **Always a PR with build + smoke**, whatever the digit: IndexedDB schema or upgrades (rule 11) and
      the service worker / update flow. A bad one can wipe the library or strand the Home Screen app.
    - A bad direct push is fixed forward or reverted on `main` (P12).
23. **An exit moves like its entry, in reverse direction** (2.0.4.1). Same curve, same duration,
    and it slides exactly its own height. A short exit with extra travel (2.0.3: 260 ms, 110%) spent
    its visible part in ~4 big steps and stuttered; a time-reversed curve (2.0.4) sat still for
    ~100 ms after the tap and felt laggy. Both now move on the first frame, over 21 frames.
24. **One name per part** (2.0.4): `docs/Glossary.md` lists each part's plain name and code name.
    A new part gets a name that isn't already taken, in the glossary in the same commit.
25. **A sliding layer transitions `transform` only** (2.0.4.11). The reader bars' hide also ran a
    delayed `visibility` transition (the show didn't), and on the phone the text slid apart from the
    bar's background while hiding: the sign of a slide painted on the main thread, with text snapped
    to whole pixels each frame. Visibility now flips on `transitionend`; check text and background
    offsets match frame by frame.
26. **Measure a motion bug on the phone's recording, frame by frame** (2.0.4.12–13). Emulated fixes
    (2.0.4–2.0.4.11) looked right in Chromium; the recording showed the cause: above the clock band
    iOS blurs the top bar, so only its lowest ~30% of travel is clear. The show settles there over
    ~13 frames; the hide's fast start crossed it in 1–2. 2.0.4.12's tuck under the band fixed the
    count but made the show snappier, which pranjal liked less. 2.0.4.13 keeps the 2.0.4.11 show
    and gives the hide its own curve (`--bar-exit`): from the first frame at the show's arrival
    speed through the clear part (70% of 300 ms), then out fast, fading (`--bar-exit-fade`) as it
    enters the blur. Extract with `ffmpeg -vsync 0`, track an edge per frame.
27. **A bar reaches the screen edge it slides off** (2.0.4.14, pranjal's screenshot). iOS 26 Home
    Screen apps leave a strip under the home indicator that `bottom: 0` doesn't reach; the bottom
    bar's colour stopped above it (Dark: #161616 over #121212), so it slid into a different shade.
    2.0.4.14's skirt changed nothing on the phone: content can't paint in that strip, it always shows
    the body colour. 2.0.4.15: the reader bars are the page colour (`--reader-bar` = `--reader-bg`),
    so bars, clock band, the strip and the page are one colour in every theme (sampled in a
    simulation with 59/34 px insets before pushing). Only the hairline marks the bar's edge.
    Show and hide are both `--ease-ios` 380 ms (2.0.4.11).
28. **Nothing sharp starts inside 1.45 × the top inset** (2.0.5). iOS 26's edge blur reaches about
    1.45 × the inset (the clock band's height), not 1.25 ×: the Import PDF button's top sat at
    1.41 × (83.25 px of a 59 px inset) and its top edge went soft. Its 37 px height (unset line height)
    also centred it on a quarter pixel. 2.0.5: the library header row starts at
    `round(up, 1.45 × inset, 1px)` and is shorter by the same amount (header height unchanged), the
    button is a fixed 36 px, so it spans 90–126 px. Check in the 59/34 simulation at 3×.
29. **A pinch lands where its preview shows, not where the unscaled column is** (2.0.6). iOS also
    pans the scroll box with two fingers mid-pinch (`touch-action: pan-x pan-y`); the commit
    read the focal point from the unscaled layout, so a pan of Δ landed Δ × (zoom − 1) away,
    pages apart after several big pinches. The commit now inverts the track's transform (origin,
    scale, landing shift), and the restore ends any native drag or momentum (overflow hidden for
    one layout) so iOS can't keep the old offset in the new layout. Chromium doesn't pan with two
    fingers: `zoom-2.0.6.spec.ts` drags the box itself.
    2.0.6.6: pinches turned choppy on the phone (2.0.6.5) with no difference in a Chromium trace
    against 2.0.5 (same raster, paint and style counts mid-pinch). The iOS-only suspect is the
    overflow toggle after every zoom, which makes WebKit rebuild the scroll box's layers; it now
    runs only when the box scrolled in the last 100 ms (momentum really running).
    2.0.6.1: that momentum stop (overflow hidden) also ran with a finger still panning, and iOS
    then cancels that finger's touch, so a second finger saw only one touch and couldn't pinch
    (pranjal). Never toggle a scroll box's overflow while a finger is on it. A second finger
    now starts a pinch from any touch event, and a pinch over a zoom still landing commits that
    zoom first (`flushSync`).
30. **Zoomed in, you pan the page, not a picture of it** (2.0.6, pranjal). Once pages are wider
    than the screen the track has no side padding (`.pdf-wide`) and the box doesn't rubber-band
    (`.pdf-zoomed`: `overscroll-behavior: none`), so the background only shows as the gaps
    between pages.
    2.0.6.4 took both out again (an A/B for pinching on a moving page) and big zooms skipped
    pages again on the phone, so the page-jump fix needs them (likely the bounce: a rubber-banded
    offset read as the landing spot). 2.0.6.5 put them back. Keep them together.
31. **Native momentum stays native** (2.0.6.2 → 2.0.6.3). WebKit drops every touch event of a
    touch that stops a native momentum scroll in an overflow box (its layout test
    `no-touch-events-when-stopping-momentum-scroll-in-overflow`), so a pinch on a gliding page
    never reaches Owl, in every version. 2.0.6.2 replaced every fling with Owl's own glide (track
    slid by a CSS transition, offset moved on landing) so touches got through; on the phone
    scrolling turned "extremely janky and stuttery" and it was reverted the same hour. Don't
    replace iOS's momentum to fix a gesture; a pinch on a moving page needs the page stopped first.
32. **Spread mode keeps its own rules** (2.1). Reflow runs in the render workers (fonts are only
    known after the operator list loads, so italics need `getOperatorList`). A section ends on a
    full book page: it borrows the next run's start and the next section begins where that
    page stops; only a section built backwards, up to a known start, can end short. A relayout
    (text size, screen size, mode switch) keeps the spot being read (`anchorRef`), not the new
    screen's top, or the saved spot creeps back every time. `getClientRects` ignores
    `overflow: clip`, so count what a section shows from its kept pages, not from what's laid
    out. Portrait only (pranjal): a Home Screen app can't lock rotation per mode, so landscape
    shows the same single page, centred. Text from a PDF lies (2.1.0.1): some ebook PDFs map a
    ligature glyph (fi, fl, ffi) to a control or private-use code, which shows as nothing
    ("nancially"), so the letters come back from the glyph's name or its width in the operator
    list (`ligaturesFrom`); a line-end hyphen after self-, well- etc. is a real one and stays. A new
    text object is not a new word (2.1.1.1, "re flected"): some ebooks restart the text (BT, Tm)
    mid-word at a ligature, so `holesOf` tracks where the text is and breaks words only where
    the baseline moves or the text jumps (0.15 em). Spread has no pinch for text size since 2.1.1.1 (pranjal);
    the text size stepper sets the size (2.7: a pinch closed opens the gallery). 2.1.2.1 (pranjal's Classic vs Spread screenshots): display fonts
    have a Th ligature too, wider than any f-ligature, so a heading read "e deal"; holes up to 6
    f-widths at a word start are tried as Th against a word list. A big number over a title is
    the chapter's number, not a page number. Same-specificity CSS: `.sp-h` came after
    `.sp-center`, so centred subtitles sat left. iOS left justified Spread unhyphenated with wide
    gaps, so English text gets soft hyphens from TeX patterns (`hyphen`, lazy, en only) and a Pos
    counts characters without them (`plainLen`). An emoji is a tiny image in the line: too small
    for a figure, dropped, and its gap split the line into a new paragraph; `inlinePictures`
    turns it into a U+FFFC run drawn inline. A line-end hyphen can be a compound's (2.1.2.2, "Twitter-|deal"
    read "Twitterdeal"); hyphenation patterns can't tell, so the page's own words decide: the
    joined word set whole elsewhere means a break, the pair set mid-line or a name the page sets
    whole (Twitter, then deal) means a compound (`pageWords`). That missed the real book (the page
    never set "Twitter" alone), so 2.1.2.5 (pranjal chose it: any PDF, any language) reads the
    whole book's words once in the background (`vocab.ts`, saved per book in Cache Storage, sent
    to the render workers) and lays the pages out again at the same spot: the joined word in the
    book means a break; both halves and never joined means a compound; same at a page break.
    Under 3000 words (a short paper) the page's guess still decides. Selection in Spread: iOS ends a word at a
    soft hyphen, so a long press selected one syllable. Widening the selection afterwards
    (2.1.2.7) didn't hold: iOS put its syllable back on release ("mo" of moment). 2.1.2.8 takes
    the soft hyphens out of the touched word on pointerdown (`unhyphenateAt`), before iOS picks a
    word, unless that word is broken across lines. Spread's own highlight bars (2.1.2.7) were
    dropped at pranjal's request: iOS's native selection highlight is the one to keep. Why iOS showed
    no highlight on parts of a page (2.1.2.9, from pranjal's screen recording): it highlights
    nothing in the part of a paragraph that runs on from an earlier CSS column; words in the
    paragraph that started on that page highlighted fine. Spread now cuts such a paragraph into
    two elements at the page edge (`splitAtColumns`), with greedy lines (`text-wrap: wrap`, not
    pretty) so the cut keeps every line, the first part's last line justified, and a word
    hyphenated across the edge moved whole. Soft hyphens have empty but placed boxes: search by
    position, not width, or a binary search over characters lands a column late.
33. **Chrome is the theme's ink and paper plus one magenta** (2.1.1, pranjal: "the settings panel
    doesn't match the theme"). 2.1 had three accent hues (amber in Light and Sepia, iOS blue in
    Dark and Black, magenta for Update), opaque beige controls on a white panel, and slate panels
    under warm text, where the selected segment was darker than its track. Controls are now ink
    at low alpha (`--fill`), so they match any surface they sit on; one segmented look
    (`.seg`, `.seg-on`); radii 20 / 12 / 8. The spec is `docs/Design.md`: read it before any
    chrome work, and add a role there before using a new colour.
    2.1.0.2: some PDFs give a space or an invisible mark instead (pdf.js then splits the item
    or drops the glyph), so `repairText` lines the operator list's glyphs up with the text and
    fills every glyph that painted ink but gave no letters, choosing by width and by which
    choice makes known words across the book (one "often" settles a font's ft glyph). Spread
    is set in Literata (bundled, variable weight 340 in every theme since 2.2.9: the weight changes letter widths, so line breaks), loaded before any
    layout. A drag frame still queued when the finger lifts must be dropped, or it lands after
    the turn starts and pins the page mid-turn.
34. **Every tappable part has a name, checked by the build** (2.1.2). `scripts/check-parts.mjs`
    runs first in `npm run build`: a `<button>`, link, input, role'd element or tap handler
    without `data-part`, or a `data-part` that isn't a plain name in `docs/Glossary.md`, fails
    the deploy. Developer mode (7 taps on the version label) reads the same names off the live
    DOM; it's a lazy chunk behind `localStorage['owl.dev']`, so with it off Owl adds no listeners.
    Its scanner stops taps with capture listeners on `window` (passive for touch, rule 2), so a
    page can still scroll under it. 2.1.2's audit found 10 targets under 44 pt and the ⋯ button
    overlapping its book card; `tests/e2e/dev-2.1.2.spec.ts` lists them and fails on a new one.

35. **Links out of a Home Screen app go to Safari, not the in-app sheet** (2.1.2.3, pranjal: "comes
    back to Owl, Owl freezes completely" after Read this section on Wikipedia). On iOS a
    `target=_blank` link in a standalone web app opens Safari's in-app sheet over it, and coming
    back from that sheet is a known way to leave the app hung (WebKit 256280, 259492; Apple forums
    658613, 687531), so `externalLink()` (src/lib/external.ts) gives iOS 17+ Home Screen apps an
    `x-safari-https://` link instead: Owl is just backgrounded, like any app switch. Safari tabs
    and other browsers keep `_blank`. The update check on return now waits 4 s rather than
    racing the resume. Found on the way: a Spread scan in a column narrower than its margins
    gave `stripsOf` a zero or negative strip height and looped forever; strips are now at least
    1/50 of the page. Emulated Chrome can't show the in-app sheet: only the iPhone proves it.

36. **Spread forgets a finger whose lift never came; the pill moves off the words** (2.1.2.4,
    pranjal: after the Look up pill showed in Spread, "the only thing that works is selecting
    text"). Spread counted fingers in a map keyed by pointer id. When iOS's text selection took a
    touch over, its pointerup never reached the page, the id stayed, and every later touch
    counted as a second finger: a "pinch" that never ended, so no swipe or tap turned a page.
    A primary pointerdown now clears the map (no other finger can be down), and ups are heard on
    `window`. A tap with a selection up clears it itself instead of trusting iOS to. The pill
    floats at the screen's foot, so words selected there were covered: it now goes to the top
    (below the inset blur, rule 28) when the selection reaches its zone. Tests:
    `pill-2.1.2.4.spec.ts` (the stuck finger fails on 2.1.2.3).

37. **A page can't tell its own body size; the book can** (2.1.3.6, pranjal's Optimus page: captions
    set as full-size justified text, the watermark "OceanofPDF.com" run on to a caption, the second
    picture on the next screen). Spread took the body size from the size most of the page's
    letters used. A figure page's most letters are its captions, so they passed for body text and
    the pictures were scaled up to match. The book's words pass (`vocab.ts`) now also counts
    sizes and short lines; a page with under 600 body letters takes the book's size. A short line
    on 30% of pages or more (8+ pages) is a stamp and goes, unless it ends a sentence (a
    paragraph's last words can repeat too: the novel fixture's did). A web address alone on its line goes
    if the book sets it on 2+ pages, anywhere (2.1.3.7: the real book stamps OceanofPDF.com only at
    some section ends, under the 30%). At any size (2.1.3.13: it also sets a huge unseen copy, which
    the title guard kept as a heading once the small one went). The real cause, found on
    the real file: its section ends have a page of nothing but the stamp; with the text gone the
    page took the scan path and came back as a page-wide picture of the stamp. A page whose text
    was all stamps is now empty (2.1.3.14). Test filters on the real PDF before shipping. A line centred under or over a picture
    is a caption even at text size, and a line hugging a picture at the page's foot isn't a
    footer. A short italic line before a paragraph is a subheading. WebKit's columns ignore
    `break-after: avoid`, so `keepTogether` measures: a heading or picture left at a page's foot
    without what follows moves to the next page, and a picture shrinks (to 60% at most) so its
    caption fits beside it. A picture keeps its width next to the text's (3/4 of the page).

38. **A riffle is tied to the finger, not a speed** (2.2 → 2.2.1, pranjal: "replicate the feeling
    of riffling through pages"). 2.2's shuttle (rate control: the farther, the faster) was replaced
    the same day: in a real book the pages move with the thumb, so the same travel must always
    give the same page and coming home gives back the first one. Hold the folio (`.sp-grip`,
    280 ms) and the page draws back onto a table (`[data-book]`: `.sp-book` at 0.9 scale, the
    unread pages as stacked edges on the right, `.sp-edges`, as thick as what's left). Travel left
    (2.2.4, pranjal: left and right only; it was the up-left diagonal) gives pages = d/16 + ((d − 80)/60)², so 80 px is
    5 pages and 400 px about 53; each page flicks over in 120 ms and a fast riffle retargets the
    slide mid-flight. Pages not laid out yet clamp until `tend` builds them. Letting go stays put
    and the shell's back chip returns to the start (`onRiffled`). iOS long-presses select the
    nearest words even off unselectable chrome, so the grip cancels its own `touchstart`.
    **Haptics the Kiron way** (2.2.2, pranjal: "they've been done in Kiron"): a page can't call
    a vibration on iOS, and the hidden `<input switch>` clicked from script (2.2.0) plays nothing:
    WebKit needs the user's own activation (bug 285120). What works is a real, invisible switch
    stretched over the control (`HapticSwitch`, `.hx`, opacity 0, never `appearance: none`), so the
    finger itself flips it and the tap carries on to the control. That ticks on taps only: the
    folio grip, the back chip, the Scrubber switch. A hold, a drag or a timer never flips it, so the
    riffle's start and its pages can't tick. The grip can no longer cancel its `touchstart` (the
    switch needs the touch); a `selectstart` while a finger is on it is refused instead. 2.2.3 (pranjal: "doesn't
    trigger when pressed, triggers at random points"): two causes. A real switch follows a finger
    that slides on it, like the thumb of an iOS switch, and ticks each time it crosses its middle,
    so riffles and swipes starting on the folio ticked at random; the grip now cancels its own
    `touchmove` once the finger moves 6 px or the hold catches. And the script-clicked hidden switch
    still in `lib/haptics.ts` ticked whenever a call happened to land inside a touch's activation;
    it's gone (only `navigator.vibrate` is left). A press can't tick: a switch flips on release. 2.2.5 (pranjal: the back chip
    ticks, the long press doesn't): WebKit plays a switch's tick on every visual flip during a
    drag (`updateIsSwitchVisuallyOnFromAbsoluteLocation`, commit bb91f7e), from where the finger is
    against the switch's box. So the riffle steers the grip's switch: on each `touchmove` it is
    moved under the finger, kept on the side the switch is on, and moved to put the finger on its
    other side when a tick is due (hold caught, a page went by). A resting finger still sends
    tiny moves, so the hold ticks at once. Untestable off a real iPhone (Chromium's switch doesn't
    track drags); if ticks turn random again, that move is the cause. 2.2.6 (pranjal: ticks only when
    riffling slowly): the switch was steered on `touchmove` only, but WebKit can judge it on the
    pointer move that comes first, against the box the last move left, so a fast finger crossed it
    at the wrong moments. It's now steered on both, the finger sits at the far ends (8% / 92%), and
    flips are spaced at least 45 ms (about 22 ticks a second; a tick due over 140 ms ago is
    dropped), so a fast riffle purrs instead of piling up flips the Taptic Engine drops. 2.2.8 (pranjal: "hit
    or miss"): WebKit's first flip of a drag isn't at the switch's middle but 40% of its width past
    where the drag began (`CheckboxSwitch::updateIsSwitchVisuallyOnFromAbsoluteLocation`), and the
    drag begins at the touch point in the 96 px grip. So 8% / 92% of an 80 px box never crossed for
    a thumb on the folio's right half (switch off) or left half (switch on): no hold or page tick
    for that whole riffle. The box is now steered 400 px to one side of the finger, so every flip
    crosses; it's steered on `touchmove` only (the only move the switch reads); the hold's tick waits
    for the first move instead of expiring after 140 ms. Riffling also found a bug normal turning hit: a section that
    ended on its run's last words made the next section empty, so the book stopped (fixed in
    2.2.0's `build`). Classic's scrubber switch (off) shows the native scroll indicator and never
    caps iOS's fling.
39. **Never measure a page inside a transform** (2.2.7, pranjal: words scrambled after riffling).
    Every Spread page cut (`splitAtColumns`, `keepTogether`, `columnCount`, `posAtColumn`) reads
    client rects against the page width, and client rects are transformed. Sections the riffle laid
    out while the book was drawn back (`.sp-book` at 0.9) measured 10% short: 16 pages for 18,
    paragraphs cut at the wrong lines, too few pages kept, so words were lost or drawn over the next
    section. New sections are now laid out in `.sp-stage` (outside `.sp-book`, never scaled) and join
    the track in `place`; the landed page is read after the book's 320 ms return. Any future
    zoom or scale on the reader must keep layout out of it.

40. **The theme is for the page and its text, never its pictures** (2.2.9.1, pranjal: image colours
    changed with the theme in Classic and Spread). `tintCanvas` inverted every image the photo test
    called a "figure" (charts, diagrams, colour art on white) with the page, Sepia multiplied every
    image warm, and kept photos were dimmed. Now every raster image is copied back from the untinted
    render in every non-Light theme, undimmed. Only an image covering 70% or more of the page that
    isn't a photo (a scan: the image _is_ the page) takes the theme. Image masks are ink and still
    invert; vector drawings are page, not images, so they follow the theme too. Thumbs re-keyed
    `images7`.

41. **Read the update state from the registration, not from events** (2.2.9.11, pranjal: updates
    only showed after a close and reopen). workbox-window's `waiting` event fires only for installs
    it saw start. On iPhone, WebKit starts its own update as the app launches and the 6 MB precache
    takes seconds to download, so the install was already running when Owl registered: it
    finished unseen, later checks found nothing newer, and only the next launch (a worker already
    waiting) showed the pill. Workbox also stops listening after its first "external" update, so a
    third release in one session never showed. `pwaUpdate.ts` now reads `reg.waiting` after every
    check and every worker state change. Reproduced in Chromium by starting the update before the
    app registers, with precache downloads slowed.

42. **A page lands from where it is, at the finger's speed** (2.4, pranjal: Linear's playbook study).
    A released swipe always ran the same 340 ms curve, so a flick slowed the instant it was let go,
    and a touch mid-turn jumped to the turn's end. `landing()` sizes a turn by the square root of
    what's left (a tap's full turn is unchanged) and steepens the curve's first control point so it
    leaves at the finger's speed; `interrupt()` holds a running turn where it is on screen. A turn
    stopped by a touch is reported when the next landing ends.

43. **Opening a book lands on the word, not the paragraph** (2.4). Spread saved only `pdfY`
    (rounded to 3 decimals), so reopening turned it back into a paragraph's start, often a page
    early. `progress.spot` keeps the exact block and character with the `pdfY` it was saved with;
    Spread uses it while page and `pdfY` still match. `spot-2.4.spec.ts` checks the first words on
    screen survive bars, theme, text size, rotation and reopening. Safari's `hanging-punctuation`
    hangs a page's first quote a few px left of its column, so every column test in `book.ts`
    allows `HANG` (16 px; was 1).

44. **A tap never freezes a moving page; a burst never outruns the layout** (2.4.1, pranjal: the
    spine looked "stuck" at a quarter or three quarters while tapping fast, and taps stopped working
    until the thumb paused). 2.4 held a running turn still the moment any finger touched it, so in
    a burst the page sat frozen for every tap's ~70 ms down time and moved between them: a strobe
    at the same phase each time (Chromium: 56 of 122 mid-turn frames still, at 0.62/0.75 of the
    width; 0 after). Now a touch catches a moving page only after `CATCH_MS` (100 ms) or when it
    starts to drag; a tap retargets the turn from where it is. Separately `go` only called `tend`
    when a turn landed, and each tap restarts the turn, so a burst ran off the end of the built
    sections (screen 27 of 35 on novel.pdf) and every tap bounced. `go` now tends at once. A touch
    that lands on a moving page (`caught`) can't select, call up a menu or unhyphenate a word, so
    no Look up from catching a page.

45. **Never put a haptic switch where a scroll can start** (2.4.2, pranjal: scrolling the library
    kept opening books). 2.3 put an invisible iOS switch over every book cover for the hold's tick.
    WebKit's `CheckboxSwitch::handleTouchEvent` calls `setDefaultHandled()` on the touchstart, and
    `EventHandler` counts a default-handled touch as swallowed (`defaultPrevented() ||
defaultHandled()`), so iOS doesn't scroll that touch; on touchend it returns true unless the
    thumb came back, and `CheckboxInputType` then dispatches a simulated click, which bubbled to the
    Book card and opened the book. Only small controls and the folio (no scroll there anyway) keep
    a switch. The Book card hold has no tick, as before 2.3; `lib/holdTick.ts` is gone.

46. **A run built backward reads on into the next; it doesn't stop at its PDF page** (2.4.4, pranjal:
    four lines of a paragraph on a page, the rest over the page). Spread opens (a reopen, a jump, a new
    text size) laying out from the start of a run of PDF pages, and since 2.1 the run before it was
    built to end exactly there, so its last page held only the words before that PDF page and stopped
    short, mid-paragraph. Now it's laid out reading on, kept to the pages that start before the next
    run (`build(…, upTo)`), so its last page is full; when that page runs past where the next section
    begins, `tend` lays the sections after it out again from its end as a turn heads into it.

47. **An EPUB is Spread's book blocks, not a second reader** (2.5, pranjal: EPUB alongside PDF). An
    EPUB has no pages, so `features/epub/epub.ts` reads its spine documents straight into the
    `PageFlow` blocks Spread already sets from a PDF (headings from h1–h6 or a class's font size,
    italics and centring from the book's CSS classes, captions, footnotes, verse lines after a `<br>`,
    lists, tables as lines, pictures as `src` figures), and cuts them between blocks into pages of
    about a screen of text (`PAGE_CHARS`). Everything Spread does then works on an EPUB unchanged:
    turns, the riffle, chapter openers, folios, the scrubber, the saved spot, Look up, Clip Mode. A
    block's y0/y1 are its share of its page's characters, so a `ClipRange` and `pdfY` work as they
    are, and Clip cuts at the letter (`lineY` returns a character's place), snapped to whole words.
    The ZIP is read with the browser's own `DecompressionStream('deflate-raw')`, no library. Pages
    never move with the text size (a bigger size shows leaf dots, as a PDF page does). No Classic,
    Zoom, Open in browser, Original image, PDF export or Mini-PDF for an EPUB: they need PDF pages.
    A picture is laid out only once its size is known (`getFlow` awaits `size`), or a page reflows
    under the reader. DRM-locked EPUBs (chapters listed in `encryption.xml`) are refused at import.

48. **A saved position is written whole, never merged** (2.5.1, audit H2/H3). Classic wrote only the
    page and the store merged it into Spread's last `pdfY` and `spot`, so Classic reopened mid-page.
    Every reader now reports the whole position and `updateProgress` replaces it. An EPUB's pages
    are derived (`PAGE_CHARS`, the parser), so its progress and clips carry `flow`, a fingerprint of
    the book's page cut; another cut opens at the chapter's start and hides Export on stale clips.
    EPUB text is never put in the DOM as HTML (blocks of runs, `textContent` only), which is what
    keeps scripts and handlers out: keep it that way (`hostile.epub` test).
    2.5.3 (pranjal: a PDF reopened at its chapter's start): `openAt` keeps the screen inside the saved
    page's columns (`pageColumns`), so an exact spot that isn't found can't fall back to the run's
    first screen. Book-independent on purpose (pranjal: one real PDF would overfit).

49. **A typeface is matched by x-height and page colour, not by name or size** (2.5.5, pranjal: serif
    or sans, nothing more). Sans is the device's own (`system-ui`, SF Pro on an iPhone: native, no
    download, variable, so any weight is real). At the same px it read about 7% bigger than
    Literata, wider, and justified lines opened gaps, so `font-size-adjust: ex-height 0.507` gives it
    Literata's x-height, and then Regular (400) inks a page as Literata at 340 does. Line height,
    margins and the text size steps stay the same, so a switch is only a relayout at the same spot
    (`face` in the open effect's deps, like `fontPx`). Saved spots and clips are blocks and characters,
    and an EPUB's page cut counts characters, so none of them move with the face (`face-2.5.5.spec.ts`
    reads the same words in both faces at 80, 100 and 160%). The cloud has no SF: shots stand in Inter.
    2.5.5.1 (pranjal: Sans needs room to breathe): iOS tracks SF tight at reading sizes, so Sans gets
    `letter-spacing: 0.02em` and more leading (`LINE.sans` 1.65, Serif stays 1.5; the line height is
    part of the geometry, `geo.lh`, never CSS alone, or pages end mid-line). While Settings is open
    the reader is `inert`: no touch, selection or focus reaches the page behind it.

50. **A picture across a page break is two halves, joined** (2.5.5.1 / 2.5.5.2, pranjal's page 611:
    a photo under a chapter title showed as a thin strip, the next one cut off). Books made from
    ebooks draw such a picture whole on both pages, shifted, and let each page cut it: at the page's
    edge, or (pranjal's real pages) with a clip at the text area, so each page shows exactly its
    half. 2.5.5.1 drew it whole from one page past that page's edge, which only works without the
    clip: on the real book the clip left a blank, and the photo-only page (no text) went to the scan
    path anyway. 2.5.5.2: `marksFrom` keeps the clip box on each image; an image running more than
    `OFF_EDGE` past the page's top or foot is a half (`runsOver`), cut to what shows (`shownOf`),
    never merged with the next picture down or with a caption beside it, and its block marks `on`
    / `from` with the cut edge left unpadded. A page with such a half is never a scan. `assemble`
    joins a page's last `on` figure with the next page's first `from` figure of the same width into
    one piece (`data-parts`), and `drawSec` draws each half and stacks them on one canvas. The
    figure's place (and a clip of it) is its first half's page. Test: `pagebreak.pdf`
    (`make-pagebreak.py`, now with clipped photo-only pages), `pictures-2.5.5.2.spec.ts`.

51. **What a line is (heading, subtitle, caption) depends on seeing it whole** (2.5.5.21, pranjal's
    pages 608 and 617). Four causes, one pass: (a) a lost ligature's item ("\0" for "Th") gives its
    letters to the next item, which kept its own start, so a glyph-wide gap split "Twitter, Thursday"
    into two lines: the item now starts where the glyph did. (b) A page with too few body lines took
    its margins from its own lines, so its widest centred line wasn't centred: there a line is
    centred when it shares its middle with the others (`margins().centred`). (c) Centred lines stood
    alone; now lines set alike and close join when they are display text (heading size, small,
    italic or bold and short, or under a picture): a wrapped title, a broken subtitle, a two-line
    caption. Plain body-size roman lines (verse) still stand alone. A short centred italic block
    under a title is its subtitle. (d) A photo with a short caption (8-40 characters, images over
    30%) was taken for a scan: trimmed by ink (a dark photo's columns pass for a spine shadow, so
    its side was cut) with the caption and the "OceanofPDF.com" stamp drawn in the crop. A scan is
    now a page image (no text and over 60% image, or over 90% with a little text); small lines don't
    hug a photo (only drawings, for their labels), so its caption is text. Test:
    `roles-2.5.5.21.spec.ts` (`opener.pdf`, `make-opener.py`).

52. **A feature that reads the book takes text from the reader, never a second PDF** (2.6 Perch,
    pranjal). X-Ray's spec put pdf.js inside its worker; that is a second copy of the book in RAM
    (on top of the main thread's and the render pool's, M10) and can't read an EPUB. Perch's worker
    takes plain text from `getPageText(n)` and returns names. A background read asks for
    `{ idle: true }`: Classic queues it in the scheduler's idle slot (rule 1); Spread reads raw text,
    never `getFlow` (which lays out a page and keeps it); an EPUB reads its blocks. Line breaks go
    before tagging, or "Jensen / Huang" across a wrap isn't a name. compromise takes "Santa Clara"
    for a person (Clara): a person you're "in" is a place. Test: `perch-2.6.spec.ts`.

53. **A name means what the book means by it** (2.6.1, pranjal: "Musk" in the Elon Musk book opened
    the article on musk the scent). A page is too small to tell: Perch reads the chapter so far and
    joins a lone surname to the full name it stands for there, or in the title or author line. A
    Perch tap knows the name's kind and the chapter's other names, so an article of the wrong kind
    that mentions none of them gives way to ranked choices (never cached: a plain search for the
    word still gets the article). A capital at a sentence's start is a name only once the book has
    used it as one. Test: `perch-2.6.1.spec.ts` (`musk.pdf`).
54. **A pinch's speed is read over time, not between events; a scaled page reports nothing** (2.7,
    pranjal: Storage back, library views, the Spread gallery). Each finger of a pinch sends its own
    pointer event, often in the same millisecond, so the scale's speed between two events came out
    huge and a slight pinch opened the gallery as a "flick": speed is read over the last 100 ms. The
    gallery's pinch shrinks `.sp-book` under the fingers, so a turn landing meanwhile would read its
    lines' rects scaled (rule 39): `report` waits (`pinched`, `reportLater`) until the page is full
    size. Only gallery pages near the screen are drawn (one draw per page, cancelled once no page
    wants it), and a page far off lets its picture go, so a 600-page wall costs a few screens of
    pictures. A React state updater must be pure: one that also emptied a shared queue ran twice in
    dev and lost every change. Test: `gallery-2.7.spec.ts`.
55. **A view changes by flying the real thing on the GPU, never by building or laying out mid-motion**
    (2.7.1, pranjal: the pinch into the gallery stuttered; "use the phone's graphics engine"). 2.7 did
    its work while things moved: a scale written to `.sp-book` each pinch step (a layer made
    mid-gesture; Chromium re-rastered it every step), the 600-page wall built only after the fingers let
    go (the page shrank away and the wall came ~0.4 s later at 4× CPU), the whole wall (tens of
    thousands of pixels tall) scaled 3.7× to leave, and the picked page laid out during that exit (0.5
    s and 3.3 s main-thread stalls: every frame of it dropped). Now the book is a layer from the moment
    two fingers land and only Web Animations move it (`flight.ts`: one linear glide a step, rule 18; no
    style transform is ever written). The wall is hung out of sight during the pinch (`shown` false,
    rendered in time slices; pieces off screen are `content-visibility` boxes of `--piece-h`). The
    gallery sits beside `.sp-view` (z 45) so the lifted page (z 46) flies over it into its own frame,
    then hands over to the frame's decoded picture. A picked page is laid out under the wall first, then
    flies out; `tend` and `report` wait while `pinched`, and the wall re-renders only once the page has
    landed. 4× CPU, 600-page PDF: pinch raster jobs 208 → 13; flight in 15 → 3 dropped frames; flight
    out 36 dropped, 0 shown → 1 dropped, 27 shown. Chromium isn't the iPhone's compositor: the feel is
    checked on the phone. Test: `flight-2.7.1.spec.ts`.
56. **What a view opens on is drawn while the gesture that opens it is still going** (2.7.2, pranjal:
    the gallery took half a second to bring its pages). 2.7.1 asked for the wall's pictures only once
    the page had landed, and Spread's render pool ranked them from page 1 (Spread never set its
    `ranker`), so a screen above the wall was drawn before the one you see, one picture at a time: the
    wall came up empty and filled in 0.2–0.7 s later (1–3 s at 4× CPU). Now the pages the wall opens on
    (`openingPages`, `wall.ts`) want their pictures from the moment the fingers start closing (in the
    worker: rule 1 holds pdf.js on the main thread only), the pool ranks by the page mid-screen, every
    picture is kept in IndexedDB (`thumbs`, as `wallTheme`, beside Classic's, so Storage counts and
    clears them), and resting on a page 1.2 s draws its wall's pictures one at a time behind Spread's
    own work (a touch lets them go). A page picked cancels pictures still to draw, so its layout goes
    first. 4× CPU, 600-page PDF, pinch straight after turning: frames on screen with their picture as
    the wall comes up 0/15 → 15/15; frames dropped: pinch 8 → 3, wall opening 11 → 2. Test:
    `gallery-2.7.2.spec.ts`.
57. **A tick mid-gesture needs a switch under a finger, and only a later finger can be given one**
    (2.7.3, pranjal: a haptic as the pinch opens the gallery). iOS ticks only when a finger drags a
    real switch past its middle (2.2.2–2.2.8, the Folio grip). A pinch's first finger lands on the page
    before Owl knows it's a pinch, so a switch is laid over the page only while one finger is down
    (`.sp-pinch-hx[data-armed]`): the second finger lands on it and is steered like the grip's. The
    switch flips (one tick) when letting go would open the gallery, and back if the fingers open
    again; that state latches (`pinch.open`, off only past `PINCH_FLICK`) so it never buzzes at the
    line, and letting go after the tick always opens. Two fingers landing in the same instant both
    miss the switch (no tick). Unverified on the iPhone.
58. **A pinch is driven from the main thread, so nothing else may run there while it moves; and a
    switch ticks only 200 ms into a touch** (2.7.4, Bond, pranjal: the pinch into the gallery still
    stuttered and its haptic didn't fire). Each pinch step is a new Web Animation made in a pointer
    handler: the GPU fills in between steps, but a busy main thread holds the page and then it jumps.
    2.7.3 built the 600-frame wall, laid it out (`offsetTop` in its layout effect), forced a layout on
    every finger move (the switch's steering) and JPEG-encoded pictures, all mid-pinch. The wall is now
    hung while the reader rests on a page (`rest`, `visibility: hidden`, after the rest's pictures are
    drawn) and a pinch only re-aims it; the table, shadow and wall are put up when two fingers land
    (the full-size page hides them) instead of on the first moving frame; picture encoding under the
    fingers is one per frame, after its step (`pinchSlot`). Haptic: WebKit (`CheckboxSwitch.cpp`)
    follows a finger on a switch only from 200 ms after it lands (`switchHeldDelay`), starting from
    the switch's `checked`, and clicks it (checked flips, a tick plays) when the finger lifts with it
    not back where it began. 2.7.3 steered by `pinch.open` alone, so after one opening pinch the switch
    was on and later pinches ticked at random or not at all. Now the side is relative to `checked`
    (`phxBase`), and a pinch that won't open disables the switch before its finger lifts. An opening
    pinch ticks as it crosses the line if 200 ms have passed, else as the fingers let go. Two fingers
    landing in the same instant still miss the switch. Test: `gallery-2.7.4.spec.ts`; feel and tick
    are iPhone-only.

59. **An EPUB is opened by what it is, not by what it's called, and read as it was written** (2.7.5.2,
    Bond, pranjal: EPUBs failed on several people's phones). Opening: a book is a PDF or EPUB by its
    first bytes (`kindOf` in `importBook.ts`), so "Book.epub.zip", no extension or a wrong type still
    import. `zip.ts` reads ZIP64 (Java and .NET zippers write it even for small books), falls back to
    the local headers when the central directory is cut off, takes an EPUB folder zipped on the way
    (Apple Books keeps EPUBs as folders; everything under "Book.epub/"), finds names stored
    percent-encoded (a whole chapter went missing before), and inflates in script (`inflate.ts`)
    where the browser has no `DecompressionStream('deflate-raw')` (iOS before 16.4). Text is decoded
    in the encoding its prolog or `<meta charset>` names (`decodeText`; Windows-1252 read as UTF-8
    was "caf�"). Reading: a list's marks follow its CSS and attributes (`list-style-type: none`,
    a nav's lists, `start`, `value`, `type`, alpha and roman; `listMark`), an `<li><p>` keeps its
    number on its line, a heading sized in px, pt or keywords counts, `<canvas>` fallbacks and
    `epub:case` are skipped (the switch's default is read), SVG tspans get a space, and Arabic,
    Hebrew, Persian and Urdu lines run right to left (`rtl`, `.sp-flow[data-dir='rtl'] > *`; the
    columns and turns stay left to right). Import asks PDF or EPUB, so iOS's picker and its search
    show only that kind. Corpus: IDPF's 23 epub3-samples parse the same or better. Tests:
    `epub-2.7.5.2.spec.ts`, fixtures from `make-quirks-epub.py`.

60. **Nothing invisible may sit under a finger that could be pressing to select** (2.7.5.4, Bond,
    pranjal: "Lookup has been frozen in Spread"). 2.7.3 armed the pinch's haptic switch over the
    whole page as soon as one finger landed, so a second finger would land on it. That put it under
    the first finger too, and iOS's long press asks what lies under the finger: an input, not words,
    so nothing was selected and the Look up pill never came. The armed switch now has a hole
    (`HOLE` 64 px each way, a `polygon(evenodd, …)` clip on `.sp-pinch-hx`) around the first
    finger; the second finger of a pinch lands further off and still finds it. Chromium can't
    long-press-select from a touch, so the test checks what is under each finger
    (`lookup-2.7.5.5.spec.ts`); only the iPhone shows the selection coming back. 2.7.5.5 (pranjal:
    dragging the selection over "San Francisco" stopped at "San Francis"): a long press keeps its
    finger down and slides on to grow the selection, so the hole wasn't enough; the finger left it
    and met the switch. The switch now goes once words are selected (`selectionchange`) or the
    finger has rested `STILL_MS` (300 ms), and a touch with a selection up (a handle) never arms it.

61. **Blank wall comes from structure, not spacing** (2.7.6, Bond, pranjal: "reduce the blank space
    in gallery"). On a phone the wall is three columns, so every chapter room ended on a part row
    and began under a title line: front matter (Cover, Contents, Dedication, one page each) cost a
    title and two empty frames per page. One grid through the book, a chapter named on its first
    page's plaque, removes those rows; tighter gaps (12/14 px, 14 px sides) make each frame 8% wider
    at the same pages a screen. The head now names
    the chapter on screen and drops the reader's own `ChapterMenu` (`under`): inside the gallery a
    `position: fixed` child is fixed to the scroller (its `will-change: transform` makes it the
    containing block), so the menu and the scroll indicator hang from the sticky head instead.
    A long jump crosses all but the last screen at once, then glides, so the pictures between are
    never asked for. The indicator is drawn by Owl (WebKit's own one can't be held) and only takes
    touches while it shows. 2.7.6.1 (pranjal: one grid "can be confusing", chapters should be
    separate): rooms came back, so the fix moved to packing: rooms shorter than a row share one
    (`shelves`), each under its own title on the wall's own columns (`--cols` from `wallGrid`).
    Separation is worth a part row per chapter; it isn't worth a row per one-page chapter.

62. **pdf.js's text layer only fits whole runs; the words inside drift off the print** (2.7.6.32,
    Bond, pranjal: "letters at the end of words are being dropped", the f of "Shroff"). The
    selection was the whole word; only its highlight was short. TextLayer sets each run in a
    stand-in font (Times, Helvetica) and stretches the run (`--scale-x`) to the printed width, so
    the ends line up and everything between drifts with the two fonts' differences. A book's ff
    is one glyph, narrower than two stand-in f's, so a word ending in a ligature lost about a
    letter of highlight. Classic now reads the page's operator list once its text layer is up
    (`alignText.ts`) and gives each word a `span.tw` whose letter-spacing (in em, so pdf.js can
    still rescale) makes it start and end where its glyphs do; the run's total width is kept.
    It runs only while no selection touches the page, since rebuilding the spans breaks a Range
    held over the old text nodes (tests wait for `.textLayer[data-aligned]`). Spread was never
    affected: its words are real text in Literata.
    2.7.6.33: the dropped letters pranjal meant were in Perch's So far ("Musk ew to New York"):
    Perch and Look up read a page's raw pdf.js text, which never had Spread's ligature repair.
    `readPageText` (lib/pageText.ts) runs repairText when a page has a hole, and joins items that
    touch on their line ("Street" "fi" "ght"). PERCH_V 3 rebuilds saved book indexes ("Shro" had
    become a name). Rule: every reader of PDF text goes through readPageText or Spread's flows.
63. **There's no dead code to cut; size comes from features** (2.7.7, Bond, pranjal asked to halve the
    code without breaking anything). The audit found no unused files, exports or CSS classes and 0.3%
    duplicated source; trimming comments saved ~1% (they're short and mostly iOS reasons). pranjal
    chose to keep every feature. What did go: stale docs (the 1.8.4 function audit, the 2.5 audit, 2.0.3
    screenshots; all in git history), the four copies of pdf.js operator codes (`lib/ops.ts`: `OPS`,
    `mul`, `numArgs`, `resync`), seven copies of the Escape-key effect (`useEscape`), and the tests'
    copies of Spread's opening and the two-finger pinch (`openInSpread`, `pinch`, `fingers` in
    `tests/e2e/helpers.ts`). Rule: reach for those helpers before writing a new one. 2.7.6.33 is kept
    on the `backup/2.7.6.33` branch.
64. **Ragged right isn't justified; only a justified line's short end closes a paragraph** (2.7.7.1,
    Bond, pranjal: Napoleon p. 28 broke at "…the ones that have" / "survived and…" in Spread, one
    paragraph in Classic and the PDF). `analyse` calls a column justified when most lines end at its
    right edge, and there any line 2.5 letters short ends a paragraph. The edge allowed a body's width
    (14 pt), and in ragged-right text most lines end that close, so the page passed as justified and
    every line a long word pushed over (`survived`, `finished`) became its own indented paragraph.
    Justified lines end within a fraction of a letter, so the test is now 0.3 of the body size; ragged
    columns keep their old rule (a third of the column short). The captions fixture had the same false
    breaks. Rule: a tolerance that decides a page's kind must be one that the other kind can't meet.

## 1. Scrolling, paging and zoom stutters

| #   | Symptom                                                                                              | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Version     |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| S1  | Swipes rubber-banded sideways, then the page _jumped_, then the next page was blank                  | Page turns were a JS swap on `touchend` (fighting iOS's own rubber-band), and the next page rendered from scratch as the finger lifted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Pages mode became a native CSS `scroll-snap` carousel (`scroll-snap-stop: always`); neighbours pre-render                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 1.1 (#4)    |
| S2  | Stutter right as a gesture ended                                                                     | pdf.js rendered on the main thread at the exact moment momentum started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `RenderScheduler`: one render at a time, nearest page first, **never while scrolling**                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 1.1 (#4)    |
| S3  | "Still extremely janky" after 1.1                                                                    | (a) non-passive `touchmove` for pinch blocked every scroll on JS; (b) every Pages slot was `overflow: auto`, hundreds of native scroll views; (c) text layers (hundreds of `measureText` + DOM writes) ran mid-scroll; (d) current-page tracking re-rendered every page component during scroll                                                                                                                                                                                                                                                                                                                                                                                                                  | (a) passive listeners; (b) only live slots scroll; (c) text layers go through the scheduler; (d) pages memoized, tracking only on settle                                                                                                                                                                                                                                                                                                                                                                                                                    | 1.1.1 (#5)  |
| S4  | Heavy scrolling and memory on long PDFs                                                              | Every live canvas rendered at up to 6 MP; an eager `getPage()` loop over the whole document at open; every Scroll-mode page in the DOM; CSS filter for dark mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Two-pass canvases (≤2× DPR / 2.2 MP first, 4.5 MP sharp pass for the settled page only); lazy page sizes (page 1 + start page, then ±20 while idle); Scroll mode mounts ~17 boxes with spacers; themes baked into the bitmap                                                                                                                                                                                                                                                                                                                                | 1.3 (#7)    |
| S5  | A size change above the reader moved the text being read                                             | Real page sizes arrived while reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Sizes apply in one batch while still; the restore effect puts the anchor page back (`scrollTop` grows by the height difference)                                                                                                                                                                                                                                                                                                                                                                                                                             | 1.3 (#7)    |
| S6  | **Blank pages on a fast fling** until scrolling stopped                                              | (a) canvases only exist ~1.5 screens above / 2.5 below where the reader last settled, and nothing renders mid-gesture; (b) the Scroll-mode mount window moved only on settle, so long flings showed spacers; (c) on settle the scheduler pumped before React re-rendered, ranked by the old page and started leftover work, and pages pumped in DOM order so the page _above_ rendered first                                                                                                                                                                                                                                                                                                                     | Themed 240 px JPEG **previews** as each box's CSS background (decoded off the main thread, no pdf.js mid-fling), idle prefetch 40 ahead / 15 behind; mount window follows `scrollTop` once a frame; scheduler pumps once per commit (microtask), ranks by landing page, drops work for pages left                                                                                                                                                                                                                                                           | 1.8.1 (#16) |
| S7  | (measured) a low-res "landing pass" didn't help                                                      | pdf.js render cost at small sizes is mostly per glyph: a 240 px render costs almost as much as the first pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Don't render on landing; paint previews and go straight to canvases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 1.8.1 (#16) |
| S8  | **Stutter when changing theme**                                                                      | Every visible page re-rendered and re-tinted _after_ the colours changed, one at a time, while every control ran a 150 ms colour transition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Draw the visible pages in the new theme first (`prepareTheme`), swap them in the same commit, crossfade once with the View Transitions API                                                                                                                                                                                                                                                                                                                                                                                                                  | 1.8.2 (#17) |
| S9  | Showing/hiding the bars re-rendered the reader                                                       | `PdfReader` wasn't memoized; the shell re-renders on every chrome toggle and selection change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `memo(PdfReader)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 1.8.2 (#17) |
| S10 | **Page slid sideways/diagonally at fit zoom** (ReadEra doesn't)                                      | Fit-text made the page wider than the screen and hid the margins with `overflow-x: hidden` on a box that was still a scroll container. **On iOS a finger can pan an `overflow-x: hidden` scroll box.** Chromium showed a 67 px sideways range                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | At fit, a screen-wide box with `overflow: clip` (no scroll range at all); page shifted with `margin-left`; Scroll mode `touch-action: pan-y`, `overscroll-behavior-x: none`; JS that set `scrollLeft` deleted                                                                                                                                                                                                                                                                                                                                               | 1.8.3 (#18) |
| S11 | **Pinch and zoom animations stuttered**, not 120 Hz                                                  | The render queue paused for scrolling but **not for pinching**, so pdf.js kept drawing mid-gesture (65 frames over 25 ms and 334 ms of long tasks per pinch in Pages mode). Pages mode also mounted every page, so laying out a new zoom cost O(book length). X-Ray's indexer used the same queue (not the main cost when profiled)                                                                                                                                                                                                                                                                                                                                                                              | `scheduler.held` during pinch and zoom animations; scale one viewport-sized layer, one style write per frame; spring-back and buttons as CSS transitions; Pages mode mounts only ±40 pages (6 frames over 25 ms, 0 ms long tasks)                                                                                                                                                                                                                                                                                                                           | 1.8.4 (#19) |
| S12 | A page turn sometimes stopped short (1.8.5 dev)                                                      | A size probe that only confirmed a guessed size still asked for a scroll restore, which cancelled the smooth scroll in flight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Restore only when a size actually changes; the open-time restore waits until the pages exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 1.8.5       |
| S13 | **Pinching out from a zoom showed a small box with black around it** (iPhone, 1.8.5)                 | 1.8.4 previewed a pinch by scaling the scroll box itself. Its clip scaled with it, so below 1× the old screen shrank into a box and nothing outside it could appear                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The preview scales the track (the pages) inside the scroll box, around a point fixed in the content; an invisible sizer holds the scroll range so a shrinking track can't clamp `scrollTop`                                                                                                                                                                                                                                                                                                                                                                 | 1.8.6       |
| S14 | **Rotating the phone scrolled the book on its own and landed pages away** (iPhone, 2.0.3.2)          | Rotation re-lays the column out and the restore puts the reading spot back with one big `scrollTop` jump. Within 3 s of a finger lift the fling cap (1.9.2) read that jump as a fling over 7,000 px/s and glided on from it, and `locate()` then saved the glide's positions as the new reading spot, so each later restore (insets arrive a beat after the resize) went further                                                                                                                                                                                                                                                                                                                                 | 2.0.3.3: every restore calls `flingDisarm` first; a viewport change sets `needsRestore` at once (not in the state updater) and `locate()` leaves the anchor alone until the restore has run. Test rotates four times after a tap and checks the page and that nothing moves for 1.2 s (1,780 px drift before)                                                                                                                                                                                                                                               | 2.0.3.3     |
| S15 | **Pinch zoom in and out felt well under 120 Hz** (iPhone, 2.0.3.5)                                   | (a) `content-visibility: auto` on every page and ghost (added in 1.8.x to save compositor work) made the browser re-check each page's visibility as the column scaled, so every pinch frame ran intersection checks, a layout and a repaint: 4x throttle, 60-step pinch: 63 layouts, ~1,060 ms main-thread work, pinch out 3 frames over 25 ms (max 50 ms) and 110 ms of long tasks. (b) iOS Safari runs page JavaScript and touch events at 60 Hz on a 120 Hz screen, so a scale written per frame moves only 60 times a second                                                                                                                                                                                 | 2.0.3.6: `content-visibility` deleted: 2 layouts, 662 ms (in) / 476 ms (out), 0 frames over 25 ms, no long tasks; scrolling at 3,000 px/s no worse (7 frames over 25 ms vs 10). Each pinch step is a linear CSS transition over the time since the last one (8–34 ms), which the compositor draws at the display's rate. Tests count layouts mid-pinch (≤4, was ~40) and check the step transition. The 120 Hz feel needs the iPhone                                                                                                                        | 2.0.3.6     |
| S16 | **Text blurry and the page lagging into place after a pinch** (iPhone, 2.0.3.6; ReadEra stays sharp) | (a) laying the new zoom out dropped every full-resolution tile in the same frame, so the screen fell from the sharp tile (magnified, as it was mid-pinch) to the page canvas (2x, 2.2 MP cap) stretched to the new zoom; the new tile queued behind five page canvases, and the restore's own scroll event held the queue for another 140 ms: 4x throttle, 8–11 frames with no tile, sharp again after ~245 ms. (b) the spring back scaled around the fingers, then the layout centred the page at the default zoom or clamped it to the scroll range: a sideways jump of 12 px after the fingers lifted; also a ~4 px snap when the last step's glide (or an unpainted last move) hadn't finished at the commit | 2.0.3.7: tiles are kept through a zoom, stretched like the canvas under them, and their redraw goes ahead of the page canvases; the restore's scroll doesn't count as the reader scrolling. The spring back animates to where the layout will put the page (`translate` + `scale`), and the commit waits for the last step's `transitionend`. 4x throttle: 0 frames without a tile, sharp after ~100 ms, jump 0 px. Frames over 25 ms after the commit unchanged (~8, the relayout and canvases). Tests: `pinch-2.0.3.7.spec.ts`. The feel needs the iPhone | 2.0.3.7     |
| S17 | **Pinch still choppy while the fingers move** (iPhone, 2.0.3.7)                                      | The pinch scales the column of pages, and a scaled layer's own painted content is re-drawn at every new scale. Every pinch step is a new scale, so each step re-drew everything painted under the canvases: the 720 px JPEG previews (page backgrounds), page shadows, the ghost column's thumbs and the text layers. Chromium shows it too: 120 raster jobs (39 ms) in a 60-step pinch, 184 (70 ms) at 4x throttle. A snapshot of the screen in two canvases (tried first) removed the raster but cost a 150–300 ms hitch at 4x as each pinch began                                                                                                                                                             | 2.0.3.8: while a preview scales, `.pdf-pinching` hides the text layers and the ghost column and drops page backgrounds and shadows: only the canvases and tiles (bitmaps the GPU resamples) and flat page colour remain. 26 raster jobs (3 ms), no hitch, 0 frames over 25 ms. They come back with the new layout. Tests: `pinch-2.0.3.8.spec.ts`. The feel needs the iPhone                                                                                                                                                                                | 2.0.3.8     |

How to measure a stutter (works from the cloud): dense PDF, CDP `Emulation.setCPUThrottlingRate` 4×,
an iOS-like fling or a CDP `Input.dispatchTouchEvent` pinch, then count frames over 25 ms and long tasks.
Median of 5 runs. See `tests/e2e/fast-scroll.spec.ts` and `tests/e2e/zoom-1.8.4.spec.ts`.

## 2. iOS WebKit quirks (things that work in Chromium and not on the iPhone)

| #   | Quirk                                                                                                                | What broke                                                                                        | What to do                                                                                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | iOS Safari has **no canvas `ctx.filter`**                                                                            | 1.1's pdf.js `pageColors` dark mode left pages white on the phone (it passed in Chromium)         | Bake themes with blend modes (`difference`, `hue`, `multiply`) in `tint.ts`                                                                                                                                                                           |
| W2  | iOS 26 draws a **progressive blur ~10–15 pt below the status bar**                                                   | Blur over the Import button and the top of PDF pages                                              | Opaque bars; content and bars start at `safe-area-inset-top × 1.25`; a page-colour `.clock-band` (1.45 × inset) behind the clock. 2.0.3.4 removed it and the blurred text under the clock looked wrong on the phone, so it came back in 2.0.3.5 (R18) |
| W3  | On iOS a **prevented `touchmove` cancels the click**                                                                 | Tapping a disambiguation option sometimes did nothing (a slightly moving tap became a sheet drag) | Sheet drags start only after a clear 12 px, mostly vertical move                                                                                                                                                                                      |
| W4  | `overflow-x: hidden` scroll boxes are **still pannable by touch**                                                    | S10                                                                                               | `overflow: clip`                                                                                                                                                                                                                                      |
| W5  | **No `::selection` styling** (WebKit bug 273951); `-webkit-touch-callout: none` doesn't hide the edit menu on iOS 26 | The blue whole-page selection and its Copy / Look Up bar covered the page                         | Long-press that grabs ≥50% of a page is swapped for Owl's own highlight at `touchend` (`usePageHighlight.ts`); word selections stay native                                                                                                            |
| W6  | iOS Look Up **can't be triggered from JavaScript**                                                                   | Lookup modes can only differ in how Owl handles the selection                                     | `native` mode = Owl stays out of the way                                                                                                                                                                                                              |
| W7  | iOS **pads opaque (`status: 0`) cached responses** heavily against storage quota                                     | Wikimedia images cached without CORS could cost megabytes each                                    | `crossOrigin="anonymous"`, cache only real 200s in `wiki-images-v2`, delete the old cache at startup                                                                                                                                                  |
| W8  | Blob storage in IndexedDB has been unreliable on iOS                                                                 | — (avoided from v1)                                                                               | Store files as `ArrayBuffer`                                                                                                                                                                                                                          |
| W9  | Canvas memory counts until the element is collected; iOS caps a canvas at 16.7 MP                                    | Risk of blank canvases and memory kills                                                           | Set `width = 0` on every canvas you drop; cap first pass 2.2 MP, detail tiles 5 MP in all (1.8.9), export 12–15 MP                                                                                                                                    |
| W10 | Home Screen apps are **resumed, not relaunched**                                                                     | A stale service worker could linger for days                                                      | Check for updates on start, hourly, and on `visibilitychange`; `registerType: 'prompt'` with an Update toast                                                                                                                                          |
| W11 | Safari ignores `maximum-scale`                                                                                       | The whole UI pinch-zoomed                                                                         | `gesturestart` → `preventDefault()`; `touch-action: pan-x pan-y` on the scroller                                                                                                                                                                      |
| W12 | `env(safe-area-inset-*)` changes with rotation, sometimes a beat after `resize`                                      | Text under the Dynamic Island in landscape                                                        | Read insets from a hidden `.safe-probe` on resize **and** on the orientation media query                                                                                                                                                              |
| W13 | iOS keeps the old Home Screen name and URL on an existing icon                                                       | After the rename to Owl (and `/Owlreader/` → `/owl/`) the old icon opened nothing                 | Tell the user to re-add the icon after any base-path change                                                                                                                                                                                           |

## 3. Rendering and colour bugs

| #   | Symptom                                                                                                                              | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Version     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| R1  | Dark mode stopped darkening PDFs (worked in v1)                                                                                      | W1: 1.1 switched to `pageColors`, which needs `ctx.filter`                                                                                                                                                                                                                                                                                                                                                                                              | Back to a CSS filter (1.1.1), then filter-free blend modes (1.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 1.1.1, 1.3  |
| R2  | **Photos became negatives in Dark**                                                                                                  | Invert + `hue` blend is right for text and line art, but a photo with its lightness flipped is still a negative                                                                                                                                                                                                                                                                                                                                         | `pageImages.ts` reads each raster image's placement from the operator list pdf.js already fetched (transform through save/restore, `cm`, forms, groups); `tintCanvas` copies photos back from the untinted render, clipped and dimmed. A 24×24 sample tells photos from white-background figures, which still invert                                                                                                                                                                                                         | 1.7.2 (#14) |
| R3  | Exported clips were #1e1e1e grey, not black                                                                                          | Export used the reader's dark theme                                                                                                                                                                                                                                                                                                                                                                                                                     | A dark reader exports on Black (#000) by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 1.8.0 (#15) |
| R4  | Uneven left/right margins in exported images                                                                                         | The book's inner gutter is wider than the outer margin (and a gutter rule counted as ink)                                                                                                                                                                                                                                                                                                                                                               | Margins come from the text column; equal on all four sides                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 1.8.0 (#15) |
| R5  | **Text slightly soft next to ReadEra** (iPhone, black theme)                                                                         | Page canvases are capped at 2× DPR / 2.2 MP to keep scrolling cheap, and only the _current_ page got a 3× sharp pass (itself capped at 4.5 MP). On a 3× screen the next page, and any big fit-text page, was 2× bitmap stretched 1.5×. The track's top padding (safe area × 1.25 = 73.75 px) also put every page a quarter pixel off, so even 3× bitmaps were resampled                                                                                 | 1.8.8 detail tiles: once still, what's on screen (± up to half a screen, 6 MP total) is redrawn at the full DPR in whole-px tiles over each page, shown 1:1; the whole-page sharp pass is gone. Top padding rounded to whole px with CSS `round()`                                                                                                                                                                                                                                                                           | 1.8.8       |
| R6  | **Sharp text took ~1 s to appear after a scroll, and text twitched as it sharpened** (iPhone, 1.8.8)                                 | Tiles were idle work: they waited for the quiet time and for every queued job, including first-pass canvases of the pages 3 screens ahead, so the screen showed the 2x canvas (or the 240 px JPEG preview) first. The page canvas was stretched to the box floored to whole px, so it was up to 1 px smaller than the tile drawn over it                                                                                                                | 1.8.9: the tile is the first job once scrolling stops (after real sizes), a scroll or pinch cancels a tile in flight; the page canvas is sized to the exact page in % of the box; previews 320 px at JPEG 0.8                                                                                                                                                                                                                                                                                                                | 1.8.9       |
| R7  | **Scrolling showed blocky low-res pages** (iPhone, 1.8.9)                                                                            | 1.8.9 ran the screen's tile before every page canvas. Reading means a flick every second or so: each stop queued a tile first, the next flick cancelled it, and the pages ahead never got their canvas, so every flick landed on the 320 px previews. Emulated at 4× throttle with flicks 400 ms apart: 15 visible pages without a canvas in 12 flicks                                                                                                  | 1.9.0: tiles go after the canvases of the current page ± 2 (`BIAS_DETAIL` 2.4), then the pages further ahead; 0–1 misses in the same run. Previews 480 px (cache 160 pages)                                                                                                                                                                                                                                                                                                                                                  | 1.9.0       |
| R8  | **Fast flings showed blank pages** (iPhone, 1.9.0). Not X-Ray (removed in 1.8.4)                                                     | Previews existed only for ~55 pages around the reader (prefetched one per idle task), and unmounted pages were drawn as an empty gradient. A fast fling covers ~20 pages; the second and third in a row ran past every preview (64% and 97% of the screen blank in emulation)                                                                                                                                                                           | 1.9.1: a 200 px thumb of every page, drawn in idle time (nearest first) and kept in IndexedDB (`thumbs`, DB v5) per book and theme; a ghost column under the real pages shows them. 0% blank over 3 flings; on reopen all thumbs load at once. No scroll speed cap needed                                                                                                                                                                                                                                                    | 1.9.1       |
| R9  | User wants fast flings reined in slightly (1.9.2)                                                                                    | A web page can't change iOS's momentum; it can only stop it                                                                                                                                                                                                                                                                                                                                                                                             | 1.9.2: a released fling measured above 7,000 px/s is stopped (overflow hidden for one frame) and Owl glides on from 7,000 px/s with iOS's deceleration; a touch ends the glide; page jumps and arrow keys disarm it. Needs an iPhone check: the hand-over must not feel like a hitch                                                                                                                                                                                                                                         | 1.9.2       |
| R10 | **Scrolling feels worse than ReadEra** (1.9.2)                                                                                       | ReadEra draws small tiles on several background threads while you scroll. Owl's pdf.js draws on the one main thread, so it draws nothing mid-scroll and shows stand-ins (JPEG previews) for pages it hasn't drawn. Emulated reading at 4× throttle: screen soft 0% at 1,500 px/s, 6% at 3,000, 60% at 6,000                                                                                                                                             | 1.9.3: canvases kept 6 screens ahead and 2 behind (was 3 and 1): 3,000 px/s now 0% soft; previews 720 px at JPEG 0.85 (soft, not blocky). The 6,000 px/s case is bound by single-thread draw speed: the real fix is drawing in workers (OffscreenCanvas), proposed as 2.0                                                                                                                                                                                                                                                    | 1.9.3       |
| R11 | **Fast flings still landed on stand-ins** (1.9.3)                                                                                    | pdf.js drew on the main thread, so nothing was drawn while scrolling: at 6,000 px/s the lookahead ran out                                                                                                                                                                                                                                                                                                                                               | 2.0: pdf.js runs in 1–2 module workers (fake worker, `disableFontFace`, OffscreenCanvas), tint in the worker, bitmaps placed one per frame; the live range follows the scroll every 100 ms and the first worker measures every page. Emulated fling from 6,000 px/s at 4× throttle: stand-ins 79% → 0%; steady 3,000 px/s: 79% → 0%, with no long frames. Main-thread fallback if the worker can't draw                                                                                                                      | 2.0.0       |
| R12 | **Black-and-white photos still turned negative in Black, and flickered between normal and negative while scrolling** (iPhone, 2.0.0) | The 1.7.2 test called an image a figure when half of a 24×24 smoothed sample of the _render_ was light grey. B&W photos with a pale sky or white walls measured 42–55%, right on the line, and each render sampled a different crop and zoom (page canvas, the screen's detail tile, previews, thumbs), so the same photo came out normal on one layer and negative on the next. Not the 2.0 workers: both paths tinted the same way                    | 2.0.1: photo or figure is decided once per image from the image's own decoded pixels (pdf.js `objs`, a 32×32 nearest sample), so every layer agrees, and Dark/Black page thumbs are stored under a new name so old negative ones go unread; the render is sampled only if those can't be read. A figure must also have few grey mid-tones (under 20%; photos 28–42%, scans and charts under 15%), or be 85% light. Fixture page 3 is a B&W photo with a pale sky                                                             | 2.0.1       |
| R13 | **High-key photos still negative in Black** (Starship photo, _Elon Musk_ p. 436, 2.0.1)                                              | 2.0.1's test still started from "how much of the image is light": the photo is ~78% pale overcast sky with only ~13% mid-greys, so it passed as a white-background figure                                                                                                                                                                                                                                                                               | 2.0.2: a figure's light part must be _flat_, one paper tone: the busiest ±10-level band of light greys must hold 60% of the image (scans and charts 75–81%, even with grain and JPEG noise; that sky ~45%). Dark/Black thumbs re-keyed `photos3`. Fixture figures.pdf page 4                                                                                                                                                                                                                                                 | 2.0.2       |
| R14 | **Look up pill's icon invisible in Dark/Black** (2.0.2)                                                                              | 2.0.2 made bar icons white with a `tint` token but the pill is an inverted surface (white in dark themes); its icon kept `text-tint`, so white on white                                                                                                                                                                                                                                                                                                 | 2.0.3: pills get their own `pill` / `pill-fg` tokens and the icon inherits the pill's text colour; floating layers are dark slate above the black; a test checks icon and text contrast against the pill in all four themes                                                                                                                                                                                                                                                                                                  | 2.0.3       |
| R15 | **Book text turned warm in Black** (2.0.3)                                                                                           | Asked for warm white UI, 2.0.3 also multiplied the page bitmap warm                                                                                                                                                                                                                                                                                                                                                                                     | 2.0.3.1: page ink stays neutral (#e0e0e0); warm white is chrome only (icons, titles, scrubber). Thumbs re-keyed `photos5`; test checks ink is neutral and chrome warm                                                                                                                                                                                                                                                                                                                                                        | 2.0.3.1     |
| R16 | **Black text grey and thin next to ReadEra** (iPhone, 2.0.3.1)                                                                       | Black ink was capped at #e0e0e0 (the `invert(0.88)` softening) where ReadEra draws #ffffff, and light-on-black anti-aliased edges look thinner than the same glyph dark-on-white                                                                                                                                                                                                                                                                        | 2.0.3.2: Black ink is pure white and edges are lifted by screening the inverted page over itself at 60% (`BLACK_EDGE_LIFT`); bright ink 223 → 248, lit text area +16%. Status shield 1.25 → 1.45 × inset (blurred line under the clock). Thumbs `photos6`                                                                                                                                                                                                                                                                    | 2.0.3.2     |
| R17 | **Bar title switched between serif and sans when changing theme** (2.0.3.3)                                                          | Light and Sepia set `--chrome-font` to `ui-serif, 'New York', 'Iowan Old Style', Georgia, serif` (on iPhone that is **New York**, Apple's system serif, kept here in case it comes back for reading text); Dark and Black set SF Pro. The theme swatches' "Aa" was `font-serif` too                                                                                                                                                                     | 2.0.3.4: the `--chrome-font` token and `font-chrome` are deleted; everything you tap inherits the body's system sans (SF Pro) in all four themes. Book content (cover titles, lookup text, clip excerpts) keeps `font-serif`. Test reads the computed font of the title and swatches in every theme                                                                                                                                                                                                                          | 2.0.3.4     |
| R18 | **Portrait wasn't full screen: bands at the top and bottom the book scrolled into**, worst in Light and Sepia (iPhone, 2.0.3.3)      | (a) an opaque `.clock-band` (1.45 × the top inset, ~86 pt) covered the top of the book; (b) the shell was `100dvh` and `body` painted `--bg` (#faf7f2 Light, #efe5cf Sepia), not the page colour (#fff, #f4ecd8), so any viewport iOS left uncovered showed as a different-coloured band. Black hid both (#000 everywhere). A web app can't hide the iOS status bar in portrait; landscape looked immersive only because iOS hides the status bar there | 2.0.3.4: shield deleted, shell `position: fixed; inset: 0`, `body:has(.reader-shell)` paints `--reader-bg`. The status bar floats over the page (iOS 26 adds its own edge blur there; on the phone it read as a smear, so 2.0.3.5 put a page-colour band of 1.45 × the inset back behind the clock, keeping the rest); page 1 and the bars still start below it; landscape untouched. Test rewrites the stylesheet with 59/34 px insets and checks nothing opaque sits under the clock or the home indicator in all 4 themes | 2.0.3.4     |
| R19 | **Look up pill hard to see in Dark/Black, and a dark halo around it in Light** (2.0.3.4)                                             | The pill was each theme's ink (near-black in Light/Sepia) or slate #272b33 in Dark/Black: 1.3:1 against a black page. Its shadow was 45% black spread over 28 px, which on a white page read as a dark glow                                                                                                                                                                                                                                             | 2.0.3.5: one violet pill (`--pill` #8051f2, `--pill-fg` #fff) in all four themes, no ring, shadow 16% black over 10 px. Test checks the colour, text 4.5:1, pill vs page 3.5:1 and the shadow in every theme                                                                                                                                                                                                                                                                                                                 | 2.0.3.5     |
| R20 | **Violet pill read as blue and didn't fit** (iPhone, 2.0.3.5)                                                                        | #8051f2 is a blue-leaning violet; on the phone it read as blue                                                                                                                                                                                                                                                                                                                                                                                          | 2.0.3.6: Light and Sepia go back to their ink pill (#1c1917, #3b2d1c) with 2.0.3.5's soft shadow; Dark and Black get magenta orchid #c0459b with white words. Test checks each theme's colour and contrast                                                                                                                                                                                                                                                                                                                   | 2.0.3.6     |
| R21 | **Every launch and update blinked**; Update gave no feedback (2.0.3.6)                                                               | The theme (`data-theme`) was set in a React effect, after the first paint, so the first frame had no theme tokens: `body` was transparent (white), worst in Black. The toast spanned the screen and Update just reloaded                                                                                                                                                                                                                                | 2.0.3.7: an inline script in `index.html` sets the theme before anything paints. Compact centred pill; Update folds into a magenta tick (`--cta`, Kiron's reset-quiz tick), fades to a pulsing skeleton of the library or page, and a `sessionStorage` flag makes the new version paint the same skeleton first and fade it out after ~0.8 s. Tests: `update-2.0.3.7.spec.ts`                                                                                                                                                | 2.0.3.7     |
| R22 | **No tick and no updating screen** when updating to 2.0.3.7 (iPhone)                                                                 | Expected: an update runs the version being replaced, and 2.0.3.6 had neither. The new flow can only show from the next update on, so it couldn't be checked on the phone                                                                                                                                                                                                                                                                                | 2.0.3.8: the version under the library ("Owl 2.0.3.8") shows the pill on a tap and its Update plays the whole flow with a plain reload; the just-updated flag moved to localStorage (read from sessionStorage too, for an update started by 2.0.3.7). Tests: `update-2.0.3.8.spec.ts`                                                                                                                                                                                                                                        | 2.0.3.8     |

Known risk: a photo that is 85% or more near-white (a product shot on white) inverts like a figure.

## 4. Lookup correctness

| #   | Symptom                                                           | Cause                                                                                                                                                                                                                         | Fix                                                                                                                                                                                                                  | Version     |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| L1  | Tapping one of several options did nothing                        | The search often returns the disambiguation page itself ("Mercury" for "mercury"); tapping it reloaded the same list                                                                                                          | Filter it out, including from cached lists                                                                                                                                                                           | 1.1.1 (#5)  |
| L2  | A slow or rate-limited Wikipedia showed "not found"               | Errors fell through to the not-found search                                                                                                                                                                                   | 8 s `AbortController` timeout; 429 / 5xx / timeout raise a retryable `ServiceError` with **Retry**                                                                                                                   | 1.2 (#6)    |
| L3  | **"Epping" in _The Gathering Storm_ returned Ray Epps and QAnon** | Four defects: (1) the book's title was appended to every search, poisoning it; (2) disambiguation pages were thrown away for a full-text search; (3) the names on the page were ignored; (4) the poisoned results were cached | (1) context is a one-tap chip only; (2) read the disambiguation page's own links (`generator=links`); (3) rank candidates by the names near the selection, at display time; (4) `LIST_VERSION` 2 refetches old lists | 1.7.1 (#13) |
| L4  | Book-context field the user could edit changed nothing            | It never fed X-Ray, only the chip and the Google link                                                                                                                                                                         | Field removed; the seeded value stays as a chip                                                                                                                                                                      | 1.8.2 (#17) |

Known limits: `generator=links` extracts are capped at 20 pages a request, so big disambiguation pages
rank some senses on title and description only. The cloud can't reach `en.wikipedia.org` (proxy 403),
so every lookup test uses route mocks; real API behaviour is checked on the phone.

## 5. Data and storage

| #   | Risk or bug                                     | Cause                                                            | Fix                                                                                                                  | Version     |
| --- | ----------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------- |
| D1  | EPUBs saved by 1.0/1.1 after the PDF-only pivot | Old records in another format                                    | `isSupportedBook()` listed them as "Unsupported · tap to delete" (removed in 1.8.5)                                  | 1.2 (#6)    |
| D2  | Lookup cache growing forever                    | No limits                                                        | 30-day soft TTL (old copy still shown offline), 500-entry LRU cap via `usedAt`                                       | 1.5 (#9)    |
| D3  | An upgrade blocked forever                      | Another tab or a test held an older connection                   | `blocking()` closes and drops our connection                                                                         | 1.6.1 (#11) |
| D4  | Stores added and removed across versions        | v2 added `bookIndex` (X-Ray), v3 `clips`, v4 deleted `bookIndex` | Upgrades only add or delete stores; tested by rolling a v3 database with data in every store forward                 | 1.6.1–1.8.4 |
| D5  | A deleted book leaving rows behind              | Per-book rows in several stores                                  | Delete `books`, `files` and `clips` rows in one transaction                                                          | 1.7 (#12)   |
| D6  | Saved zoom made reopening "finicky"             | `pdfScale` was restored per book                                 | No zoom is saved; every open starts at the default (fit text inside the safe area), which is also the zoom-out limit | 1.8.4 (#19) |

## 6. Build, deploy and process

| #   | What went wrong                           | Cause                                                                                                    | Fix / rule                                                                                         |
| --- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| P1  | No PR could open for v1                   | The repo was empty (no `main`)                                                                           | Create `main` from an empty initial commit, with the user's OK                                     |
| P2  | First Pages deploy rejected               | The `github-pages` environment rule (likely set when the working branch was the only one) blocked `main` | Moot after P3; check environment branch rules                                                      |
| P3  | **Blank site**                            | "Deploy from branch" on `main` serves unbuilt source (`index.html` loads `/src/main.tsx`)                | The workflow builds and pushes `dist/` + `.nojekyll` to `gh-pages`; Pages serves `gh-pages` / root |
| P4  | Still blank after P3                      | The Pages setting hadn't been saved to `gh-pages`                                                        | Check the Pages build history before debugging the code                                            |
| P5  | App at a new URL after the repo rename    | Vite `base` follows the repo name (`BASE=/owl/`)                                                         | IDB name stays `owlreader` so data survives; re-add the Home Screen icon (W13)                     |
| P6  | 1.5 shipped only its cache-hygiene bullet | The handover wasn't checked item by item against `main`                                                  | 1.6.1 shipped the rest. Rule 14                                                                    |
| P7  | A 1.8.3.1 version                         | Semver allows three parts                                                                                | Use 1.8.4 and say so                                                                               |
| P8  | Review requests return 422                | The PRs count as the user's own                                                                          | Assign only                                                                                        |
| P9  | Auto-merge refused                        | Disabled on the repo                                                                                     | Wait for CI, then merge via the API, and only after the user says "Merge"                          |
| P10 | Playwright couldn't find the browser      | A newer `@playwright/test` than the preinstalled Chromium                                                | Pin `@playwright/test` 1.63.0                                                                      |
| P11 | `tsconfig.tsbuildinfo` committed          | Build output in git                                                                                      | Ignored since 1.8.4                                                                                |
| P12 | A patch took 15–43 min from ask to live   | Agent ritual 11–32 min (3.2 min per local e2e run), PR CI 4.5 min (90 e2e tests), then deploy ~1 min     | Rule 22: patches and 3rd-digit bumps go straight to main; the deploy's build is the only gate      |

## 7. What only an iPhone can tell you

Every PR so far ended with the same open list. Check these on the device after each release, because
emulation can't: scroll and pinch feel at 120 Hz, the long-press → highlight swap and whether iOS's
callout flashes first, `navigator.share` with several files, real Wikipedia responses (and the
`Api-User-Agent` CORS preflight), the Dynamic Island in both landscape directions, VoiceOver, iOS
storage numbers, and memory on long clips and long sessions.

- **iOS range inputs move on a track tap after `touchend`** (2.0.7). A tap fires `input` with no release after it, so anything opened on input and closed on release (the scrub card) stays open. Close it on another signal too: the reader bars hiding.
- **A button that unmounts under the finger can leave an empty, non-collapsed selection** (2.1.3.3, the back chip). The reader ignores taps while a selection isn't collapsed, so the next tap did nothing. Clear the selection in the handler. Also: 2.1.3.3 replaced the range input with Owl's own `Scrubber` (fine scrub needs the finger's height), so the 2.0.7 quirk no longer applies to it.
- **A long press on chrome selects its nearest text** (2.1.3.5). iOS picked "Page 574 of 803" in the bottom bar from a long press on the scrubber, and the Look up pill opened. Every bar gets `no-callout` (user-select: none).
- **Marks on a line read as breaks** (2.1.3.9). pranjal: notches cut into the scrubber looked broken, even only while dragging. Chapters are now bands of two owl colours on an unbroken track. Spread's turn zones went 30% → 20% → 25% a side (2.1.3.11): 30% caught taps meant for the bars, 20% was too hard to hit.

## 8. Debugging checklist

1. Stutter? Record a performance trace with 4× CPU throttle. Look for pdf.js tasks during the gesture
   (rule 1), non-passive listeners (rule 2), filters (rule 3), React commits per frame (rule 5).
2. Blank or wrong page? Check the preview cache, the scheduler's `current`, and whether the size
   table changed under the anchor.
3. Works in Chromium, broken on iPhone? Look in §2 first.
4. Wrong lookup? Check what was actually searched (route mocks log it), the cached copy's `v`, and the
   page terms passed to `rankCandidates`.
5. Lost data after an update? Check the IDB version and the upgrade function before anything else.
