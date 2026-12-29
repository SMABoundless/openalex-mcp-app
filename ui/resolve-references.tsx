import { render } from "preact";
import { useState } from "preact/hooks";
import type { ResolveReferencesOutput, ResolvedReference, ReferenceStatus } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { MetricBadge } from "./shared/components/MetricBadge";
import { SelectionBar } from "./shared/components/SelectionBar";
import { formatAuthors, formatNumber, doiUrl, shortId } from "./shared/utils/format";
import { MAX_SELECTED, toggleSelected } from "./shared/utils/selection";
import { confidentWorkIds } from "./shared/utils/references";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

const STATUS: Record<ReferenceStatus, { label: string; cls: string }> = {
  matched: { label: "Found", cls: "status-good" },
  likely: { label: "Likely match", cls: "status-good" },
  possible: { label: "Possible match · check it", cls: "status-warn" },
  not_found: { label: "Not found", cls: "status-bad" },
  error: { label: "Could not be checked", cls: "status-bad" },
};

const METHOD: Record<NonNullable<ResolvedReference["method"]>, string> = {
  doi: "by DOI",
  pmid: "by PMID",
  pmcid: "by PMCID",
  arxiv: "by arXiv ID",
  openalex_id: "by OpenAlex ID",
  identifier: "by identifier",
  reference_text: "by its text",
  title_search: "by title",
  semantic_search: "by meaning",
};

interface ReferenceRowProps {
  item: ResolvedReference;
  selected: boolean;
  onToggle: () => void;
  selectionFull: boolean;
}

function ReferenceRow({ item, selected, onToggle, selectionFull }: ReferenceRowProps) {
  const status = STATUS[item.status];
  const work = item.work;
  // Only a reference that matched a work has something to export
  return (
    <div class={`card${work ? " card-selectable" : ""}${work && selected ? " card-selected" : ""}`}>
      {work && (
        <input
          type="checkbox"
          class="card-check"
          checked={selected}
          disabled={!selected && selectionFull}
          onChange={onToggle}
          aria-label={`Select for export: reference ${item.index}, ${work.title}`}
        />
      )}
      <div class="metric-row">
        <span class="muted">{item.index}.</span>
        <span class={`badge ${status.cls}`}>{status.label}</span>
        {item.is_retracted && <span class="badge status-bad">Retracted</span>}
        {item.is_withdrawn && <span class="badge status-bad">Withdrawn or removed</span>}
        {item.problems.map((p, i) => <span class="badge status-warn" key={i}>{p.label}</span>)}
        {item.method && <span class="muted">{METHOD[item.method]}</span>}
      </div>
      <div class="card-meta reference-input">{item.input}</div>
      {work && (
        <div class="reference-work">
          <div class="card-title">
            {work.doi ? (
              <a href={doiUrl(work.doi)} target="_blank" rel="noopener noreferrer">{work.title}</a>
            ) : (
              work.title
            )}
          </div>
          <div class="card-meta">
            {formatAuthors(work)}
            {work.publication_year && <> &middot; {work.publication_year}</>}
            {work.source && <> &middot; {work.source.name}</>}
            {!item.work_is_basic && <> &middot; cited by {formatNumber(work.cited_by_count)}</>}
            <> &middot; {shortId(work.id)}</>
          </div>
        </div>
      )}
      {item.notes.map((note) => <div class="card-meta card-footnote" key={note}>{note}</div>)}
    </div>
  );
}

function References({ data, ctx }: { data: ResolveReferencesOutput; ctx: ShellContext }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const s = data.summary;
  const works = data.results.flatMap((r) => (r.work ? [r.work] : []));
  const full = selected.size >= MAX_SELECTED;
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{s.total} reference{s.total === 1 ? "" : "s"} checked</h2>
      </header>
      <section class="metrics-row">
        <MetricBadge label="Found" value={s.matched} />
        {s.with_problems > 0 && <MetricBadge label="Found with errors" value={s.with_problems} />}
        <MetricBadge label="Likely" value={s.likely} />
        <MetricBadge label="Possible" value={s.possible} />
        <MetricBadge label="Not found" value={s.not_found} />
        {s.errors > 0 && <MetricBadge label="Not checked" value={s.errors} />}
        {s.retracted > 0 && <MetricBadge label="Retracted" value={s.retracted} />}
        {s.withdrawn > 0 && <MetricBadge label="Withdrawn or removed" value={s.withdrawn} />}
      </section>
      {data.notice && <div class="notice" role="note">{data.notice}</div>}
      {works.length > 0 && (
        <SelectionBar
          works={works}
          selected={selected}
          onChange={setSelected}
          ctx={ctx}
          selectIds={confidentWorkIds(data.results)}
          selectLabel="Select found and likely"
          unselectLabel="Unselect found and likely"
          selectTitle="Possible matches and retracted, withdrawn or removed works are left out; tick those by hand"
        />
      )}
      {data.results.map((r) => (
        <ReferenceRow
          key={r.index}
          item={r}
          selected={r.work != null && selected.has(r.work.id)}
          onToggle={() => r.work && setSelected((sel) => toggleSelected(sel, r.work!.id))}
          selectionFull={full}
        />
      ))}
      <p class="muted table-note">
        "Not found" means nothing close enough is in OpenAlex. It does not prove a reference is invented: books and
        older works are less well covered. "Found" means the work exists, not that every detail of the reference is right.
      </p>
    </div>
  );
}

render(
  <AppShell<ResolveReferencesOutput> toolName="openalex_resolve_references">
    {(data, ctx) => <References data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
