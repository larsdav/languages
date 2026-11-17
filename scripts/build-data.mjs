// Turns content/<language>/*.txt into public/data/<language>/*.json
// and writes public/data/languages.json. Adding a language means adding
// a folder under content/ with a language.json and one .txt file per pack.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const CONTENT = join(ROOT, "content");
const OUT = join(ROOT, "public", "data");

export function itemId(es) {
  return es
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

export function parsePack(text, packId) {
  const items = [];
  const seen = new Map();
  let section = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith("## ")) {
      section = line.slice(3).trim();
      return;
    }
    if (line.startsWith("#")) return;
    const parts = line.split("|").map((s) => s.trim());
    if (parts.length < 2 || parts.length > 3 || !parts[0] || !parts[1]) {
      throw new Error(`${packId}.txt line ${i + 1}: expected "Spanish | English | note", got: ${raw}`);
    }
    const [es, en, note] = parts;
    const id = itemId(es);
    if (!id) throw new Error(`${packId}.txt line ${i + 1}: empty id for "${es}"`);
    if (seen.has(id)) {
      throw new Error(`${packId}.txt line ${i + 1}: "${es}" duplicates line ${seen.get(id)}`);
    }
    seen.set(id, i + 1);
    const item = { id, es, en };
    if (note) item.note = note;
    if (section) item.section = section;
    items.push(item);
  });
  return items;
}

// Round-robins a pack's sections in the given order, so the first cards are
// a mix (food, numbers, verbs…) instead of one long section after another.
export function mixSections(items, order) {
  const queues = new Map(order.map((s) => [s, []]));
  for (const it of items) {
    if (!queues.has(it.section)) throw new Error(`mix: section "${it.section}" is not listed`);
    queues.get(it.section).push(it);
  }
  const out = [];
  while (out.length < items.length) for (const q of queues.values()) if (q.length) out.push(q.shift());
  return out;
}

const badLevel = (l) => !(Number.isInteger(l) && l >= 1 && l <= 5);

export function validateListening(passages) {
  const ids = new Set();
  for (const p of passages) {
    if (!p.id || ids.has(p.id)) throw new Error(`listening: missing or duplicate id ${p.id}`);
    ids.add(p.id);
    if (!p.title || !p.lines?.length) throw new Error(`listening ${p.id}: needs a title and lines`);
    if (badLevel(p.level)) throw new Error(`listening ${p.id}: needs a level from 1 to 5`);
    for (const l of p.lines) if (!l.es || !l.en || !l.who) throw new Error(`listening ${p.id}: each line needs who, es and en`);
    for (const q of p.questions || []) {
      if (!q.q || !Array.isArray(q.options) || !(q.answer >= 0 && q.answer < q.options.length)) {
        throw new Error(`listening ${p.id}: bad question "${q.q}"`);
      }
    }
  }
}

export function validateScenarios(scenarios) {
  const ids = new Set();
  for (const s of scenarios) {
    if (!s.id || ids.has(s.id)) throw new Error(`scenarios: missing or duplicate id ${s.id}`);
    ids.add(s.id);
    for (const k of ["title", "scene", "partner", "goal"]) if (!s[k]) throw new Error(`scenario ${s.id}: needs ${k}`);
    if (!s.opener?.es || !s.opener?.en) throw new Error(`scenario ${s.id}: needs an opener with es and en`);
    if (badLevel(s.level)) throw new Error(`scenario ${s.id}: needs a level from 1 to 5`);
    // Starter scenes are played by choosing replies, so they need the script.
    if (s.level === 1 && !s.guided?.length) throw new Error(`scenario ${s.id}: a level 1 scene needs guided steps`);
    for (const g of s.guided || []) {
      const ok = g.options?.length >= 2 && g.options.every((o) => o.es && o.en) && g.answer >= 0 && g.answer < g.options.length && g.reply?.es && g.reply?.en;
      if (!ok) throw new Error(`scenario ${s.id}: bad guided step`);
    }
  }
}

// Each scene's `needs` ("pack" or "pack/Section") must point at real content.
export function validateNeeds(scenes, packItems, what) {
  for (const s of scenes) {
    const [pack, section] = String(s.needs || "").split("/");
    if (!packItems[pack]) throw new Error(`${what} ${s.id}: needs "${s.needs}" does not name a pack`);
    if (section && !packItems[pack].some((it) => it.section === section)) throw new Error(`${what} ${s.id}: no section "${section}" in ${pack}`);
  }
}

export function validateGrammar(lessons) {
  const ids = new Set();
  for (const l of lessons) {
    if (!l.id || ids.has(l.id)) throw new Error(`grammar: missing or duplicate id ${l.id}`);
    ids.add(l.id);
    if (!l.title || !l.intro || !l.points?.length) throw new Error(`grammar ${l.id}: needs title, intro and points`);
    if (badLevel(l.level)) throw new Error(`grammar ${l.id}: needs a level from 1 to 5`);
    for (const p of l.points) {
      if (!p.text && !p.examples && !p.table) throw new Error(`grammar ${l.id}: empty point`);
      if (p.table && p.table.rows.some((r) => r.length !== p.table.head.length)) throw new Error(`grammar ${l.id}: table row width`);
    }
    for (const q of l.quiz || []) {
      if (!q.q || !(q.answer >= 0 && q.answer < q.options.length)) throw new Error(`grammar ${l.id}: bad question "${q.q}"`);
    }
  }
}

async function main() {
  const languages = [];
  for (const dir of (await readdir(CONTENT, { withFileTypes: true })).filter((d) => d.isDirectory())) {
    const meta = JSON.parse(await readFile(join(CONTENT, dir.name, "language.json"), "utf8"));
    await mkdir(join(OUT, meta.code), { recursive: true });
    const packs = [];
    const packItems = {};
    for (const pack of meta.packs) {
      const parsed = parsePack(await readFile(join(CONTENT, dir.name, `${pack.id}.txt`), "utf8"), pack.id);
      const items = pack.mix ? mixSections(parsed, pack.mix) : parsed;
      const file = `${meta.code}/${pack.id}.json`;
      await writeFile(join(OUT, file), JSON.stringify({ id: pack.id, items }, null, 0) + "\n");
      packItems[pack.id] = items;
      packs.push({ ...pack, file, count: items.length });
      console.log(`${meta.code}/${pack.id}: ${items.length} items`);
    }
    if (meta.listening) {
      const { passages } = JSON.parse(await readFile(join(CONTENT, dir.name, meta.listening), "utf8"));
      validateListening(passages);
      validateNeeds(passages, packItems, "listening");
      await writeFile(join(OUT, meta.code, "listening.json"), JSON.stringify({ passages }) + "\n");
      meta.listening = `${meta.code}/listening.json`;
      console.log(`${meta.code}/listening: ${passages.length} passages`);
    }
    if (meta.scenarios) {
      const { scenarios } = JSON.parse(await readFile(join(CONTENT, dir.name, meta.scenarios), "utf8"));
      validateScenarios(scenarios);
      validateNeeds(scenarios, packItems, "scenario");
      await writeFile(join(OUT, meta.code, "scenarios.json"), JSON.stringify({ scenarios }) + "\n");
      meta.scenarios = `${meta.code}/scenarios.json`;
      console.log(`${meta.code}/scenarios: ${scenarios.length} scenarios`);
    }
    if (meta.grammar) {
      const { lessons } = JSON.parse(await readFile(join(CONTENT, dir.name, meta.grammar), "utf8"));
      validateGrammar(lessons);
      await writeFile(join(OUT, meta.code, "grammar.json"), JSON.stringify({ lessons }) + "\n");
      meta.grammar = `${meta.code}/grammar.json`;
      console.log(`${meta.code}/grammar: ${lessons.length} lessons`);
    }
    languages.push({ ...meta, packs });
  }
  await writeFile(join(OUT, "languages.json"), JSON.stringify({ languages }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
