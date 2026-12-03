/* Prinzipal-Konnektor: MCP-Schnittstelle, über die Sebastians Claude seine Prinzipal-Daten lesen und ergänzen kann.
   Zugang über eine geheime Adresse: …/prinzipalMcp/<Schlüssel>. Der Schlüssel liegt nur als Prüfsumme in pz_mcp/<sha256>. */
const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const crypto = require("crypto");
admin.initializeApp();
const db = admin.firestore();

const GESPERRT = new Set(["settings", "sys", "handschrift", "a"]);          // Einstellungen mit Schlüsseln, Technik
const NUR_LESEN = new Set(["fahrten", "zeiten", "auslagen", "wuensche", "listen"]); // Nachweise und Kinderlisten: nicht über den Konnektor ändern
const BEREICHE = { ensembles: "Ensembles mit Mitgliedern, Probenplan, Probennotizen", gremien: "Gremien und Sitzungsnotizen", veranstaltungen: "Konzerte und Veranstaltungen mit Planung",
  anhang: "Ablage: Notizen, Links, Scans", kollegen: "Kreiskantorat: Kolleginnen und Kollegen, Gespräche", kuenstler: "Künstler und Gäste", noten: "Noten und Leihgaben",
  lieder: "Lieder", reisen: "Reisen und Freizeiten", presse: "Pressearbeit", plakate: "Plakate", umfragen: "Umfragen und Formulare",
  fahrten: "Fahrtenbuch (nur lesen)", zeiten: "Arbeitszeit (nur lesen)", auslagen: "Auslagen (nur lesen)", wuensche: "Wunschbox (lesen, neue Wünsche über wunsch_einwerfen)", listen: "Abhaklisten für Projekte mit Anwesenheit je Tag (nur lesen; Auswertung über abhakliste_lesen)" };

const keyCache = new Map();
async function uidFor(token) {
  if (!/^[A-Za-z0-9_-]{24,}$/.test(token || "")) return null;
  const h = crypto.createHash("sha256").update(token).digest("hex");
  const c = keyCache.get(h); if (c && Date.now() - c.t < 3e5) return c.uid;
  const s = await db.doc("pz_mcp/" + h).get(); const uid = s.exists && !s.data().gesperrt ? s.data().uid : null;
  keyCache.set(h, { uid, t: Date.now() }); return uid;
}
const col = (uid, b) => db.collection(`users/${uid}/pz_${b}`);
const parse = d => { try { return { id: d.id, ...JSON.parse(d.data().j || "{}") }; } catch (e) { return { id: d.id }; } };
async function alle(uid, b) { return (await col(uid, b).get()).docs.map(parse); }
async function eins(uid, b, id) { const s = await col(uid, b).doc(id).get(); return s.exists ? parse(s) : null; }
async function schreiben(uid, b, id, data) { const d = { ...data }; delete d.id; await col(uid, b).doc(id).set({ j: JSON.stringify(d), t: admin.firestore.FieldValue.serverTimestamp() }); }
const neuId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fehler = m => { const e = new Error(m); e.nutzer = true; return e; };
function bereich(b, schreibend) {
  b = String(b || "").toLowerCase().replace(/^pz_/, "");
  if (!BEREICHE[b] || GESPERRT.has(b)) throw fehler(`Den Bereich „${b}“ gibt es über den Konnektor nicht. Möglich: ${Object.keys(BEREICHE).join(", ")}.`);
  if (schreibend && NUR_LESEN.has(b)) throw fehler(`Der Bereich „${b}“ lässt sich über den Konnektor nur lesen.`);
  return b;
}
const titel = o => o.name || o.titel || o.title || (o.text ? String(o.text).slice(0, 80) : "") || o.datum || o.id;
const kurz = (o, n = 500) => { const s = JSON.stringify(o); return s.length > n ? s.slice(0, n) + " …" : s; };

/* Datum in Europe/Berlin */
function heute() { const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); const [y, m, d] = p.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
const iso = d => d.toISOString().slice(0, 10);
const plus = (d, n) => new Date(d.getTime() + n * 864e5);
const deDatum = d => `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function probe(en) { const m = /^\s*(Mo|Di|Mi|Do|Fr|Sa|So)/i.exec(en.probe || ""); if (!m) return null; const wd = WT.findIndex(x => x.toLowerCase() === m[1].toLowerCase()); const h = heute(); const next = plus(h, (wd - h.getUTCDay() + 7) % 7); return { next, danach: plus(next, 7) }; }
function geb(s) { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?/.exec(String(s || "").trim()); return m ? { t: +m[1], m: +m[2], j: m[3] ? +m[3] : null } : null; }
async function ensemble(uid, name) {
  const L = await alle(uid, "ensembles"), q = String(name || "").toLowerCase().trim();
  const hit = L.filter(e => e.id === q || (e.name || "").toLowerCase() === q); const teil = hit.length ? hit : L.filter(e => (e.name || "").toLowerCase().includes(q));
  if (teil.length !== 1) throw fehler(teil.length ? `„${name}“ passt auf mehrere Ensembles: ${teil.map(e => e.name).join(", ")}.` : `Kein Ensemble „${name}“. Vorhanden: ${L.map(e => e.name).join(", ")}.`);
  return teil[0];
}

const TOOLS = [
  { name: "ueberblick", ro: true, description: "Überblick über Sebastians Prinzipal-App: welche Bereiche es gibt, wie viele Einträge darin liegen, und die Ensembles mit Probenzeit. Zuerst aufrufen, wenn unklar ist, wo etwas steht.", inputSchema: { type: "object", properties: {} },
    run: async uid => { const out = []; for (const b of Object.keys(BEREICHE)) { const n = (await col(uid, b).count().get()).data().count; out.push(`${b} (${n}): ${BEREICHE[b]}`); }
      const E = (await alle(uid, "ensembles")).sort((a, b) => (a.ord || 99) - (b.ord || 99)); return "Bereiche:\n" + out.join("\n") + "\n\nEnsembles:\n" + E.map(e => `- ${e.name}${e.probe ? " · Probe " + e.probe : ""} · ${(e.members || []).length} Mitglieder`).join("\n") + "\n\nKalender und Todoist-Aufgaben liegen nicht hier, sondern in Sebastians Google Kalender und Todoist."; } },
  { name: "bereich_lesen", ro: true, description: "Listet die Einträge eines Bereichs mit Kennung und Kurzfassung. Bereiche: " + Object.keys(BEREICHE).join(", ") + ".", inputSchema: { type: "object", properties: { bereich: { type: "string" }, suche: { type: "string", description: "Optional: nur Einträge, die diesen Text enthalten" } }, required: ["bereich"] },
    run: async (uid, a) => { const b = bereich(a.bereich); let L = await alle(uid, b); const q = (a.suche || "").toLowerCase(); if (q) L = L.filter(o => JSON.stringify(o).toLowerCase().includes(q));
      if (!L.length) return "Keine Einträge."; return L.slice(0, 150).map(o => { const c = { ...o }; if (b === "ensembles") { c.members = (o.members || []).length + " Mitglieder"; c.log = (o.log || []).length + " Notizen"; delete c.grat; } return `[${o.id}] ${titel(o)}\n${kurz(c)}`; }).join("\n\n") + (L.length > 150 ? `\n\n… und ${L.length - 150} weitere; mit „suche“ eingrenzen.` : ""); } },
  { name: "eintrag_lesen", ro: true, description: "Liest einen einzelnen Eintrag vollständig. Die Kennung kommt aus bereich_lesen oder suchen.", inputSchema: { type: "object", properties: { bereich: { type: "string" }, id: { type: "string" } }, required: ["bereich", "id"] },
    run: async (uid, a) => { const o = await eins(uid, bereich(a.bereich), String(a.id)); if (!o) throw fehler("Diesen Eintrag gibt es nicht."); return JSON.stringify(o, null, 1); } },
  { name: "suchen", ro: true, description: "Sucht einen Text in allen Bereichen von Prinzipal (Namen, Notizen, Titel).", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    run: async (uid, a) => { const q = String(a.text || "").toLowerCase().trim(); if (q.length < 2) throw fehler("Bitte mindestens zwei Zeichen."); const out = [];
      for (const b of Object.keys(BEREICHE)) for (const o of await alle(uid, b)) { const s = JSON.stringify(o), i = s.toLowerCase().indexOf(q); if (i >= 0) out.push(`[${b}/${o.id}] ${titel(o)}: …${s.slice(Math.max(0, i - 80), i + 160)}…`); }
      return out.length ? out.slice(0, 40).join("\n\n") : "Nichts gefunden."; } },
  { name: "ensemble_lesen", ro: true, description: "Ein Ensemble mit Mitgliederliste (Name, Stimme, Kontakt, Geburtstag), Probenplan, vorgemerkten Gratulationen und den letzten Probennotizen.", inputSchema: { type: "object", properties: { ensemble: { type: "string", description: "Name oder Teil des Namens, z. B. Kantorei" } }, required: ["ensemble"] },
    run: async (uid, a) => { const e = await ensemble(uid, a.ensemble), P = probe(e), pl = e.plan || {};
      return [`${e.name}${e.probe ? " · Probe " + e.probe : ""}`, e.notiz ? "Notiz: " + e.notiz : "", P ? `Nächste Probe ${deDatum(P.next)}: ${pl[iso(P.next)] || "nichts eingetragen"}\nAnsage für ${deDatum(P.danach)}: ${pl[iso(P.danach)] || "nichts eingetragen"}` : "",
        `Mitglieder (${(e.members || []).length}):\n` + (e.members || []).map(m => `- ${m.name}${m.stimme ? " · " + m.stimme : ""}${m.geb ? " · geb. " + m.geb : ""}${m.tel ? " · " + m.tel : ""}${m.mail ? " · " + m.mail : ""}${m.notiz ? " · " + m.notiz : ""}`).join("\n"),
        "Letzte Probennotizen:\n" + ((e.log || []).slice(-8).reverse().map(l => `- ${l.datum}: ${l.text}`).join("\n") || "keine")].filter(Boolean).join("\n\n"); } },
  { name: "abhakliste_lesen", ro: true, description: "Abhaklisten für Projekte (z. B. „Klänge im Advent“) mit Auswertung: Teilnehmende, Zu- und Absagen, Bild/Ton-Erlaubnis je Kind, Anwesenheit je Tag und je Person. Ohne Angabe einer Liste kommt eine Übersicht aller Listen.", inputSchema: { type: "object", properties: { liste: { type: "string", description: "Titel oder Teil des Titels; leer = alle Listen im Überblick" }, kontakte: { type: "boolean", description: "Elternkontakte mit ausgeben (Standard: nein)" } } },
    run: async (uid, a) => { const L = (await alle(uid, "listen")).sort((x, y) => (y.ts || 0) - (x.ts || 0)); if (!L.length) return "Es gibt keine Abhaklisten.";
      const tagD = t => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(t.d || "") || /^(\d{4})-(\d{2})-(\d{2})/.exec(t.d || ""); if (!m) return null; return m[1].length === 4 ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])); };
      const tagTxt = t => { const d = tagD(t); return d ? `${WT[d.getUTCDay()]} ${deDatum(d)}` : String(t.d || ""); };
      const da = (l, tid) => new Set((l.da || {})[tid] || []);
      const kopf = l => { const T = l.teiln || [], ok = T.filter(x => x.teil !== "abgesagt"); return `${l.titel || "Abhakliste"}${l.ens ? " · " + l.ens : ""}${l.von ? " · " + l.von + (l.bis ? "–" + l.bis : "") : ""} · ${ok.length} angemeldet${T.length > ok.length ? `, ${T.length - ok.length} abgesagt` : ""} · ${(l.tage || []).length} Tage${l.loeschen ? " · wird gelöscht am " + l.loeschen : ""}`; };
      const q = String(a.liste || "").toLowerCase().trim();
      if (!q) return L.map(l => `[${l.id}] ${kopf(l)}`).join("\n") + "\n\nFür die Auswertung einer Liste: abhakliste_lesen mit ihrem Titel.";
      const hit = L.filter(l => l.id === q || (l.titel || "").toLowerCase().includes(q)); if (hit.length !== 1) throw fehler(hit.length ? `Mehrere Listen passen: ${hit.map(l => l.titel).join(", ")}.` : `Keine Liste „${a.liste}“. Vorhanden: ${L.map(l => l.titel).join(", ")}.`);
      const l = hit[0], T = (l.teiln || []).slice().sort((x, y) => { const n = s => { const w = String(s || "").trim(); return w.includes(",") ? w : w.split(/\s+/).slice(-1)[0] + " " + w; }; return n(x.name).localeCompare(n(y.name), "de"); });
      const ok = T.filter(x => x.teil !== "abgesagt"), tage = (l.tage || []).slice().sort((x, y) => (tagD(x) || 0) - (tagD(y) || 0)), h = heute();
      const proTag = tage.map(t => { const s = da(l, t.id), anw = ok.filter(x => s.has(x.id)), fehlt = ok.filter(x => !s.has(x.id)), vorbei = tagD(t) && tagD(t) <= h;
        return `- ${tagTxt(t)}: ${anw.length} von ${ok.length} da${vorbei || anw.length ? (fehlt.length && fehlt.length <= 15 ? " · fehlten: " + fehlt.map(x => x.name).join("; ") : fehlt.length ? ` · ${fehlt.length} fehlten` : " · alle da") : " · noch nicht abgehakt"}`; });
      const proKind = T.map(x => { const n = tage.filter(t => da(l, t.id).has(x.id)).length; return `- ${x.name}: ${x.teil === "abgesagt" ? "abgesagt" : `${n} von ${tage.length} Tagen`} · Bild/Ton: ${x.bt === "ja" ? "ja" : x.bt === "nein" ? "NEIN" : "nicht geklärt"}${a.kontakte && x.kontakt ? " · Kontakt: " + x.kontakt : ""}${x.notiz ? " · " + x.notiz : ""}`; });
      const btNein = ok.filter(x => x.bt === "nein").map(x => x.name), btOffen = ok.filter(x => x.bt !== "ja" && x.bt !== "nein").map(x => x.name);
      return [kopf(l), "Anwesenheit je Tag:\n" + (proTag.join("\n") || "keine Tage angelegt"), `Bild/Ton: ${ok.length - btNein.length - btOffen.length} ja${btNein.length ? " · NEIN: " + btNein.join("; ") : ""}${btOffen.length ? " · nicht geklärt: " + btOffen.join("; ") : ""}`, `Je Kind (${T.length}):\n` + proKind.join("\n")].join("\n\n"); } },
  { name: "geburtstage", ro: true, description: "Geburtstage der Ensemblemitglieder in den nächsten Tagen, mit Alter und Hinweis auf runde Geburtstage.", inputSchema: { type: "object", properties: { tage: { type: "integer", description: "Zeitraum ab heute, Standard 14" }, ensemble: { type: "string" } } },
    run: async (uid, a) => { const n = Math.min(Math.max(+a.tage || 14, 1), 366), h = heute(); let E = await alle(uid, "ensembles"); if (a.ensemble) E = [await ensemble(uid, a.ensemble)]; const out = [];
      for (const e of E) for (const m of e.members || []) { const g = geb(m.geb); if (!g) continue; let d = new Date(Date.UTC(h.getUTCFullYear(), g.m - 1, g.t)); if (d < h) d = new Date(Date.UTC(h.getUTCFullYear() + 1, g.m - 1, g.t)); const diff = Math.round((d - h) / 864e5); if (diff > n) continue; const alt = g.j ? d.getUTCFullYear() - g.j : null; out.push({ diff, z: `${WT[d.getUTCDay()]} ${deDatum(d)} · ${m.name}${alt ? " wird " + alt : ""}${alt && alt >= 50 && (alt % 10 === 0 || (alt >= 65 && alt % 5 === 0)) ? " (Jubelgeburtstag)" : ""} · ${e.name}` }); }
      return out.length ? out.sort((x, y) => x.diff - y.diff).map(x => x.z).join("\n") : `In den nächsten ${n} Tagen hat niemand Geburtstag.`; } },
  { name: "probenplan_setzen", description: "Trägt ein, was ein Ensemble probt: für die kommende Probe oder als Ansage für die Probe danach. Ersetzt den bisherigen Text dieser Probe. Eine Zeile pro Stück.", inputSchema: { type: "object", properties: { ensemble: { type: "string" }, probe: { type: "string", enum: ["diese", "naechste"], description: "diese = kommende Probe, naechste = die Probe danach (Ansage am Ende der Probe)" }, text: { type: "string" } }, required: ["ensemble", "probe", "text"] },
    run: async (uid, a) => { const e = await ensemble(uid, a.ensemble), P = probe(e); if (!P) throw fehler(`Bei „${e.name}“ ist kein fester Probentag eingetragen.`); const d = a.probe === "naechste" ? P.danach : P.next; const plan = { ...(e.plan || {}) }; if (String(a.text || "").trim()) plan[iso(d)] = String(a.text).trim(); else delete plan[iso(d)];
      await schreiben(uid, "ensembles", e.id, { ...e, plan }); return `Probenplan für ${e.name} am ${deDatum(d)} gespeichert.`; } },
  { name: "probennotiz", description: "Hängt eine Probennotiz an ein Ensemble an (was geprobt wurde, was auffiel).", inputSchema: { type: "object", properties: { ensemble: { type: "string" }, text: { type: "string" }, datum: { type: "string", description: "TT.MM.JJJJ, Standard heute" } }, required: ["ensemble", "text"] },
    run: async (uid, a) => { const e = await ensemble(uid, a.ensemble); if (!String(a.text || "").trim()) throw fehler("Die Notiz ist leer."); const log = (e.log || []).concat({ id: neuId(), datum: a.datum || deDatum(heute()), text: String(a.text).trim() }); await schreiben(uid, "ensembles", e.id, { ...e, log }); return `Probennotiz bei ${e.name} gespeichert.`; } },
  { name: "ablage_notiz", description: "Legt eine Notiz oder einen Link in Sebastians Ablage, wo er sie später einsortiert.", inputSchema: { type: "object", properties: { text: { type: "string" }, link: { type: "string" } }, required: ["text"] },
    run: async (uid, a) => { if (!String(a.text || "").trim()) throw fehler("Die Notiz ist leer."); const d = { ts: Date.now(), datum: deDatum(heute()), text: String(a.text).trim(), ziel: { k: "ablage" }, status: "neu" }; if (a.link) d.link = String(a.link); await schreiben(uid, "anhang", neuId(), d); return "In der Ablage gespeichert."; } },
  { name: "wunsch_einwerfen", description: "Wirft einen Wunsch zur App selbst in die Wunschbox (Ideen, Fehler, Änderungen an Prinzipal). Melanie setzt ihn um.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    run: async (uid, a) => { if (!String(a.text || "").trim()) throw fehler("Der Wunsch ist leer."); await schreiben(uid, "wuensche", neuId(), { text: String(a.text).trim(), ts: Date.now(), status: "offen", wo: "claude" }); return "Wunsch eingeworfen."; } },
  { name: "eintrag_aendern", description: "Ändert einzelne Felder eines vorhandenen Eintrags oder legt mit id „neu“ einen an. Vorher mit eintrag_lesen den Aufbau ansehen und nur die Felder schicken, die sich ändern. Nicht für Fahrtenbuch, Arbeitszeit und Auslagen.", inputSchema: { type: "object", properties: { bereich: { type: "string" }, id: { type: "string", description: "Kennung des Eintrags oder „neu“" }, felder: { type: "object", description: "Felder mit neuen Werten; null entfernt ein Feld" } }, required: ["bereich", "id", "felder"] },
    run: async (uid, a) => { const b = bereich(a.bereich, true); if (!a.felder || typeof a.felder !== "object" || Array.isArray(a.felder)) throw fehler("„felder“ muss ein Objekt sein."); let id = String(a.id), alt = {};
      if (id === "neu") id = neuId(); else { alt = await eins(uid, b, id); if (!alt) throw fehler("Diesen Eintrag gibt es nicht. Zum Anlegen id „neu“ verwenden."); }
      const neu = { ...alt }; for (const [k, v] of Object.entries(a.felder)) { if (k === "id") continue; if (v === null) delete neu[k]; else neu[k] = v; } if (JSON.stringify(neu).length > 600000) throw fehler("Der Eintrag wird zu groß.");
      await schreiben(uid, b, id, neu); return `Gespeichert: ${b}/${id} (${titel(neu)}).`; } }
];

const HINWEIS = "Prinzipal ist Sebastians Assistenz-App für die Kirchenmusik in Meiningen (Ensembles, Probenpläne, Gremien, Veranstaltungen, Ablage). Mit diesen Werkzeugen liest und ergänzt du seine Einträge. Bei unklarer Fundstelle zuerst ueberblick oder suchen. Vor eintrag_aendern den Eintrag lesen. Kalendertermine und Todoist-Aufgaben liegen nicht hier. Wünsche zur App selbst gehören in wunsch_einwerfen. Abhaklisten mit Kinderdaten nur lesen, nie ändern; Elternkontakte und Namen von Kindern nur so weit wiedergeben, wie Sebastian es verlangt, und nicht an Dritte weitergeben.";

async function rpc(uid, m) {
  const { method, params = {}, id } = m;
  if (method === "initialize") return { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Prinzipal", version: "1.0.0" }, instructions: HINWEIS };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !!t.ro, destructiveHint: false, openWorldHint: false, title: t.name } })) };
  if (method === "tools/call") { const t = TOOLS.find(x => x.name === params.name); if (!t) return { content: [{ type: "text", text: "Dieses Werkzeug gibt es nicht." }], isError: true };
    try { let text = await t.run(uid, params.arguments || {}); if (text.length > 90000) text = text.slice(0, 90000) + "\n… (gekürzt)"; return { content: [{ type: "text", text }] }; }
    catch (e) { if (!e.nutzer) console.error(t.name, e); return { content: [{ type: "text", text: e.nutzer ? e.message : "Das hat gerade nicht geklappt. Bitte später noch einmal versuchen." }], isError: true }; } }
  if (method === "resources/list") return { resources: [] };
  if (method === "prompts/list") return { prompts: [] };
  const err = new Error("Method not found"); err.code = -32601; throw err;
}

exports.prinzipalMcp = onRequest({ region: "europe-west1", memory: "256MiB", maxInstances: 4, timeoutSeconds: 60, invoker: "public" }, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const token = (req.path || "").split("/").filter(Boolean)[0];
  let uid = null; try { uid = await uidFor(token); } catch (e) { console.error(e); res.status(503).json({ error: "unavailable" }); return; }
  if (!uid) { res.status(404).json({ error: "not_found" }); return; }
  if (req.method === "DELETE") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.set("Allow", "POST").status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }); return; }
  const body = req.body; const eins_ = async m => { if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return { jsonrpc: "2.0", error: { code: -32600, message: "Invalid Request" }, id: m && m.id !== undefined ? m.id : null };
    if (m.id === undefined) { return null; } try { return { jsonrpc: "2.0", id: m.id, result: await rpc(uid, m) }; } catch (e) { return { jsonrpc: "2.0", id: m.id, error: { code: e.code || -32603, message: e.code ? e.message : "Internal error" } }; } };
  if (Array.isArray(body)) { const out = (await Promise.all(body.map(eins_))).filter(Boolean); if (!out.length) { res.status(202).end(); return; } res.status(200).json(out); return; }
  const out = await eins_(body); if (!out) { res.status(202).end(); return; } res.status(200).json(out);
});
