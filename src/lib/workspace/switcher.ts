// Which workspaces the switcher offers. The empty placeholder every new account gets (kindChosen false) is hidden unless it is the
// only one or the one being used, so an invited person sees the shop they joined and not a blank extra workspace.
import type { Role } from "./roles";

export type SwitchChoice = { id: string; name: string; role: Role };

export function switcherChoices(list: ReadonlyArray<{ id: string; name: string; role: Role; kindChosen: boolean }>, currentId: string): SwitchChoice[] {
  const real = list.filter((w) => w.kindChosen || w.id === currentId);
  const shown = real.length > 0 ? real : list;
  return shown.map((w) => ({ id: w.id, name: w.name, role: w.role }));
}

/** The switcher is drawn only when there is something to switch to. */
export const showSwitcher = (choices: readonly SwitchChoice[]): boolean => choices.length > 1;
