import type { ComponentChildren } from "preact";
import type { WorkOutput } from "../../../server/output-types";
import { formatAuthors, formatNumber, doiUrl } from "../utils/format";
import { OABadge } from "./OABadge";

interface WorkCardProps {
  work: WorkOutput;
  compact?: boolean;
  /** Whether the work is ticked for export. The checkbox shows only when onToggle is given. */
  selected?: boolean;
  onToggle?: () => void;
  /** True when the selection is full, so an unticked work cannot be added */
  selectionFull?: boolean;
  /** Badges of the view's own, placed first among the card's badges */
  marks?: ComponentChildren;
  /** Rows of the view's own, placed at the foot of the card */
  children?: ComponentChildren;
}

export function WorkCard({ work, compact, selected, onToggle, selectionFull, marks, children }: WorkCardProps) {
  // Built by the server, which knows where this installation sends readers for full text
  const fullText = work.full_text;
  return (
    <div class={`card${onToggle ? " card-selectable" : ""}${selected ? " card-selected" : ""}`}>
      {onToggle && (
        <input
          type="checkbox"
          class="card-check"
          checked={Boolean(selected)}
          disabled={!selected && selectionFull}
          onChange={onToggle}
          aria-label={`Select for export: ${work.title}`}
        />
      )}
      <div class="card-title">
        {work.doi ? (
          <a href={doiUrl(work.doi)} target="_blank" rel="noopener noreferrer">
            {work.title}
          </a>
        ) : (
          work.title
        )}
      </div>
      <div class="card-meta">
        {formatAuthors(work)}
        {work.publication_year && <> &middot; {work.publication_year}</>}
        {work.source && <> &middot; {work.source.name}</>}
      </div>
      <div class="metric-row">
        {marks}
        <span class="badge badge-metric">
          <span class="metric-label">Citations</span>
          {formatNumber(work.cited_by_count)}
        </span>
        <OABadge status={work.open_access.status} url={work.open_access.url} />
        {fullText && (
          <a class="text-link" href={fullText.url} target="_blank" rel="noopener noreferrer" title={`Full text through your library, via ${fullText.via}`}>
            Full text
          </a>
        )}
      </div>
      {!compact && work.abstract && <div class="card-abstract">{work.abstract}</div>}
      {!compact && work.topics.length > 0 && (
        <div class="tags-container">
          {work.topics.map((t) => (
            <span class="tag" key={t.id}>{t.name}</span>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}
