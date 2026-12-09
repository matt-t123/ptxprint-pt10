/** The "Saved “X”." notice in the Configuration row: when it goes away */

export type SavedNoteState = {
  /** There are unsaved changes in the open configuration */
  isDirty: boolean;
  /** A new name is typed in the name box (a Save would make that configuration) */
  typedNew: boolean;
  /** The configuration now chosen */
  configName: string;
};

/** The notice stays until a setting changes, a new name is typed or another configuration is chosen */
export function savedNoteCleared(note: { name: string } | undefined, state: SavedNoteState): boolean {
  return !!note && (state.isDirty || state.typedNew || note.name !== state.configName);
}
