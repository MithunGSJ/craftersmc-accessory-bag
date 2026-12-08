import fs from 'fs';
import path from 'path';

import { extractRecipesForAccessory, ScrapedAccessoryRecipe } from './extractWikiRecipes.ts';
import { evaluateObtainability, isObtainableAccessory } from '../src/logic/wikiBrain.ts';

export interface ScrapedAccessory {
  id: string;
  name: string;
  rarity: string;
  description: string;
  source: string;
  imageFileName?: string;
  spriteUrl?: string;
  isObtainable?: boolean;
  statusFlag?: string;
}

const WIKI_API_URL = 'https://craftersmc.wiki.gg/api.php?action=parse&page=Accessories&prop=text&format=json';
const WIKI_BASE_IMAGE_URL = 'https://craftersmc.wiki.gg/images';
const ICONS_DIR = path.resolve(process.cwd(), 'public/icons/accessories');

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|(nbsp|amp|quot|apos|lt|gt));/gi,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (dec) return String.fromCodePoint(parseInt(dec, 10));
      switch (named?.toLowerCase()) {
        case 'nbsp':
          return ' ';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        default:
          return match;
      }
    }
  );
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMinetipDescription(rawMinetip: string): string {
  return decodeHtmlEntities(rawMinetip)
    .replace(/\{icon:[^}]*\}/gi, '')
    .replace(/&[0-9a-fklmnorjsu]/gi, '')
    .replace(/\/+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:Source Collection:\s*[^.!?]+|Counter:\s*\d+)\s*$/i, '')
    .trim();
}

function parseRarity(tdHtml: string): string {
  const match = tdHtml.match(/Icon[_\s]+([A-Za-z_\s]+)\.png/i);
  if (match) {
    const raw = match[1].trim().toUpperCase().replace(/\s+/g, '_');
    if (raw === 'VERY_SPECIAL') return 'VERY_SPECIAL';
    return raw;
  }
  return 'COMMON';
}

function extractBalancedTagBlocks(html: string, tagName: string): string[] {
  const tagPattern = new RegExp(`<(\\/?)${tagName}(?=[\\s>/])[^>]*>`, 'gi');
  const blocks: string[] = [];
  let depth = 0;
  let blockStart = -1;
  let match: RegExpExecArray | null;

  while ((match = tagPattern.exec(html)) !== null) {
    const isClosing = match[1] === '/';
    if (!isClosing) {
      if (depth === 0) {
        blockStart = match.index;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && blockStart !== -1) {
        blocks.push(html.slice(blockStart, match.index + match[0].length));
        blockStart = -1;
      }
    }
  }

  return blocks;
}

function selectAccessoriesTable(html: string): string {
  const tables = extractBalancedTagBlocks(html, 'table');
  if (tables.length === 0) return html;

  const preferred = tables.find(
    table => /<th\b[^>]*>[\s\S]*?Accessory[\s\S]*?<\/th>/i.test(table) && /<th\b[^>]*>[\s\S]*?Rarity[\s\S]*?<\/th>/i.test(table)
  );
  if (preferred) return preferred;

  return tables.reduce((largest, current) => (current.length > largest.length ? current : largest), tables[0]);
}

function reconstructLogicalRows(tableHtml: string): {
  isSlotLayout: boolean | undefined;
  rows: string[][];
} {
  const outerRows = extractBalancedTagBlocks(tableHtml, 'tr');
  const activeRowspans = new Map<number, { remaining: number; html: string }>();
  const logicalRows: string[][] = [];
  let isSlotLayout: boolean | undefined;

  for (const rowHtml of outerRows) {
    if (/<th\b/i.test(rowHtml)) {
      if (isSlotLayout === undefined && /<th\b[^>]*>\s*Slot\s*<\/th>/i.test(rowHtml)) {
        isSlotLayout = true;
      }
      continue;
    }

    const rawCells = extractBalancedTagBlocks(rowHtml, 'td');
    if (rawCells.length === 0) continue;

    const totalCols = Math.max(4, rawCells.length + activeRowspans.size);
    const cols: string[] = [];
    let rawIdx = 0;

    for (let colIdx = 0; colIdx < totalCols; colIdx++) {
      const span = activeRowspans.get(colIdx);
      if (span && span.remaining > 0) {
        cols.push(span.html);
        if (span.remaining > 1) {
          activeRowspans.set(colIdx, { remaining: span.remaining - 1, html: span.html });
        } else {
          activeRowspans.delete(colIdx);
        }
      } else {
        const cell = rawCells[rawIdx] ?? '';
        rawIdx++;
        cols.push(cell);

        const rowspanMatch = cell.match(/^<td\b[^>]*\browspan\s*=\s*["']?(\d+)/i);
        const rowspanCount = rowspanMatch ? parseInt(rowspanMatch[1], 10) : 1;
        if (rowspanCount > 1) {
          activeRowspans.set(colIdx, { remaining: rowspanCount - 1, html: cell });
        }
      }
    }

    logicalRows.push(cols);
  }

  return { isSlotLayout, rows: logicalRows };
}

export function parseWikiAccessoriesHtml(html: string): ScrapedAccessory[] {
  const tableHtml = selectAccessoriesTable(html);
  const { isSlotLayout, rows } = reconstructLogicalRows(tableHtml);
  const accessories: ScrapedAccessory[] = [];

  for (const cells of rows) {
    if (cells.length < 4) continue;
    const [cell0, cell1, cell2, cell3] = cells;

    const rowUsesSlotLayout =
      isSlotLayout ??
      (/class="invslot"|<table\b/i.test(cell0) || (!/class="mcfont"|title="/i.test(cell0) && /class="mcfont"|title="/i.test(cell1)));

    const nameCell = rowUsesSlotLayout ? cell1 : cell0;
    const rarityCell = rowUsesSlotLayout ? cell2 : cell1;
    const sourceCell = cell3;

    const altImgMatch = nameCell.match(/<img[^>]+alt="([^"]+\.png)"/i);
    const srcImgMatch = altImgMatch ? null : nameCell.match(/src="\/images\/(?:thumb\/)?([^/"]+\.png)/i);
    let rawImageFileName: string | undefined;
    if (altImgMatch) {
      rawImageFileName = decodeHtmlEntities(altImgMatch[1]);
    } else if (srcImgMatch) {
      try {
        rawImageFileName = decodeURIComponent(srcImgMatch[1]);
      } catch {
        rawImageFileName = srcImgMatch[1];
      }
    }
    const imageFileName = rawImageFileName ? rawImageFileName.replace(/\s+/g, '_') : undefined;

    const nameMatch =
      nameCell.match(/class="mcfont">([^<]+)<\/span>/i) ||
      nameCell.match(/title="([^"]+)"/i);
    if (!nameMatch) continue;

    const name = decodeHtmlEntities(nameMatch[1].trim());
    const cleanForId = name.replace(/['’]/g, '').trim();
    const id = cleanForId.toUpperCase().replace(/[^A-Z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    if (!id) continue;

    const rarity = parseRarity(rarityCell);

    let description = '';
    if (rowUsesSlotLayout) {
      const minetipMatch = cell0.match(/data-minetip-text="([^"]*)"/i);
      description = minetipMatch ? cleanMinetipDescription(minetipMatch[1]) : '';
    } else {
      description = stripHtml(cell2);
    }

    const source = stripHtml(sourceCell);
    const spriteUrl = imageFileName ? `${WIKI_BASE_IMAGE_URL}/${imageFileName}` : undefined;
    const obtainability = evaluateObtainability({ name, source, description });

    accessories.push({
      id,
      name,
      rarity,
      description,
      source,
      imageFileName,
      spriteUrl,
      isObtainable: obtainability.isObtainable,
      statusFlag: obtainability.status
    });
  }

  return accessories;
}

async function fetchWithRetry(url: string, init?: RequestInit, retries = 4): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(30000)
      });
      if (!res.ok && (res.status >= 500 || res.status === 429)) {
        console.warn(`⏳ HTTP ${res.status} from ${url} (attempt ${attempt}/${retries}). Retrying...`);
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, attempt * 3000));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, attempt * 3000));
      }
    }
  }
  throw lastError || new Error(`Network request failed after ${retries} attempts`);
}

export async function scrapeWikiAccessories(): Promise<ScrapedAccessory[]> {
  const res = await fetchWithRetry(WIKI_API_URL, {
    headers: { 'User-Agent': 'CraftersMCAccessoryScraper/1.0' }
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch wiki page: HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    error?: { code?: string; info?: string };
    parse?: { text?: Record<string, string> };
  };
  if (data.error) {
    throw new Error(`MediaWiki API error: ${data.error.code || 'unknown'} ${data.error.info || ''}`.trim());
  }

  const html = data.parse?.text?.['*'] || '';
  const accessories = parseWikiAccessoriesHtml(html);
  if (accessories.length === 0) {
    throw new Error('Parsed 0 accessories from CraftersMC Wiki HTML; page layout or response may have changed.');
  }

  return accessories;
}

export async function downloadSprite(url: string, targetPath: string): Promise<boolean> {
  try {
    const res = await fetchWithRetry(url, {
      headers: { 'User-Agent': 'CraftersMCAccessoryScraper/1.0' }
    });
    if (!res.ok) return false;
    const arrayBuffer = await res.arrayBuffer();
    fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
    return true;
  } catch {
    return false;
  }
}

export async function runWikiSync(): Promise<{
  scrapedCount: number;
  downloadedSprites: number;
  existingSprites: number;
  failedSprites: number;
  items: ScrapedAccessory[];
}> {
  console.log('🔄 Connecting to CraftersMC MediaWiki API...');
  let items: ScrapedAccessory[] = [];
  const wikiAccessoriesPath = path.resolve(process.cwd(), 'src/data/wikiAccessories.json');

  let usedFallbackCache = false;
  try {
    items = await scrapeWikiAccessories();
    console.log(`✅ Parsed ${items.length} accessories from official Wiki table.`);
  } catch (err: unknown) {
    if (fs.existsSync(wikiAccessoriesPath)) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(`⚠️ Warning: MediaWiki API request failed (${errMsg}). Preserving existing cached catalog.`);
      try {
        const cached = JSON.parse(fs.readFileSync(wikiAccessoriesPath, 'utf8'));
        if (!Array.isArray(cached) || cached.length === 0) {
          throw err;
        }
        items = cached;
        usedFallbackCache = true;
        console.log(`📦 Loaded ${items.length} accessories from existing cache.`);
      } catch {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (!fs.existsSync(ICONS_DIR)) {
    fs.mkdirSync(ICONS_DIR, { recursive: true });
  }

  let downloadedSprites = 0;
  let existingSprites = 0;
  let failedSprites = 0;

  for (const item of items) {
    if (!item.spriteUrl) continue;
    const fileName = `${item.id.toLowerCase()}.png`;
    const targetPath = path.join(ICONS_DIR, fileName);

    if (fs.existsSync(targetPath)) {
      existingSprites++;
    } else {
      console.log(`📥 Downloading missing sprite for ${item.name}: ${item.spriteUrl}`);
      const success = await downloadSprite(item.spriteUrl, targetPath);
      if (success) {
        downloadedSprites++;
      } else {
        failedSprites++;
      }
    }
  }

  // Save parsed accessories to wikiAccessories.json with atomic write only when freshly scraped and non-empty
  if (!usedFallbackCache && items.length > 0) {
    const tempAccPath = `${wikiAccessoriesPath}.tmp.${Date.now()}`;
    fs.writeFileSync(tempAccPath, JSON.stringify(items, null, 2));
    fs.renameSync(tempAccPath, wikiAccessoriesPath);
  }

  // Scrape crafting recipes from wiki pages
  const wikiRecipesPath = path.resolve(process.cwd(), 'src/data/wikiRecipes.json');
  const recipesMap: Record<string, ScrapedAccessoryRecipe> = {};
  if (fs.existsSync(wikiRecipesPath)) {
    try {
      Object.assign(recipesMap, JSON.parse(fs.readFileSync(wikiRecipesPath, 'utf8')));
    } catch {
      // ignore parse error
    }
  }

  let scrapedRecipes = 0;
  for (const item of items) {
    if (!isObtainableAccessory(item)) continue;
    const isCrafted = item.source.toLowerCase().includes('craft') || item.source.toLowerCase().includes('collection');
    if (isCrafted && !recipesMap[item.id]) {
      await new Promise(r => setTimeout(r, 200)); // Pace requests to avoid 429
      const pageTitle = item.name.replace(/ /g, '_');
      const extracted = await extractRecipesForAccessory(pageTitle);
      for (const r of extracted) {
        recipesMap[r.targetId] = r;
        scrapedRecipes++;
      }
    }
  }
  const tempRecPath = `${wikiRecipesPath}.tmp.${Date.now()}`;
  fs.writeFileSync(tempRecPath, JSON.stringify(recipesMap, null, 2));
  fs.renameSync(tempRecPath, wikiRecipesPath);
  console.log(`📜 Wiki recipes synced: ${Object.keys(recipesMap).length} total recipes (${scrapedRecipes} newly scraped).`);

  console.log(`📊 Wiki Sync Complete: ${items.length} items parsed, ${existingSprites} sprites existing, ${downloadedSprites} downloaded, ${failedSprites} failed.`);

  return {
    scrapedCount: items.length,
    downloadedSprites,
    existingSprites,
    failedSprites,
    items
  };
}

if (process.argv[1] && process.argv[1].endsWith('syncWikiData.ts')) {
  runWikiSync()
    .then(stats => {
      const evidencePath = path.resolve(process.cwd(), 'tmp/evidence_feat_027_wiki_sync.json');
      if (!fs.existsSync('tmp')) fs.mkdirSync('tmp');
      fs.writeFileSync(evidencePath, JSON.stringify(stats, null, 2));
      console.log(`📝 Evidence saved to ${evidencePath}`);
    })
    .catch(err => {
      console.error('❌ Wiki sync failed:', err);
      process.exit(1);
    });
}
