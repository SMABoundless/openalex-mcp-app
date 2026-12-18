import { render } from "preact";
import { useState } from "preact/hooks";
import type { SnowballCandidate, SnowballLink, SnowballOutput, SnowballSeed, SnowballSet } from "../server/output-types";
import { AppShell, type ShellContext } from "./shared/components/AppShell";
import { CopyButton } from "./shared/components/CopyButton";
import { SelectionBar } from "./shared/components/SelectionBar";
import { WorkCard } from "./shared/components/WorkCard";
import { doiUrl, formatNumber } from "./shared/utils/format";
import { MAX_SELECTED, toggleSelected } from "./shared/utils/selection";
import {
  MAX_SEEDS, type Choice, type SnowballOrder, conditionWords, directionWords, linkedToAtLeast, minSeedChoices, nextCitations, nextLimit,
  orderCandidates, seedFacts, seedNumbers, typeChoices, usd, waitingWords, withTicked, yearChoices,
} from "./shared/utils/snowball";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

/** Candidates listed before "Show more" */
const STEP = 20;

const plural = (n: number, one: string, many = `${one}s`): string => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** A row of buttons that ask again with something changed: a direction, a filter. */
function ToggleRow({ label, options, onNavigate, busy }: { label: string; options: Choice[]; onNavigate: (changes: Record<string, unknown>) => void; busy: boolean }) {
  return (
    <div class="sort-row" role="group" aria-label={label}>
      <span class="sort-label">{label}</span>
      {options.map((o) => (
        <button key={o.label} type="button" class={`copy-button${o.active ? " is-active" : ""}`} aria-pressed={o.active} title={o.title} disabled={busy} onClick={() => onNavigate(o.changes)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One row of a card: the seeds a work is cited by, or the seeds it cites. */
function LinkRow({ label, links, seeds }: { label: string; links: SnowballLink[]; seeds: SnowballSeed[] }) {
  if (links.length === 0) return null;
  return (
    <div class="link-row">
      <span class="sort-label">{label}</span>
      {links.map((link) => {
        const seed = seeds[link.seed - 1];
        return (
          <span class="seed-chip" key={link.seed} title={seed ? `${seed.title}${seed.year ? ` (${seed.year})` : ""}` : undefined}>
            Seed {link.seed}
          </span>
        );
      })}
    </div>
  );
}

/** One whole side as a single query, for rerunning or exporting on openalex.org. */
function SetNote({ label, set }: { label: string; set: SnowballSet | null }) {
  if (!set) return null;
  return (
    <details class="query-note">
      <summary>{label}: {formatNumber(set.total)}</summary>
      <code>{set.oql ?? set.filter}</code>
      <p class="muted">
        <CopyButton text={set.oql ?? set.filter} label="query" />{" "}
        {set.oql ? "Paste it into the OQL tab at openalex.org to rerun or export the whole set." : "An OpenAlex filter: use it in a works search or an export."}
      </p>
    </details>
  );
}

function Snowball({ data, ctx }: { data: SnowballOutput; ctx: ShellContext }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const [order, setOrder] = useState<SnowballOrder>("connected");
  const [listed, setListed] = useState(STEP);

  const seeds = data.seeds;
  const n = seeds.length;
  if (n === 0) {
    return (
      <div class="empty-state">
        <p>None of the seed works named was found in OpenAlex{data.not_found.length > 0 ? `: ${data.not_found.join(", ")}` : "."}</p>
      </div>
    );
  }

  const read = seeds.filter((s) => s.state === "read").length;
  const failed = seeds.filter((s) => s.state === "failed");
  const noList = seeds.filter((s) => s.state === "read" && s.references_read != null && s.references_listed === 0);
  const pulled = seeds.filter((s) => s.is_retracted || s.is_withdrawn);
  const cut = seeds.filter((s) => s.citations_cut);
  const seedIds = seeds.map((s) => s.id);
  // The seeds are named by their OpenAlex IDs when asking again, whatever they were first given as
  const again = (changes: Record<string, unknown> = {}) => ctx.navigate?.({ seed_ids: seedIds, ...changes });
  const candidates = orderCandidates(data.candidates, order);
  const shown = candidates.slice(0, listed);
  const full = selected.size >= MAX_SELECTED;
  const more = nextLimit(data);
  const moreCitations = nextCitations(data);
  const next = withTicked(data, selected);
  const anyCandidates = data.by_seeds.length > 0;
  const kept = conditionWords(data.filter);

  const addToSeeds = () => {
    if (next.added === 0) return;
    setSelected(new Set());
    setListed(STEP);
    ctx.navigate?.({ seed_ids: next.ids });
  };

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>
          {plural(data.candidates_total, "candidate work")} from {plural(n, "seed")}
          {data.filter.min_seeds > 1 && `, linked to at least ${data.filter.min_seeds}`}
        </h2>
        <p class="results-subtitle">
          {[`Snowballing: ${directionWords(data.direction)}, repeats and the seeds themselves left out`, ...kept].join(" · ")}
        </p>
      </header>

      {data.waiting > 0 && (
        <div class="notice" role="status">
          {read} of the {n} seeds have been read so far, because {waitingWords(data.stopped_by)}. The works below come from those {read}.{" "}
          {data.stopped_by === "budget" ? (
            "Carrying on needs the budget to reset, or a key with more credit."
          ) : ctx.navigate ? (
            <button type="button" class="copy-button" onClick={() => again()} disabled={ctx.busy}>
              {ctx.busy ? "Reading…" : `Carry on with the remaining ${data.waiting}`}
            </button>
          ) : (
            "Ask for the snowballing to be carried on."
          )}
        </div>
      )}
      {failed.length > 0 && (
        <div class="notice" role="alert">
          {seedNumbers(failed.map((s) => s.number)).replace(/^s/, "S")} could not be read.{" "}
          {ctx.navigate && data.waiting === 0 && (
            <button type="button" class="copy-button" onClick={() => again()} disabled={ctx.busy}>{ctx.busy ? "Reading…" : "Try again"}</button>
          )}
        </div>
      )}
      {pulled.length > 0 && (
        <div class="notice" role="alert">
          {seedNumbers(pulled.map((s) => s.number)).replace(/^s/, "S")} {pulled.length === 1 ? "is" : "are"} marked retracted or withdrawn in OpenAlex.
        </div>
      )}
      {noList.length > 0 && (
        <div class="notice" role="status">
          OpenAlex holds no reference list for {seedNumbers(noList.map((s) => s.number))}, so the works {noList.length === 1 ? "it cites" : "they cite"} are
          not among the candidates. Check {noList.length === 1 ? "that reference list" : "those reference lists"} by hand, or in another index.
        </div>
      )}
      {data.not_found.length > 0 && (
        <div class="notice" role="status">Not found in OpenAlex, so not among the seeds: {data.not_found.join(", ")}</div>
      )}

      <details class="expandable seed-details" open={n <= 8}>
        <summary>The {plural(n, "seed")}</summary>
        <ol class="plain-list seed-rows">
          {seeds.map((seed) => (
            <li key={seed.id}>
              <span class="seed-chip">Seed {seed.number}</span>{" "}
              <a href={seed.doi ? doiUrl(seed.doi) : `https://openalex.org/${seed.id}`} target="_blank" rel="noopener noreferrer">{seed.title}</a>
              {seed.year ? ` (${seed.year})` : ""}{" "}
              {seed.is_retracted ? <span class="badge status-bad">Retracted</span> : seed.is_withdrawn ? <span class="badge status-bad">Withdrawn or removed</span> : null}
              <span class="muted seed-facts">{seedFacts(seed, data)}</span>
            </li>
          ))}
        </ol>
        {cut.length > 0 && (
          <p class="muted">
            {cut.length === 1 ? "One seed has" : `${formatNumber(cut.length)} seeds have`} more citing works than the {formatNumber(data.citations_per_seed)} read
            for each. A year or type below narrows them before they are read, which does more than reading further.{" "}
            {ctx.navigate && moreCitations != null && (
              <button type="button" class="copy-button" onClick={() => again({ citations_per_seed: moreCitations })} disabled={ctx.busy}>
                Read {formatNumber(moreCitations)} for each
              </button>
            )}
          </p>
        )}
      </details>

      {/* Where the view may not ask again, the buttons below are missing, and this line says what they would */}
      {!ctx.navigate && anyCandidates && (
        <p class="muted">{data.by_seeds.map((b) => `Linked to ${plural(b.seeds, "seed")}: ${formatNumber(b.works)}`).join(" · ")}</p>
      )}

      {ctx.navigate && (
        <>
          <ToggleRow
            label="Take"
            busy={ctx.busy}
            onNavigate={again}
            options={[
              { label: "Both ways", active: data.direction === "both", changes: { direction: "both" }, title: "The works the seeds cite, and the works that cite the seeds" },
              { label: "Cited by the seeds", active: data.direction === "backward", changes: { direction: "backward" }, title: "Backward: only the works in the seeds' reference lists" },
              { label: "Citing the seeds", active: data.direction === "forward", changes: { direction: "forward" }, title: "Forward: only the works that cite the seeds" },
            ]}
          />
          <ToggleRow label="Published" busy={ctx.busy} onNavigate={again} options={yearChoices(data.filter.year, new Date().getFullYear())} />
          <ToggleRow label="Type" busy={ctx.busy} onNavigate={again} options={typeChoices(data.filter.types)} />
          {cut.length > 0 && (
            <ToggleRow
              label="Past the limit, take"
              busy={ctx.busy}
              onNavigate={again}
              options={[
                { label: "Most cited", active: data.citing_order === "most_cited", changes: { citing_order: "most_cited" }, title: `For a seed with more than ${formatNumber(data.citations_per_seed)} citing works, read the most cited` },
                { label: "Newest", active: data.citing_order === "newest", changes: { citing_order: "newest" }, title: `For a seed with more than ${formatNumber(data.citations_per_seed)} citing works, read the newest` },
              ]}
            />
          )}
          {n > 1 && anyCandidates && (
            <div class="sort-row" role="group" aria-label="Linked to at least">
              <span class="sort-label">Linked to at least</span>
              {minSeedChoices(data).map((k) => (
                <button key={k} type="button" class={`copy-button${data.filter.min_seeds === k ? " is-active" : ""}`} aria-pressed={data.filter.min_seeds === k} disabled={ctx.busy} onClick={() => again({ min_seeds: k })}>
                  {plural(k, "seed")} <span class="count" title={`${formatNumber(linkedToAtLeast(data, k))} candidates are linked to at least ${k}`}>{formatNumber(linkedToAtLeast(data, k))}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {data.candidates.length === 0 ? (
        <div class="empty-state">
          <p>
            {read === 0 ? "No seed has been read yet, so there are no candidates."
              : anyCandidates ? `No work is linked to ${data.filter.min_seeds} seeds or more.`
              : kept.length > 0 ? "No work linked to the seeds passes these filters."
              : "OpenAlex lists no references or citing works for the seeds read."}
          </p>
        </div>
      ) : (
        <>
          <div class="sort-row" role="group" aria-label="Order">
            <span class="sort-label">Order</span>
            {([
              { order: "connected", label: "Most connected", title: "Linked to the most seeds first; then the most links; then the most cited" },
              { order: "cited", label: "Most cited", title: "By citation count" },
              { order: "newest", label: "Newest", title: "By publication date" },
            ] as { order: SnowballOrder; label: string; title: string }[]).map((o) => (
              <button key={o.order} type="button" class={`copy-button${order === o.order ? " is-active" : ""}`} aria-pressed={order === o.order} title={o.title} onClick={() => { setOrder(o.order); setListed(STEP); }}>
                {o.label}
              </button>
            ))}
          </div>
          <SelectionBar
            works={shown.map((c) => c.work)}
            selected={selected}
            onChange={setSelected}
            ctx={ctx}
            selectLabel="Select those shown"
            unselectLabel="Unselect those shown"
            extra={ctx.navigate && selected.size > 0 && (
              <button
                type="button"
                class="copy-button"
                disabled={ctx.busy || next.added === 0}
                title={next.added === 0 ? `A snowballing takes ${MAX_SEEDS} seeds at most` : "Run again with the ticked works among the seeds: what was read is kept, and only the new seeds are read"}
                onClick={addToSeeds}
              >
                Add {next.left > 0 ? `${next.added} of the ticked` : "the ticked"} to the seeds
              </button>
            )}
          />
          <ol class="results-list numbered-list">
            {shown.map((c: SnowballCandidate) => (
              <li key={c.work.id} class="numbered-item">
                <WorkCard
                  work={c.work}
                  selected={selected.has(c.work.id)}
                  onToggle={() => setSelected((s) => toggleSelected(s, c.work.id))}
                  selectionFull={full}
                  marks={
                    <>
                      <span class="badge badge-hybrid" title="How many of the seeds this work is linked to">
                        {c.seeds === n && n > 1 ? `All ${n} seeds` : `${c.seeds} of ${plural(n, "seed")}`}
                      </span>
                      {c.is_retracted ? <span class="badge status-bad">Retracted</span> : c.is_withdrawn ? <span class="badge status-bad">Withdrawn or removed</span> : null}
                    </>
                  }
                >
                  <div class="link-rows">
                    <LinkRow label="Cited by" links={c.links.filter((l) => l.kind === "cited_by_seed")} seeds={seeds} />
                    <LinkRow label="Cites" links={c.links.filter((l) => l.kind === "cites_seed")} seeds={seeds} />
                  </div>
                </WorkCard>
              </li>
            ))}
          </ol>
          <div class="button-row">
            {listed < candidates.length && (
              <button type="button" class="copy-button" onClick={() => setListed(listed + STEP)}>
                Show {Math.min(STEP, candidates.length - listed)} more
              </button>
            )}
            <span class="muted">
              {formatNumber(shown.length)} of {formatNumber(data.candidates.length)} shown
              {data.candidates_total > data.candidates.length && `; these are the ${formatNumber(data.candidates.length)} most connected of ${formatNumber(data.candidates_total)}`}
            </span>
            {more != null && ctx.navigate && (
              <button type="button" class="copy-button" onClick={() => again({ limit: more })} disabled={ctx.busy}>
                Fetch the {formatNumber(more)} most connected
              </button>
            )}
          </div>
        </>
      )}

      {data.methods_note && (
        <details class="query-note methods-note">
          <summary>For the methods section</summary>
          <blockquote>{data.methods_note}</blockquote>
          <p class="muted">
            <CopyButton text={data.methods_note} label="paragraph" /> What was searched, when, from what and with what limits. Edit it to fit the review.
          </p>
        </details>
      )}
      <SetNote label="Every work the seeds cite" set={data.sets.backward} />
      <SetNote label="Every work citing a seed" set={data.sets.forward} />

      <p class="muted table-note">
        A work linked to more seeds comes first; among equals, the one with more links, then the more cited.
        {n === 1 && " With one seed every work is linked once, so several seeds are what make the order tell."} This is one step out from the
        seeds: tick the works that belong and add them to the seeds to go a step further. OpenAlex holds no reference list for about one
        work in five, and a preprint and its published version are separate works, so both can appear.
        {data.cost_usd > 0 && ` This run cost about ${usd(data.cost_usd)} of the OpenAlex budget.`}
      </p>
    </div>
  );
}

render(
  <AppShell<SnowballOutput> toolName="openalex_snowball_works" expandable>
    {(data, ctx) => <Snowball data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
