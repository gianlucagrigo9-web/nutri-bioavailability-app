// lib/pantrySearch.ts
//
// Ricerca e filtro per gruppo alimentare della Dispensa (2026-12-05).
// Criteri di accettazione: tests/pantrySearch.test.ts (scritti prima di
// questo file, Regola 5).
//
// PERCHE' ESISTE. La Dispensa mostrava tutti gli alimenti verificati in una
// sola lista; con centinaia di alimenti serve cercare per nome e filtrare
// per gruppo. Funzioni pure, nessuna dipendenza di rete, di React o di
// ambiente.
//
// REGOLE DICHIARATE (Regola 6, non bug):
// - Il gruppo alimentare NON e' una colonna del database: e' derivato dai tre
//   flag dieta (vegetariano/vegano/fruttariano), che sono le stesse quattro
//   combinazioni di goldenSetDietCompatibility.ts (singola fonte di verita'
//   dei flag). Se anche un solo flag manca, o la combinazione e'
//   incoerente, l'alimento e' "non classificato": MAI indovinato, e MAI
//   nascosto -- resta visibile con "Tutti" e ha un suo filtro.
// - La ricerca non esclude mai un alimento per un motivo diverso dal testo
//   cercato e dal gruppo scelto.

export type PantryGroup = "all" | "meat_fish" | "egg_dairy" | "fresh_fruit" | "plant_non_fruit" | "unclassified";

export interface PantryFoodLike {
  food_id: string;
  name_it: string;
  botanical_family: string | null;
  diet_compat_vegetarian: boolean | null;
  diet_compat_vegan: boolean | null;
  diet_compat_fruitarian: boolean | null;
}

export const PANTRY_GROUP_LABELS_IT: Record<PantryGroup, string> = {
  all: "Tutti",
  meat_fish: "Carne e pesce",
  egg_dairy: "Uova e latticini",
  fresh_fruit: "Frutta fresca",
  plant_non_fruit: "Vegetali",
  unclassified: "Non classificati",
};

/** Minuscolo, senza accenti, spazi multipli ridotti a uno. */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Gruppo alimentare derivato dai flag dieta; "unclassified" se manca un flag o la combinazione e' incoerente. */
export function foodGroupFromFlags(food: PantryFoodLike): Exclude<PantryGroup, "all"> {
  const v = food.diet_compat_vegetarian;
  const g = food.diet_compat_vegan;
  const fr = food.diet_compat_fruitarian;
  if (v === null || g === null || fr === null) return "unclassified";
  if (!v && !g && !fr) return "meat_fish";
  if (v && !g && !fr) return "egg_dairy";
  if (v && g && fr) return "fresh_fruit";
  if (v && g && !fr) return "plant_non_fruit";
  return "unclassified";
}

/**
 * Filtra per testo e gruppo e ordina. Restituisce una NUOVA lista.
 * Testo: tutte le parole cercate devono comparire (in qualunque ordine) nel
 * nome o nella famiglia botanica. Ordine: prima chi ha il nome che inizia
 * con la prima parola cercata, poi in ordine alfabetico italiano.
 */
export function searchPantry<T extends PantryFoodLike>(
  foods: readonly T[],
  options: { query: string; group: PantryGroup }
): T[] {
  const tokens = normalizeSearchText(options.query).split(" ").filter((t) => t.length > 0);
  const firstToken = tokens[0] ?? "";

  const scored: { food: T; startsWith: boolean; name: string }[] = [];
  for (const food of foods) {
    if (options.group !== "all" && foodGroupFromFlags(food) !== options.group) continue;
    const name = normalizeSearchText(food.name_it);
    if (tokens.length > 0) {
      const haystack = `${name} ${normalizeSearchText(food.botanical_family ?? "")}`;
      if (!tokens.every((t) => haystack.includes(t))) continue;
    }
    scored.push({ food, startsWith: firstToken !== "" && name.startsWith(firstToken), name });
  }

  scored.sort((a, b) => {
    if (a.startsWith !== b.startsWith) return a.startsWith ? -1 : 1;
    const byName = a.food.name_it.localeCompare(b.food.name_it, "it");
    return byName !== 0 ? byName : a.food.food_id.localeCompare(b.food.food_id);
  });
  return scored.map((s) => s.food);
}
