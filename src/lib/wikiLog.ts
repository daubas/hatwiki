const HEADING_PATTERN = /^## \[(\d{4}-\d{2}-\d{2})\]\s+([^|]+?)\s*\|\s*(.+)$/;
const PAGE_PREFIXES = ['concepts/', 'entities/', 'workflows/', 'facts/', 'comparisons/', 'prompts/', 'cases/'];
const PAGE_ID_PATTERN = /^[a-z0-9\-\/]+$/;

function extractPageId(title: string): string | undefined {
  const firstWord = title.split(/\s+/)[0] ?? '';
  if (!PAGE_PREFIXES.some((prefix) => firstWord.startsWith(prefix))) return undefined;
  if (!PAGE_ID_PATTERN.test(firstWord)) return undefined;
  return firstWord;
}

export function parseWikiLog(
  markdown: string,
  limit = 5,
): Array<{ date: string; action: string; title: string; body: string; pageId?: string }> {
  const entries: Array<{ date: string; action: string; title: string; body: string; pageId?: string }> = [];
  const lines = markdown.split('\n');
  let groupedDate = '';

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.startsWith('## ')) groupedDate = /^## (\d{4}-\d{2}-\d{2})$/.exec(line)?.[1] ?? '';
    const match = HEADING_PATTERN.exec(line);
    const grouped = groupedDate ? /^### ([^|]+?)\s*\|\s*(.+)$/.exec(line) : null;
    if (!match && !grouped) continue;

    const [date, action, title] = match ? match.slice(1) : [groupedDate, grouped![1], grouped![2]];
    const trimmedTitle = title.trim();

    let body = '';
    for (let bodyIndex = index + 1; bodyIndex < lines.length; bodyIndex += 1) {
      if (/^#{2,3} /.test(lines[bodyIndex])) break;
      if (body === '' && lines[bodyIndex].trim()) {
        body = lines[bodyIndex].trim().slice(0, 120);
      }
    }

    const pageId = extractPageId(trimmedTitle);
    entries.push({
      date,
      action: action.trim(),
      title: trimmedTitle,
      body,
      ...(pageId ? { pageId } : {}),
    });

    if (entries.length >= limit) break;
  }

  return entries;
}
