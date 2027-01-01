import { AsyncLocalStorage } from "node:async_hooks";

/**
 * A publish call that was cut off (timeout or abort) may still have gone through on the platform's side. The caller that must not repeat
 * a post (the MCP write tools) runs the work inside `watchInDoubt` and reads the box afterwards: the result alone says only "failed".
 */
export interface DoubtBox {
  inDoubt: boolean;
}
const store = new AsyncLocalStorage<DoubtBox>();

export function watchInDoubt<T>(box: DoubtBox, fn: () => Promise<T>): Promise<T> {
  return store.run(box, fn);
}

/** Said by a publisher whose last call, the one that makes the post live, was sent and not answered. */
export function markInDoubt(): void {
  const box = store.getStore();
  if (box) box.inDoubt = true;
}
