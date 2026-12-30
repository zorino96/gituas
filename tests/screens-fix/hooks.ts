// A very small stand-in for React's hooks, so a client component can be called as a function and its handlers pressed (no DOM here).
// A test file mocks "react" with `hookMock`, then `mount()` renders; `tree()` re-renders with the state kept.
type Node = { type?: unknown; props?: Record<string, unknown> };

let slots: unknown[] = [];
let at = 0;
let effects: (() => void)[] = [];
let waiting: Promise<unknown>[] = [];

const same = (a: unknown[] | undefined, b: unknown[] | undefined) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export const hookMock = {
  useId: () => "id",
  useState(initial: unknown) {
    const i = at++;
    if (!(i in slots)) slots[i] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [slots[i], (next: unknown) => (slots[i] = typeof next === "function" ? (next as (p: unknown) => unknown)(slots[i]) : next)];
  },
  useRef(initial: unknown) {
    const i = at++;
    if (!(i in slots)) slots[i] = { current: initial };
    return slots[i];
  },
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useTransition: () => [false, (fn: () => unknown) => void waiting.push(Promise.resolve(fn()))],
  useEffect(fn: () => void, deps?: unknown[]) {
    const i = at++;
    const before = slots[i] as { deps?: unknown[] } | undefined;
    if (!before || !same(before.deps, deps)) effects.push(fn);
    slots[i] = { deps };
  },
};

export function mount<T>(render: () => T) {
  slots = [];
  effects = [];
  waiting = [];
  const tree = (attach?: (node: Node) => void): T => {
    at = 0;
    const out = render();
    if (attach) walk(out, attach);
    for (const run of effects.splice(0)) run();
    return out;
  };
  return { tree, settle: async () => void (await Promise.all(waiting.splice(0))) };
}

export function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  const el = node as Node;
  if (!el || typeof el !== "object" || !el.props) return;
  visit(el);
  walk(el.props.children, visit);
}

export function all(node: unknown, test: (n: Node) => boolean): Node[] {
  const out: Node[] = [];
  walk(node, (n) => {
    if (test(n)) out.push(n);
  });
  return out;
}

/** The words inside a node. */
export function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf((node as Node)?.props?.children ?? "");
}
