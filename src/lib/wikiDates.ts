import wikiDatesJson from '../data/wikiDates.json' with { type: 'json' };

export interface WikiDateInfo {
  createdAt: string;
  updatedAt: string;
}

export interface WikiDatesResult {
  pageDates: Map<string, WikiDateInfo>;
  latestBatchDate: string;
}

export function parseGitLogOutput(stdout: string): WikiDatesResult {
  const pageDates = new Map<string, WikiDateInfo>();
  let currentDate = '';
  let latestBatchDate = '';

  const lines = stdout.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('COMMIT:')) {
      currentDate = trimmed.slice(7, 17);
    } else {
      const parts = trimmed.split('\t');
      if (parts.length >= 2) {
        const filePath = parts[1];
        if (filePath.endsWith('.md')) {
          const pageId = filePath.slice(0, -3);
          const existing = pageDates.get(pageId);
          if (!existing) {
            pageDates.set(pageId, { createdAt: currentDate, updatedAt: currentDate });
          } else {
            existing.createdAt = currentDate;
          }
        }
      }
    }
  }

  for (const [pageId, info] of pageDates.entries()) {
    if (pageId !== 'index' && pageId !== 'log' && !pageId.startsWith('raw/')) {
      if (!latestBatchDate || info.createdAt.localeCompare(latestBatchDate) > 0) {
        latestBatchDate = info.createdAt;
      }
    }
  }

  return { pageDates, latestBatchDate };
}

export function getWikiDates(_repoDir?: string): WikiDatesResult {
  const pageDates = new Map<string, WikiDateInfo>();
  if (wikiDatesJson && typeof wikiDatesJson === 'object') {
    const rawMap = (wikiDatesJson as { pageDates?: Record<string, WikiDateInfo> }).pageDates || {};
    for (const [k, v] of Object.entries(rawMap)) {
      pageDates.set(k, v);
    }
    const latestBatchDate = (wikiDatesJson as { latestBatchDate?: string }).latestBatchDate || '';
    return { pageDates, latestBatchDate };
  }
  return { pageDates, latestBatchDate: '' };
}
