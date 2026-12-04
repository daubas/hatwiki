export type SearchableGraphNode = {
  id: string;
  title: string;
};

export type GraphInteractionEdge = {
  source: string;
  target: string;
};

export function matchingGraphNodeIds(nodes: readonly SearchableGraphNode[], query: string): string[] {
  const term = query.trim().toLowerCase();
  return nodes
    .filter((node) => !term || `${node.id} ${node.title}`.toLowerCase().includes(term))
    .map((node) => node.id);
}

export function focusedGraphNodeIds(edges: readonly GraphInteractionEdge[], selectedId: string): Set<string> {
  const focused = new Set([selectedId]);
  for (const edge of edges) {
    if (edge.source === selectedId) focused.add(edge.target);
    if (edge.target === selectedId) focused.add(edge.source);
  }
  return focused;
}

export function graphKeyboardAction(key: string): 'select' | 'clear' | undefined {
  if (key === 'Enter' || key === ' ') return 'select';
  if (key === 'Escape') return 'clear';
  return undefined;
}

/**
 * F12：只在元素真的看得見、且尺寸改變時回傳新尺寸。
 * 隱藏分頁的 `clientWidth` 是 0，不能拿備援尺寸覆蓋；重新顯示時才會回傳實際尺寸。
 */
export function nextGraphSize(
  element: { clientWidth: number; clientHeight: number },
  current: { width: number; height: number },
): { width: number; height: number } | null {
  const width = element.clientWidth;
  const height = element.clientHeight;
  if (!width || !height || (width === current.width && height === current.height)) return null;
  return { width, height };
}

type ElementObserver = new (callback: () => void) => { observe(element: Element): void; disconnect(): void };

export function observeElementResize(
  element: Element,
  listener: () => void,
  Observer: ElementObserver | undefined = (globalThis as { ResizeObserver?: ElementObserver }).ResizeObserver,
): () => void {
  if (!Observer) return () => {};
  const observer = new Observer(() => listener());
  observer.observe(element);
  return () => observer.disconnect();
}

export function observeResize(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, listener: () => void): () => void {
  target.addEventListener('resize', listener);
  return () => target.removeEventListener('resize', listener);
}
