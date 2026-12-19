import { expect, test } from '@playwright/test';
import { analyse, type Frag, type PageInput } from '../../src/features/spread/extract';

/**
 * 2.7.7.1 (pranjal, Napoleon p. 28): Spread broke a paragraph wherever a line of ragged-right text
 * ended a little short ("…the French Revolution, the ones that have" / "survived and infused…"), as
 * if a new paragraph started there. Most ragged lines end within a body's width of the edge, so the
 * page passed as justified, and on a justified page a line 2.5 letters short ends a paragraph.
 *
 * Pure geometry, no browser: a page set like that book (Liberation Serif 14.4 pt, one text item per
 * line, first lines indented), read by `analyse`. The line ends are the book's page 29, as points
 * short of the text's right edge; the words are made up.
 */
const SIZE = 14.4;
const LEFT = 72;
const RIGHT = 521.5;
const PITCH = 17.3;
const INDENT = 17.3;

const PARAS: Array<{ indent: boolean; text: string; ends: number[] }> = [
  {
    indent: false,
    text: 'science and the arts, the end of the old dues and the greatest gathering of laws since the fall of Rome. At the same time he did away with the odd calendar of ten-day weeks, the state cult, the graft of the old council and the runaway prices that had marked the dying days of the republic. We have done with the romance of the upheaval, he told an early meeting of his council, we must now begin its history.',
    ends: [0, 6, 11, 13, 23, 17, 124],
  },
  {
    indent: true,
    text: 'For his reforms to work they needed one thing that the old monarchs were set on denying him: time. Chemists have a kind of powder out of which they can make marble, he said, but it must have time to become solid. Because many of the new principles threatened the absolute monarchies of the east (one of which kept serfdom until 1861), and the rising industrial kingdom across the sea, they formed seven coalitions over twenty-three years to crush the new state. In the end they won, but by then the old dynasty was too late to undo the principles he had written into law. Many of those who fought him had to adopt parts of his reforms in their own countries in order to beat him.',
    ends: [49, 21, 0, 14, 39, 18, 14, 26, 7, 9, 192],
  },
  {
    indent: true,
    text: 'There are two ways of building an international order, a statesman wrote much later, by will or by renunciation, by conquest or by legitimacy. Only one of these was open to him. Across the sea, which had already had its own revolution 140 years earlier and so enjoyed many of the legal gains that the upheaval brought to his country, he faced a young prime minister, who saw in the ruin of his power, be it new or old, a chance to turn the island trading success into the standing of a great power. His threat to invade in 1803 made sure that one government after another would stay set on bringing him down. Their outcry at his empire was pure hypocrisy, as they were busy building a vast empire of their own at the time. He boasted that he was of the race that founds empires, but he had a different kind of empire in mind, more like those of the great conquerors of old.',
    ends: [50, 0, 6, 6, 5, 57, 12, 22, 21, 2, 18, 9, 4, 334],
  },
  {
    indent: true,
    text: 'He is often called a born warmonger, yet war was declared on him far more often than he declared it on others. The two nations were at war for nearly half the years between',
    ends: [18, 8, 65],
  },
];

/** The page: each paragraph's words shared out over its lines, each line ending where the book's did. */
function page(paras: typeof PARAS, justify = false): PageInput {
  const items: Frag[] = [];
  let base = 60;
  for (const p of paras) {
    const words = p.text.split(' ');
    const n = p.ends.length;
    p.ends.forEach((gap, k) => {
      const str = words.slice(Math.round((k * words.length) / n), Math.round(((k + 1) * words.length) / n)).join(' ');
      const x0 = k === 0 && p.indent ? LEFT + INDENT : LEFT;
      const last = k === n - 1;
      items.push({ str, x0, x1: justify && !last ? RIGHT : RIGHT - gap, base, size: SIZE });
      base += PITCH;
    });
  }
  return { page: 29, width: 595, height: 842, items, marks: [], imageCover: 0 };
}

const paragraphs = (input: PageInput) =>
  analyse(input).blocks.map((b) => ('runs' in b ? b.runs.map((r) => r.t).join('') : `[${b.k}]`));

test('ragged-right text keeps its paragraphs whole: a short line is not a paragraph end', { tag: '@smoke' }, () => {
  // the bug's shape: mid-paragraph lines more than 2.5 letters short of the edge
  expect(PARAS.flatMap((p) => p.ends.slice(0, -1)).filter((gap) => gap > SIZE * 2.5).length).toBeGreaterThan(3);
  expect(paragraphs(page(PARAS))).toEqual(PARAS.map((p) => p.text));
});

test('justified text still ends a paragraph at a short line, even with no indent after it', { tag: '@smoke' }, () => {
  const flush = PARAS.map((p) => ({ ...p, indent: false }));
  expect(paragraphs(page(flush, true))).toEqual(PARAS.map((p) => p.text));
});
