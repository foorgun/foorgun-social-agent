// Spiegelt die Posts in einen Obsidian-Ordner:
//   Posts/<ID> – <Titel>.md      eine Notiz pro Post mit Datum, Status, Captions und Bildern
//   Medien/<ID>/…                Bilder und PDFs
//   Zeitplan.md                  Tabelle mit allen Terminen
//   Instagram-Plan.canvas        Kalender-Canvas nach Wochen
//   LinkedIn-Plan.canvas         Reihenfolge für LinkedIn
//
//   OBSIDIAN_DIR="/Pfad/zum/Vault/foorgun Social" npm run obsidian
//
// Was du in einer Post-Notiz unter „## Meine Notizen“ schreibst, bleibt beim nächsten Lauf erhalten.
// Andere Seiten im Ordner (z. B. Positionierung) werden nicht angefasst.
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, readdirSync, rmSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { simulate } from "../src/scheduler.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = process.env.OBSIDIAN_DIR;
if (!out) {
  console.error('OBSIDIAN_DIR fehlt, z. B. OBSIDIAN_DIR="$HOME/Documents/Obsidian Vault/foorgun Social" npm run obsidian');
  process.exit(1);
}

// Pfade im Canvas müssen ab dem Vault gelten. Vault ist der nächste Ordner mit .obsidian/:
// der Zielordner selbst, wenn er als eigener Vault geöffnet ist, sonst ein übergeordneter.
// Links in Notizen kommen ohne Vault-Pfad aus und funktionieren in beiden Fällen.
let vault = out;
while (!existsSync(join(vault, ".obsidian")) && dirname(vault) !== vault) vault = dirname(vault);
if (!existsSync(join(vault, ".obsidian"))) vault = out;
const inVault = (p) => relative(vault, join(out, p)).split("\\").join("/");

const { posts, topics } = JSON.parse(readFileSync(join(root, "content/posts.json"), "utf8"));
const history = JSON.parse(readFileSync(join(root, "state/history.json"), "utf8"));
const overrides = JSON.parse(readFileSync(join(root, "content/overrides/overrides.json"), "utf8"));
const linkedinPaused = process.env.LINKEDIN_ENABLED !== "true";

// ---------- Termine ----------
const RUN_DAYS = [1, 3, 5]; // Mo, Mi, Fr (wie die cron-Zeile im Workflow)
const day = (d) => d.toISOString().slice(0, 10);
function nextRunDates(count, platformHistory) {
  const dates = [];
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  const postedToday = platformHistory.some((h) => h.at.slice(0, 10) === day(d));
  if (!RUN_DAYS.includes(d.getUTCDay()) || postedToday) d.setUTCDate(d.getUTCDate() + 1);
  while (dates.length < count) {
    if (RUN_DAYS.includes(d.getUTCDay())) dates.push(day(d));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
}

const schedule = {}; // schedule[platform][id] = { date, status, url }
for (const p of ["instagram", "linkedin"]) {
  schedule[p] = {};
  for (const h of history[p]) schedule[p][h.id] = { date: h.at.slice(0, 10), status: "veröffentlicht", url: h.url || "", manual: Boolean(h.manual) };
  const order = simulate(posts, p, history[p]);
  const paused = p === "linkedin" && linkedinPaused;
  const dates = paused ? [] : nextRunDates(order.length, history[p]);
  order.forEach((post, i) => {
    schedule[p][post.id] = { date: dates[i] || "", status: paused ? "wartet auf API" : "geplant", url: "", pos: history[p].length + i + 1 };
  });
}

const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const fmt = (iso) => {
  if (!iso) return "–";
  const d = new Date(iso + "T12:00:00Z");
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`;
};

// ---------- Dateien ----------
const clean = (t) => t.replace(/[“”"?:*\\/<>|#^[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 70).replace(/[.\s]+$/, "");
const noteName = (post) => `${post.id} – ${clean(post.title)}`;
const link = (post, label = post.id) => `[[${noteName(post)}|${label}]]`;

mkdirSync(join(out, "Posts"), { recursive: true });
rmSync(join(out, "Medien"), { recursive: true, force: true });
cpSync(join(root, "media"), join(out, "Medien"), { recursive: true });

const images = (post, p) => {
  const dir = join(root, "media", post.id);
  return readdirSync(dir).filter((f) => f.startsWith(p) && f.endsWith(".jpg")).sort().map((f) => `Medien/${post.id}/${f}`);
};
// Vorschau im Canvas: erstes Bild, sonst das PDF (reine LinkedIn-Carousels haben keine Einzelbilder)
const cover = (post) =>
  images(post, "instagram")[0] || images(post, "linkedin")[0] ||
  (existsSync(join(root, "media", post.id, "linkedin.pdf")) ? `Medien/${post.id}/linkedin.pdf` : null);

const KEEP = "## Meine Notizen";
for (const post of posts) {
  const file = join(out, "Posts", `${noteName(post)}.md`);
  const old = existsSync(file) ? readFileSync(file, "utf8") : "";
  const mine = old.includes(KEEP) ? old.slice(old.indexOf(KEEP) + KEEP.length).replace(/^\n+/, "") : "\n";
  const ig = schedule.instagram[post.id], li = schedule.linkedin[post.id];
  const personal = Object.keys(overrides[post.id] || {});
  const yaml = (v) => JSON.stringify(v ?? "");
  const fm = [
    "---",
    `id: ${post.id}`,
    `thema: ${yaml(`${post.topic} · ${topics[post.topic]}`)}`,
    `format: ${post.format === "carousel" ? "Carousel" : "Einzelbild"}`,
    `zielgruppe: ${yaml(post.audience)}`,
    ...(ig ? [`instagram_datum: ${ig.date || '""'}`, `instagram_status: ${ig.status}`, `instagram_link: ${yaml(ig.url)}`] : []),
    ...(li ? [`linkedin_datum: ${li.date || '""'}`, `linkedin_status: ${li.status}`, `linkedin_link: ${yaml(li.url)}`] : []),
    `persoenlich: ${personal.length ? "true" : "false"}`,
    "tags:",
    "  - foorgun-post",
    `  - thema/${post.topic}`,
    "---",
  ].join("\n");

  const parts = [fm, "", `# ${post.id} · ${post.title}`, ""];
  const when = [];
  if (ig) when.push(`**Instagram:** ${fmt(ig.date)} · ${ig.status}${ig.url ? ` · [ansehen](${ig.url})` : ""}`);
  if (li) when.push(`**LinkedIn:** ${li.date ? fmt(li.date) : li.manual ? "manuell gepostet" : `Platz ${li.pos} in der Reihenfolge`} · ${li.status}${li.url ? ` · [ansehen](${li.url})` : ""}`);
  parts.push(when.join("  \n"), "");
  if (personal.length) parts.push(`> [!note] Persönliche Fassung mit Foto auf ${personal.map((x) => x[0].toUpperCase() + x.slice(1)).join(" und ")}`, "");
  const igImgs = post.instagram ? images(post, "instagram") : [];
  const liImgs = post.linkedin ? images(post, "linkedin") : [];
  if (igImgs.length) parts.push("## Bilder", "", ...igImgs.map((f) => `![[${f}|300]]`), "");
  if (post.instagram) parts.push("## Instagram-Caption", "", "```text", [post.instagram.caption, post.hashtags.join(" ")].join("\n\n"), "```", "");
  if (post.linkedin) {
    parts.push("## LinkedIn-Caption", "");
    if (post.format === "carousel") parts.push(`Dokument: [[Medien/${post.id}/linkedin.pdf|linkedin.pdf]]`, "");
    else if (liImgs.length) parts.push(`![[${liImgs[0]}|300]]`, "");
    parts.push("```text", [post.linkedin.caption, post.hashtags.join(" ")].join("\n\n"), "```", "");
  }
  parts.push(KEEP, "", mine.trimEnd(), "");
  writeFileSync(file, parts.join("\n"));
}

// alte Post-Notizen mit geändertem Titel entfernen (nur wenn keine eigenen Notizen drin)
const names = new Set(posts.map((p) => `${noteName(p)}.md`));
for (const f of readdirSync(join(out, "Posts"))) {
  if (names.has(f) || !f.endsWith(".md")) continue;
  const t = readFileSync(join(out, "Posts", f), "utf8");
  if (!t.includes(KEEP) || !t.slice(t.indexOf(KEEP) + KEEP.length).trim()) rmSync(join(out, "Posts", f));
}

// ---------- Zeitplan.md ----------
const byId = Object.fromEntries(posts.map((p) => [p.id, p]));
const rows = (p) =>
  Object.entries(schedule[p])
    .sort(([, a], [, b]) => (a.date || "9999").localeCompare(b.date || "9999") || (b.manual ? 1 : 0) - (a.manual ? 1 : 0) || (a.pos || 0) - (b.pos || 0))
    .map(([id, s]) => `| ${s.date ? fmt(s.date) : s.manual ? "manuell" : s.pos} | ${link(byId[id]).replace("|", "\\|")} | ${byId[id].title.replace(/\|/g, "/")} | ${topics[byId[id].topic]} | ${s.status}${overrides[id]?.[p] ? " · 📷" : ""} |`);
writeFileSync(
  join(out, "Zeitplan.md"),
  [
    "---",
    "tags:",
    "  - foorgun-social",
    "---",
    "# Zeitplan",
    "",
    `Automatisch erzeugt am ${fmt(day(new Date()))}. Nicht von Hand ändern, sondern im Chat sagen, was sich ändern soll.`,
    "Geplante Termine sind die Lauftage Mo/Mi/Fr. GitHub startet die Läufe oft viele Stunden später. 📷 = persönliche Fassung mit Foto.",
    "",
    "## Instagram",
    "",
    "| Datum | Post | Titel | Thema | Status |",
    "|---|---|---|---|---|",
    ...rows("instagram"),
    "",
    "## LinkedIn",
    "",
    linkedinPaused ? "Pausiert, bis LinkedIn die Community Management API freigibt. Bis dahin manuell posten; die Spalte zeigt die Reihenfolge." : "",
    "",
    `| ${linkedinPaused ? "Nr." : "Datum"} | Post | Titel | Thema | Status |`,
    "|---|---|---|---|---|",
    ...rows("linkedin"),
    "",
  ].join("\n"),
);

// ---------- Canvas ----------
let n = 0;
const id = () => `n${(++n).toString(36).padStart(4, "0")}`;
const COLOR = { "veröffentlicht": "4", geplant: undefined, "wartet auf API": undefined };
const CARD_W = 300, IMG_H = 375, LABEL_H = 110, GAP = 30;

function card(nodes, post, platform, x, y) {
  const s = schedule[platform][post.id];
  const img = platform === "instagram" ? images(post, "instagram")[0] : cover(post);
  const color = overrides[post.id]?.[platform] ? "6" : COLOR[s.status];
  if (img) nodes.push({ id: id(), type: "file", file: inVault(img), x, y, width: CARD_W, height: IMG_H, ...(color && { color }) });
  const when = s.date ? `**${fmt(s.date)}**` : s.manual ? "**Manuell**" : `**Nr. ${s.pos}**`;
  nodes.push({
    id: id(), type: "text", x, y: y + IMG_H + 6, width: CARD_W, height: LABEL_H, ...(color && { color }),
    text: `${when} · ${s.status}${overrides[post.id]?.[platform] ? " · 📷" : ""}\n${link(post)} ${post.title}`,
  });
}

// Instagram: eine Zeile pro Woche, Spalten Mo–So
{
  const nodes = [];
  const monday = (iso) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return day(d); };
  const entries = Object.entries(schedule.instagram).filter(([, s]) => s.date);
  const weeks = [...new Set(entries.map(([, s]) => monday(s.date)))].sort();
  const LEFT = 260, COL = CARD_W + GAP, ROW = IMG_H + LABEL_H + 120;
  nodes.push({ id: id(), type: "text", x: 0, y: -260, width: LEFT + 7 * COL, height: 140,
    text: `# Instagram-Plan\nGrün = veröffentlicht · Lila = persönliche Fassung mit Foto · Stand ${fmt(day(new Date()))}. Details in [[Zeitplan]].` });
  ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].forEach((d, i) =>
    nodes.push({ id: id(), type: "text", x: LEFT + i * COL, y: -90, width: CARD_W, height: 60, text: `### ${d}` }));
  weeks.forEach((w, r) => {
    const y = r * ROW;
    const end = new Date(w + "T12:00:00Z"); end.setUTCDate(end.getUTCDate() + 6);
    nodes.push({ id: id(), type: "group", x: -20, y: y - 20, width: LEFT + 7 * COL, height: IMG_H + LABEL_H + 46, label: `Woche ab ${fmt(w)}` });
    nodes.push({ id: id(), type: "text", x: 0, y, width: LEFT - 40, height: 120, text: `### ${fmt(w).slice(3)}\nbis ${fmt(day(end)).slice(3)}` });
    const sameDay = {};
    for (const [pid, s] of entries.filter(([, s]) => monday(s.date) === w)) {
      const col = (new Date(s.date + "T12:00:00Z").getUTCDay() + 6) % 7;
      const k = sameDay[col] = (sameDay[col] ?? -1) + 1; // zwei Posts am selben Tag: leicht versetzt
      card(nodes, byId[pid], "instagram", LEFT + col * COL + k * 40, y + k * 40);
    }
  });
  writeFileSync(join(out, "Instagram-Plan.canvas"), JSON.stringify({ nodes, edges: [] }, null, "\t"));
}

// LinkedIn: Reihenfolge, 5 pro Zeile
{
  const nodes = [];
  const list = Object.entries(schedule.linkedin).sort(([, a], [, b]) => (a.pos || 0) - (b.pos || 0));
  nodes.push({ id: id(), type: "text", x: 0, y: -200, width: 5 * (CARD_W + GAP), height: 140,
    text: `# LinkedIn-Plan\n${linkedinPaused ? "Pausiert bis zur API-Freigabe. Bis dahin manuell posten, Reihenfolge von links oben nach rechts unten." : "Grün = veröffentlicht."}` });
  list.forEach(([pid], i) => card(nodes, byId[pid], "linkedin", (i % 5) * (CARD_W + GAP), Math.floor(i / 5) * (IMG_H + LABEL_H + 60)));
  writeFileSync(join(out, "LinkedIn-Plan.canvas"), JSON.stringify({ nodes, edges: [] }, null, "\t"));
}

console.log(`Obsidian aktualisiert: ${posts.length} Post-Notizen, Zeitplan, 2 Canvas → ${out}`);
