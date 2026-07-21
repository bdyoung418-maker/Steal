// Server-only counter utilities — uses Node.js fs to persist counts to a JSON file.
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), ".data");
const COUNTERS_FILE = path.join(DATA_DIR, "counters.json");

export interface Counters {
  pageViews: number;
  searches: number;
}

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function readCounters(): Counters {
  try {
    ensureDir();
    if (!fs.existsSync(COUNTERS_FILE)) return { pageViews: 0, searches: 0 };
    const raw = fs.readFileSync(COUNTERS_FILE, "utf-8");
    const data = JSON.parse(raw);
    return {
      pageViews: typeof data.pageViews === "number" ? data.pageViews : 0,
      searches: typeof data.searches === "number" ? data.searches : 0,
    };
  } catch {
    return { pageViews: 0, searches: 0 };
  }
}

function writeCounters(c: Counters): void {
  ensureDir();
  fs.writeFileSync(COUNTERS_FILE, JSON.stringify(c, null, 2));
}

export function incrementPageViews(): Counters {
  const c = readCounters();
  c.pageViews += 1;
  writeCounters(c);
  return c;
}

export function incrementSearches(): Counters {
  const c = readCounters();
  c.searches += 1;
  writeCounters(c);
  return c;
}
