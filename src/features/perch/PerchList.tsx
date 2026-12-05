/**
 * 2.6 Perch: the people, places, organisations and terms on the page, most mentioned first, as
 * the lookup drawer's first view. A tap looks one up on top of the list (Back returns to it).
 */
import type { EntityKind, PageEntity } from '../../types';
import { ChevronRight } from '../../components/icons';

export const KIND_DOT: Record<EntityKind, string> = {
  person: 'bg-kind-person',
  place: 'bg-kind-place',
  org: 'bg-kind-org',
  term: 'bg-kind-term',
};
const KIND_NAME: Record<EntityKind, string> = { person: 'person', place: 'place', org: 'organisation', term: 'term' };

export default function PerchList({
  entities,
  page,
  onPick,
}: {
  /** null while the page is read */
  entities: PageEntity[] | null;
  page: number;
  onPick: (label: string) => void;
}) {
  return (
    <div className="px-4 pt-2 pb-5" data-perch-page={page}>
      <h2 className="px-1 pb-2 text-[12px] font-medium tracking-wider text-muted uppercase">On this page</h2>
      {entities === null ? (
        <div aria-busy="true" aria-label="Loading" className="space-y-px overflow-hidden rounded-xl">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-11 rounded-none" />
          ))}
        </div>
      ) : entities.length === 0 ? (
        <p className="px-1 pt-2 text-[15px] text-muted">No names on this page</p>
      ) : (
        <ul className="overflow-hidden rounded-xl bg-fill" aria-label="On this page">
          {entities.map((e, i) => (
            <li key={e.label} className={i ? 'border-t border-line' : undefined}>
              <button
                data-part="Perch list"
                type="button"
                onClick={() => onPick(e.label)}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-fill-strong"
                aria-label={`${e.label}, ${KIND_NAME[e.kind]}`}
                data-kind={e.kind}
              >
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_DOT[e.kind]}`} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[15px]">{e.label}</span>
                {e.count > 1 && <span className="shrink-0 text-[13px] text-muted tabular-nums">{e.count}</span>}
                <ChevronRight size={15} className="shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
