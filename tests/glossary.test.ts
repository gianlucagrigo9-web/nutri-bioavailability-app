// tests/glossary.test.ts
//
// Criteri di accettazione (Regola 5) per lib/glossary.ts, scritti PRIMA del
// codice di produzione (2026-12-05).
//
// Perche' esiste: ogni numero dell'app ha un pulsante "i" con una spiegazione
// breve per chi non e' del mestiere (cos'e' il ferro, cosa sono i fitati...).
// I testi vivono in UN file, in due lingue, cosi' quando si attivera' il
// cambio lingua non va riscritto nulla. Regole che questi test fanno
// rispettare: nessuna voce vuota o con testo uguale tra le lingue per errore,
// nessun testo troppo lungo (e' un promemoria, non un articolo), nessuna
// promessa medica ("cura", "previene"), e ogni voce e' leggibile in entrambe
// le lingue.

import { GLOSSARY, GLOSSARY_KEYS, getGlossaryEntry } from "../lib/glossary";

type Result = { name: string; status: "PASS" | "FAIL"; detail?: string };
const results: Result[] = [];
let currentSuite = "";

function describe(name: string, fn: () => void) {
  currentSuite = name;
  fn();
}

function it(name: string, fn: () => void) {
  try {
    fn();
    results.push({ name: `${currentSuite} > ${name}`, status: "PASS" });
  } catch (e) {
    results.push({ name: `${currentSuite} > ${name}`, status: "FAIL", detail: (e as Error).message });
  }
}

function check(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

describe("glossary - completezza", () => {
  it("ci sono almeno 25 voci e GLOSSARY_KEYS le elenca tutte", () => {
    check(GLOSSARY_KEYS.length >= 25, `solo ${GLOSSARY_KEYS.length} voci`);
    check(GLOSSARY_KEYS.length === Object.keys(GLOSSARY).length, "GLOSSARY_KEYS non coincide con GLOSSARY");
  });
  it("ogni voce ha titolo e testo non vuoti in italiano e in inglese", () => {
    for (const k of GLOSSARY_KEYS) {
      const e = GLOSSARY[k];
      for (const lang of ["it", "en"] as const) {
        check(e.title[lang].trim().length > 0, `${k}: titolo ${lang} vuoto`);
        check(e.text[lang].trim().length > 0, `${k}: testo ${lang} vuoto`);
      }
    }
  });
  it("il testo italiano e quello inglese sono diversi (niente copia-incolla dimenticato)", () => {
    for (const k of GLOSSARY_KEYS) {
      const e = GLOSSARY[k];
      check(e.text.it !== e.text.en, `${k}: testo it uguale a en`);
    }
  });
});

describe("glossary - qualita' dei testi", () => {
  it("ogni testo e' breve: al massimo 420 caratteri", () => {
    for (const k of GLOSSARY_KEYS) {
      for (const lang of ["it", "en"] as const) {
        const n = GLOSSARY[k].text[lang].length;
        check(n <= 420, `${k} (${lang}): ${n} caratteri`);
      }
    }
  });
  it("nessuna promessa medica: niente 'cura', 'guarisce', 'previene', 'cures', 'prevents'", () => {
    const banned = [/\bcura\b/i, /\bcurare\b/i, /guarisc/i, /\bprevien/i, /\bcures?\b/i, /\bprevents?\b/i, /\bheals?\b/i];
    for (const k of GLOSSARY_KEYS) {
      for (const lang of ["it", "en"] as const) {
        for (const re of banned) check(!re.test(GLOSSARY[k].text[lang]), `${k} (${lang}) contiene ${re}`);
      }
    }
  });
  it("nessun testo contiene dosi o raccomandazioni numeriche personali ('assumi', 'take N mg')", () => {
    for (const k of GLOSSARY_KEYS) {
      for (const lang of ["it", "en"] as const) {
        check(!/\bassumi\b|\bdevi assumere\b|\bshould take\b|\btake \d/i.test(GLOSSARY[k].text[lang]), `${k} (${lang}) sembra una raccomandazione`);
      }
    }
  });
});

describe("glossary - chiavi attese dalla pagina", () => {
  it("esistono le voci usate dall'interfaccia (minerali, vitamine, macro, punteggi, controlli)", () => {
    const needed = [
      "iron", "zinc", "calcium", "vitaminC", "phytates", "oxalates", "polyphenols", "macs",
      "energy", "protein", "carbs", "fat", "fiber", "b12", "folate", "vitaminA", "magnesium",
      "copper", "selenium", "iodine", "vitaminK", "realAbsorption", "microbiotaAxis", "chemEnv",
      "verifiedDraft", "nd", "cooking", "quantity", "dietType", "mar",
    ];
    for (const k of needed) check(k in GLOSSARY, `manca la voce ${k}`);
  });
});

describe("getGlossaryEntry", () => {
  it("restituisce titolo e testo nella lingua richiesta", () => {
    const it_ = getGlossaryEntry("iron", "it");
    const en = getGlossaryEntry("iron", "en");
    check(it_.title === GLOSSARY.iron.title.it && it_.text === GLOSSARY.iron.text.it, "it errato");
    check(en.title === GLOSSARY.iron.title.en && en.text === GLOSSARY.iron.text.en, "en errato");
  });
});

// ---------------------------------------------------------------------------
const failed = results.filter((r) => r.status === "FAIL");
for (const r of results) {
  console.log(`${r.status === "PASS" ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` -- ${r.detail}` : ""}`);
}
console.log(`\n${results.length - failed.length}/${results.length} test passati`);
if (failed.length > 0) process.exit(1);
