import { useState } from "preact/hooks";
import type { WorkOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { WorkCard } from "./WorkCard";
import { SelectionBar } from "./SelectionBar";
import { MAX_SELECTED, toggleSelected } from "../utils/selection";

interface SelectableWorksProps {
  works: WorkOutput[];
  ctx: ShellContext;
  compact?: boolean;
}

/**
 * A short list of work cards that is not paged, such as a sample or a
 * "most cited" list, with a checkbox on each card and the export bar above.
 */
export function SelectableWorks({ works, ctx, compact }: SelectableWorksProps) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const full = selected.size >= MAX_SELECTED;
  return (
    <>
      <SelectionBar
        works={works}
        selected={selected}
        onChange={setSelected}
        ctx={ctx}
        selectLabel="Select all"
        unselectLabel="Unselect all"
      />
      {works.map((work) => (
        <WorkCard
          key={work.id}
          work={work}
          compact={compact}
          selected={selected.has(work.id)}
          onToggle={() => setSelected((s) => toggleSelected(s, work.id))}
          selectionFull={full}
        />
      ))}
    </>
  );
}
