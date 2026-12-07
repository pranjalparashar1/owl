/**
 * 2.6 Perch, 2.6.1 (pranjal): the chapter so far, in sections (People, Places, Organisations,
 * Events, Terms), each a few names as chips, most mentioned first, instead of one long list. A tap
 * looks one up on top of it (Back returns).
 */
import { useState } from 'react';
import type { EntityKind, PageEntity } from '../../types';
import type { RecapBeat } from './recap';
import { ChevronDown } from '../../components/icons';

/** 2.7.6.31: moments shown before the dropdown */
const SHOWN = 2;

const SECTIONS: Array<{ kind: EntityKind; title: string; dot: string }> = [
  { kind: 'person', title: 'People', dot: 'bg-kind-person' },
  { kind: 'place', title: 'Places', dot: 'bg-kind-place' },
  { kind: 'org', title: 'Organisations', dot: 'bg-kind-org' },
  { kind: 'event', title: 'Events', dot: 'bg-kind-event' },
  { kind: 'term', title: 'Terms', dot: 'bg-kind-term' },
];
/** Names shown per section before "+N" */
const FIRST = 6;

export default function PerchList({
  entities,
  recap,
  chapter,
  onPick,
  onJump,
}: {
  /** null while the chapter is read */
  entities: PageEntity[] | null;
  /** 2.7.6.3: the chapter's moments before this page, in order; null while read */
  recap: RecapBeat[] | null;
  /** 2.7.6.3: a moment's tap closes the drawer and goes to its page (the back chip returns) */
  onJump: (page: number) => void;
  /** the chapter's title ('' untitled); null: the book has no chapters here */
  chapter: string | null;
  onPick: (e: PageEntity) => void;
}) {
  const [open, setOpen] = useState<Set<EntityKind>>(new Set());
  return (
    <div className="px-4 pt-1 pb-5">
      <h2 className="flex min-w-0 items-baseline gap-1.5 px-1 pb-1 text-[12px] font-medium tracking-wider text-muted">
        <span className="shrink-0 uppercase">{chapter !== null ? 'In this chapter' : 'Around this page'}</span>
        {chapter && <span className="min-w-0 truncate tracking-normal">· {chapter}</span>}
      </h2>
      {entities === null ? (
        <div aria-busy="true" aria-label="Loading" className="space-y-4 pt-2">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-2">
              <div className="skeleton h-3 w-20" />
              <div className="flex gap-1.5">
                <div className="skeleton h-9 w-28 rounded-full" />
                <div className="skeleton h-9 w-20 rounded-full" />
                <div className="skeleton h-9 w-24 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {!!recap?.length && <SoFar beats={recap} onJump={onJump} />}
          {entities.length === 0 && !recap?.length ? <p className="px-1 pt-2 text-[15px] text-muted">No names here yet</p> : null}
          {SECTIONS.map(({ kind, title, dot }) => {
            const all = entities.filter((e) => e.kind === kind);
            if (!all.length) return null;
            const shown = open.has(kind) ? all : all.slice(0, FIRST);
            return (
              <section key={kind} aria-label={title} data-kind={kind} className="pt-2">
                <h3 className="flex items-center gap-1.5 px-1 text-[12px] font-medium tracking-wider text-muted uppercase">
                  <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
                  {title}
                </h3>
                <div className="flex flex-wrap gap-x-1.5">
                  {shown.map((e) => (
                    <button
                      data-part="Perch list"
                      key={e.label}
                      type="button"
                      onClick={() => onPick(e)}
                      className="group flex h-11 max-w-full items-center"
                      aria-label={`${e.label}, ${title}`}
                    >
                      <span className="h-9 max-w-full truncate rounded-full bg-fill px-3.5 text-[15px] leading-9 group-active:bg-fill-strong">
                        {e.label}
                      </span>
                    </button>
                  ))}
                  {all.length > shown.length && (
                    <button
                      data-part="Perch list"
                      type="button"
                      onClick={() => setOpen((s) => new Set(s).add(kind))}
                      className="h-11 rounded-full px-2.5 text-[15px] text-muted active:opacity-50"
                      aria-label={`${all.length - shown.length} more ${title}`}
                    >
                      +{all.length - shown.length}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

/**
 * 2.7.6.3 (pranjal: readers of dense prose forget how a chapter began): the chapter so far, a few
 * of its own sentences in order on a thread, each with its page. A tap goes back to that page.
 */
function SoFar({ beats, onJump }: { beats: RecapBeat[]; onJump: (page: number) => void }) {
  // 2.7.6.31 (pranjal): the first moments show, the rest of the thread folds into a dropdown
  const [open, setOpen] = useState(false);
  const shown = beats.slice(0, SHOWN);
  const rest = beats.slice(SHOWN);
  const beat = (b: RecapBeat, i: number) => (
    <li key={`${b.page}:${i}`} style={{ '--i': i } as React.CSSProperties}>
      <button
        type="button"
        data-part="So far"
        onClick={() => onJump(b.page)}
        aria-label={`${b.text} Page ${b.page}`}
        className="so-far-beat group flex w-full items-baseline gap-3 rounded-xl py-2 pr-1 pl-6 text-left active:bg-fill"
      >
        <span className="so-far-text min-w-0 flex-1">{b.text}</span>
        <span className="shrink-0 text-[13px] text-muted tabular-nums">{b.page}</span>
      </button>
    </li>
  );
  return (
    <section aria-label="So far" className="pt-2 pb-1">
      <h3 className="px-1 text-[12px] font-medium tracking-wider text-muted uppercase">So far</h3>
      <ol className="so-far mt-1">
        {shown.map(beat)}
        {rest.length > 0 && (
          <li className="so-far-rest" data-open={open} aria-hidden={!open}>
            <ol inert={!open}>{rest.map((b, i) => beat(b, i + SHOWN))}</ol>
          </li>
        )}
      </ol>
      {rest.length > 0 && (
        <button
          type="button"
          data-part="So far dropdown"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Fewer moments' : `${rest.length} more moments`}
          className="flex h-11 items-center gap-1.5 rounded-full pr-3 pl-6 text-[15px] text-muted active:opacity-50"
        >
          {!open && <span className="tabular-nums">+{rest.length}</span>}
          <ChevronDown
            size={13}
            style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 300ms var(--ease-ios)' }}
          />
        </button>
      )}
    </section>
  );
}
