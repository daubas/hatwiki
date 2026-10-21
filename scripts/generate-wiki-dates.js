import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wikiTarget = process.env.HATWIKI_WIKI_DIR || path.join(rootDir, 'wiki');

let repoDir = wikiTarget;
try {
  repoDir = fs.realpathSync(wikiTarget);
} catch {
  // use wikiTarget as fallback
}

const pageDates = {};
let latestBatchDate = '';

try {
  const stdout = execFileSync('git', ['-C', repoDir, 'log', '--name-status', '--format=COMMIT:%aI'], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

  let currentDate = '';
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
          const existing = pageDates[pageId];
          if (!existing) {
            pageDates[pageId] = { createdAt: currentDate, updatedAt: currentDate };
          } else {
            existing.createdAt = currentDate;
          }
        }
      }
    }
  }

  for (const [pageId, info] of Object.entries(pageDates)) {
    if (pageId !== 'index' && pageId !== 'log' && !pageId.startsWith('raw/')) {
      if (!latestBatchDate || info.createdAt.localeCompare(latestBatchDate) > 0) {
        latestBatchDate = info.createdAt;
      }
    }
  }
} catch (e) {
  console.warn('[generate-wiki-dates] Warning: git log failed, falling back:', e.message);
}

const outDir = path.join(rootDir, 'src', 'data');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'wikiDates.json');

const payload = {
  latestBatchDate,
  pageDates,
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf-8');
console.log(`[generate-wiki-dates] Generated ${Object.keys(pageDates).length} page dates. Latest batch: ${latestBatchDate}`);
