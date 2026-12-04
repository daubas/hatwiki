/**
 * 只解析 wiki frontmatter 需要的 YAML 子集：頂層純量、純量清單、以及 `- key: value` 物件清單。
 * Worker 端不引入 YAML 套件；無法辨識的寫法直接略過，不丟錯。
 */
export type FrontmatterValue = string | string[] | Array<Record<string, string>>;

export type ParsedMarkdown = {
  data: Record<string, FrontmatterValue>;
  body: string;
  hasFrontmatter: boolean;
};

export type WikiCitation = { id: string; resource: string; title?: string; access?: string; summary?: string };

export type WikiPageMetadata = {
  type?: string;
  title?: string;
  description?: string;
  resource?: string;
  status?: string;
  staleAfter?: string;
  visibility?: string;
  citations?: WikiCitation[];
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function unquote(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value.replace(/\s+#.*$/, '');
}

function keyValue(line: string): [string, string] | null {
  const match = /^([A-Za-z_][\w-]*):(?:\s+(.*)|\s*)$/.exec(line);
  return match ? [match[1], match[2] ?? ''] : null;
}

export function parseMarkdownFrontmatter(content: string): ParsedMarkdown {
  const match = FRONTMATTER.exec(content);
  if (!match) return { data: {}, body: content, hasFrontmatter: false };

  const data: Record<string, FrontmatterValue> = {};
  const lines = match[1].split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    index += 1;
    if (!line.trim() || line.trimStart().startsWith('#') || /^\s/.test(line)) continue;
    const pair = keyValue(line);
    if (!pair) continue;
    const [key, rawValue] = pair;
    if (rawValue.trim()) {
      data[key] = unquote(rawValue);
      continue;
    }

    // 區塊清單：收集縮排的 `- ` 項目。
    const items: Array<string | Record<string, string>> = [];
    let current: Record<string, string> | null = null;
    let itemIndent = -1;
    while (index < lines.length) {
      const next = lines[index];
      if (next.trim() && !/^\s/.test(next) && !next.startsWith('- ')) break;
      index += 1;
      if (!next.trim() || next.trim().startsWith('#')) continue;
      const indent = next.length - next.trimStart().length;
      const trimmed = next.trim();
      if (trimmed.startsWith('- ') || trimmed === '-') {
        itemIndent = indent;
        const rest = trimmed.slice(1).trim();
        const inner = rest ? keyValue(rest) : null;
        if (inner && !/^["']/.test(rest)) {
          current = { [inner[0]]: unquote(inner[1]) };
          items.push(current);
        } else {
          current = null;
          if (rest) items.push(unquote(rest));
        }
        continue;
      }
      if (current && indent > itemIndent) {
        const inner = keyValue(trimmed);
        if (inner) current[inner[0]] = unquote(inner[1]);
      }
    }
    if (items.length === 0) continue;
    data[key] = items.every((item) => typeof item === 'string')
      ? items as string[]
      : items.filter((item): item is Record<string, string> => typeof item === 'object');
  }

  return { data, body: content.slice(match[0].length), hasFrontmatter: true };
}

function scalar(value: FrontmatterValue | undefined): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function publicPageResource(value: unknown): string | undefined {
  const resource = typeof value === 'string' ? value.trim() : '';
  return /^https?:\/\//i.test(resource) ? resource : undefined;
}

export function wikiPageMetadata(data: Record<string, FrontmatterValue>): WikiPageMetadata {
  const sources = data.sources;
  const citations = Array.isArray(sources)
    ? sources.flatMap((source) => {
      if (!source || typeof source !== 'object') return [];
      const id = source.id?.trim();
      const resource = source.resource?.trim();
      if (!id || !resource) return [];
      return [{
        id,
        resource,
        ...(source.title?.trim() ? { title: source.title.trim() } : {}),
        ...(source.access?.trim() ? { access: source.access.trim() } : {}),
        ...(source.summary?.trim() ? { summary: source.summary.trim() } : {}),
      }];
    })
    : [];
  const metadata: WikiPageMetadata = {};
  for (const [field, key] of [['type', 'type'], ['title', 'title'], ['description', 'description'], ['status', 'status'], ['staleAfter', 'stale_after'], ['visibility', 'visibility']] as const) {
    const value = scalar(data[key]);
    if (value) metadata[field] = value;
  }
  if (citations.length > 0) metadata.citations = citations;
  const resource = publicPageResource(data.resource);
  if (resource) metadata.resource = resource;
  return metadata;
}

export function frontmatterStatus(content: string): string | undefined {
  return scalar(parseMarkdownFrontmatter(content).data.status)?.toLowerCase();
}
