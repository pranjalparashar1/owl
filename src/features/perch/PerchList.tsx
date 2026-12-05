/**
 * 2.6 Perch, 2.6.1 (pranjal): the chapter so far, in sections (People, Places, Organisations,
 * Events, Terms), each a few names as chips, most mentioned first, instead of one long list. A tap
 * looks one up on top of it (Back returns).
 */
import { useState } from 'react';
import type { EntityKind, PageEntity } from '../../types';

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
  chapter,
  onPick,
}: {
  /** null while the chapter is read */
  entities: PageEntity[] | null;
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
      ) : entities.length === 0 ? (
        <p className="px-1 pt-2 text-[15px] text-muted">No names here yet</p>
      ) : (
        SECTIONS.map(({ kind, title, dot }) => {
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
        })
      )}
    </div>
  );
}
