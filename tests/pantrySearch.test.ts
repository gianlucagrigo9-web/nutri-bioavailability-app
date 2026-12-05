// tests/pantrySearch.test.ts
//
// Criteri di accettazione (Regola 5) per lib/pantrySearch.ts, scritti PRIMA
// del codice di produzione (2026-12-05).
//
// Perche' esiste: la Dispensa mostrava una sola lista infinita di tutti gli
// alimenti verificati. Con centinaia di alimenti serve cercare per nome
// (anche senza accenti o con parole in ordine diverso), filtrare per gruppo
// alimentare e mostrare la lista a pezzi. Nessuna di queste funzioni deve
// MAI nascondere un alimento che l'utente ha chiesto di vedere: un alimento
// non classificato non sparisce, finisce nel gruppo "non classificato".
//
// Stesso micro test runner autosufficiente degli altri file di test.

import { foodGroupFromFlags, normalizeSearchText, searchPantry, PantryFoodLike } from "../lib/pantrySearch";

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

function expect<T>(actual: T) {
  return {
    toBe(expected: T) {
      if (actual !== expected) throw new Error(`atteso ${JSON.stringify(expected)}, ricevuto ${JSON.stringify(actual)}`);
    },
    toEqual(expected: unknown) {
      const a = JSON.stringify(actual);
      const b = JSON.stringify(expected);
      if (a !== b) throw new Error(`atteso ${b}, ricevuto ${a}`);
    },
  };
}

function f(
  food_id: string,
  name_it: string,
  flags: [boolean | null, boolean | null, boolean | null],
  botanical_family: string | null = null
): PantryFoodLike {
  return {
    food_id,
    name_it,
    botanical_family,
    diet_compat_vegetarian: flags[0],
    diet_compat_vegan: flags[1],
    diet_compat_fruitarian: flags[2],
  };
}

const MEAT: [boolean, boolean, boolean] = [false, false, false];
const DAIRY: [boolean, boolean, boolean] = [true, false, false];
const FRUIT: [boolean, boolean, boolean] = [true, true, true];
const PLANT: [boolean, boolean, boolean] = [true, true, false];

const FOODS: PantryFoodLike[] = [
  f("a1", "Baccalà, lessato", MEAT),
  f("a2", "Pollo, petto, arrosto", MEAT),
  f("a3", "Latte intero", DAIRY),
  f("a4", "Mela, cruda, con buccia", FRUIT, "Rosaceae"),
  f("a5", "Mandorle, crude", PLANT, "Rosaceae"),
  f("a6", "Spinaci, cotti", PLANT, "Amaranthaceae"),
  f("a7", "Caffè, preparato", PLANT),
  f("a8", "Alimento mai classificato", [null, null, null]),
];

describe("normalizeSearchText", () => {
  it("minuscolo e senza accenti", () => {
    expect(normalizeSearchText("Baccalà")).toBe("baccala");
    expect(normalizeSearchText("CAFFÈ")).toBe("caffe");
  });
  it("spazi multipli e ai bordi ridotti a uno solo", () => {
    expect(normalizeSearchText("  mela   cruda ")).toBe("mela cruda");
  });
  it("stringa vuota resta vuota", () => {
    expect(normalizeSearchText("")).toBe("");
  });
});

describe("foodGroupFromFlags", () => {
  it("riconosce i quattro gruppi dai flag dieta", () => {
    expect(foodGroupFromFlags(f("x", "x", MEAT))).toBe("meat_fish");
    expect(foodGroupFromFlags(f("x", "x", DAIRY))).toBe("egg_dairy");
    expect(foodGroupFromFlags(f("x", "x", FRUIT))).toBe("fresh_fruit");
    expect(foodGroupFromFlags(f("x", "x", PLANT))).toBe("plant_non_fruit");
  });
  it("anche un solo flag mancante: non classificato, mai indovinato", () => {
    expect(foodGroupFromFlags(f("x", "x", [true, null, false]))).toBe("unclassified");
    expect(foodGroupFromFlags(f("x", "x", [null, null, null]))).toBe("unclassified");
  });
  it("combinazione incoerente (vegano ma non vegetariano): non classificato", () => {
    expect(foodGroupFromFlags(f("x", "x", [false, true, false]))).toBe("unclassified");
  });
});

describe("searchPantry: ricerca per nome", () => {
  it("senza query e senza gruppo: tutti gli alimenti, ordine alfabetico italiano", () => {
    const r = searchPantry(FOODS, { query: "", group: "all" });
    expect(r.length).toBe(8);
    expect(r[0].name_it).toBe("Alimento mai classificato");
  });
  it("la ricerca ignora accenti e maiuscole", () => {
    expect(searchPantry(FOODS, { query: "baccala", group: "all" }).map((x) => x.food_id)).toEqual(["a1"]);
    expect(searchPantry(FOODS, { query: "CAFFE", group: "all" }).map((x) => x.food_id)).toEqual(["a7"]);
  });
  it("piu' parole: devono esserci tutte, in qualunque ordine", () => {
    expect(searchPantry(FOODS, { query: "cruda mela", group: "all" }).map((x) => x.food_id)).toEqual(["a4"]);
  });
  it("cerca anche nella famiglia botanica", () => {
    const ids = searchPantry(FOODS, { query: "rosaceae", group: "all" }).map((x) => x.food_id);
    expect(ids.sort()).toEqual(["a4", "a5"]);
  });
  it("nessun risultato: lista vuota, non un errore", () => {
    expect(searchPantry(FOODS, { query: "zzzz", group: "all" }).length).toBe(0);
  });
  it("chi inizia con la parola cercata viene prima di chi la contiene soltanto", () => {
    const foods = [f("b1", "Succo di mela", FRUIT), f("b2", "Mela, cruda", FRUIT), f("b3", "Torta di mele", PLANT)];
    const ids = searchPantry(foods, { query: "mela", group: "all" }).map((x) => x.food_id);
    expect(ids[0]).toBe("b2");
  });
});

describe("searchPantry: gruppo alimentare", () => {
  it("filtra per gruppo", () => {
    expect(searchPantry(FOODS, { query: "", group: "meat_fish" }).map((x) => x.food_id).sort()).toEqual(["a1", "a2"]);
    expect(searchPantry(FOODS, { query: "", group: "fresh_fruit" }).map((x) => x.food_id)).toEqual(["a4"]);
  });
  it("gruppo + ricerca insieme", () => {
    expect(searchPantry(FOODS, { query: "crude", group: "plant_non_fruit" }).map((x) => x.food_id)).toEqual(["a5"]);
  });
  it("il gruppo 'non classificato' esiste e mostra gli alimenti senza flag", () => {
    expect(searchPantry(FOODS, { query: "", group: "unclassified" }).map((x) => x.food_id)).toEqual(["a8"]);
  });
  it("con 'tutti' nessun alimento sparisce, nemmeno quello non classificato", () => {
    expect(searchPantry(FOODS, { query: "", group: "all" }).some((x) => x.food_id === "a8")).toBe(true);
  });
  it("non modifica la lista ricevuta", () => {
    const copy = FOODS.map((x) => x.food_id);
    searchPantry(FOODS, { query: "mela", group: "all" });
    expect(FOODS.map((x) => x.food_id)).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
const failed = results.filter((r) => r.status === "FAIL");
for (const r of results) {
  console.log(`${r.status === "PASS" ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` -- ${r.detail}` : ""}`);
}
console.log(`\n${results.length - failed.length}/${results.length} test passati`);
if (failed.length > 0) process.exit(1);
