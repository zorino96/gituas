// A database that does not answer at all must not keep the fault notices waiting for ever: after ten seconds the step is given up.
const WAIT_MS = 10_000;

export function within<T>(work: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error("late")), WAIT_MS);
    timer.unref?.();
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
