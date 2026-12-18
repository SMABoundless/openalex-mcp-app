// Showing a view in the whole window instead of in the conversation.

/** The two ways an expandable view asks to be shown. */
export type ViewMode = "inline" | "fullscreen";

/**
 * What an expandable view tells the host it can do. The server says the same
 * on the view's resource (server/resources/ui-resources.ts); the view repeats
 * it for hosts that only read what the view sends.
 */
export const EXPANDABLE_MODES: ViewMode[] = ["inline", "fullscreen"];

export interface DisplayState {
  /** True while the host shows the view in the whole window */
  expanded: boolean;
  /** True when the host says it can show a view in the whole window */
  offered: boolean;
}

export const INLINE: DisplayState = { expanded: false, offered: false };

/** The part of the host's context that says how a view is shown. */
interface DisplayContext {
  displayMode?: string;
  availableDisplayModes?: string[];
}

/**
 * The display state after the host has said something about it. The host
 * sends only what changed, so anything it leaves out stays as it was.
 */
export function withContext(state: DisplayState, context: DisplayContext | null | undefined): DisplayState {
  if (!context) return state;
  return {
    expanded: context.displayMode == null ? state.expanded : context.displayMode === "fullscreen",
    offered: Array.isArray(context.availableDisplayModes) ? context.availableDisplayModes.includes("fullscreen") : state.offered,
  };
}

/**
 * Whether a view shows the button. Only a view built for the whole window
 * offers to expand, and only where the host can do it. A view that is already
 * expanded always shows the way back.
 */
export function showsExpand(expandable: boolean, state: DisplayState): boolean {
  return expandable && (state.offered || state.expanded);
}

/** The mode the button asks for: the one the view is not in. */
export function otherMode(state: DisplayState): ViewMode {
  return state.expanded ? "inline" : "fullscreen";
}

/** The button's words, and the fuller hint shown on hover. */
export function expandWords(state: DisplayState): { label: string; hint: string } {
  return state.expanded
    ? { label: "Exit full view", hint: "Put this view back in the conversation" }
    : { label: "Expand", hint: "Show this view in the whole window" };
}
