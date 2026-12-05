'use client';

// app/page.tsx
//
// Riscritta il 2026-10-10: unisce due prototipi che fino ad oggi erano
// rimasti separati:
// - lo "scaffold" (questo repo): Golden Set sourced su 20 alimenti
//   verificati, motori completi (ferro/zinco/calcio/B12/folati/vitamina A/
//   Mg/Cu/Se/I/vitK), pannello "Perché questo numero?" con fonti cliccabili.
// - bio-nutrition-app (cartella locale separata, mai pushata su questo
//   repo): la UI "Meal Builder" (Dispensa Alimenti + Composizione Piatto,
//   selezione del metodo di cottura per singolo alimento del pasto), ma con
//   motori più vecchi (niente B12/folati/vitamina A) e senza Golden Set.
//
// Qui: interazione Meal Builder, dati/motori dello scaffold. Ogni valore
// calcolato sul PASTO TOTALE (non più un alimento alla volta) passa dagli
// stessi 11 metodi del motore di nutrizione + i 2 del motore microbiota,
// ciascuno con il proprio pannello "Perché questo numero?".
//
// LIMITE DICHIARATO (eredità della versione precedente di questa pagina,
// vedi commit precedenti): CookingTransformationEngine trasforma solo i
// campi NUMERICI tramite i fattori di ritenzione (iron_mg, zinc_mg, ...),
// non i flag categorici carotenoid_matrix_state / zinc_bioaccessibility_bucket.
// Quindi selezionare "Bollitura" su un alimento la cui riga Golden Set è
// 'raw_intact' (es. carote crude) NON fa scattare il fattore Livny 2003 per
// lo stato cotto: quel flag resta congelato allo stato della riga originale.
// Per gli alimenti che il Golden Set misura separatamente da crudi/cotti
// (spinaci, carote, cavoletti di Bruxelles) la soluzione corretta è
// aggiungere al pasto la riga già cotta (es. "Carote, bollite e scolate"),
// non simulare la cottura sulla riga cruda. Non nascosto: è lo stesso
// limite già documentato nella versione precedente di questo file.
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { MicrobiotaEngine } from '@/lib/engine/microbiotaEngine';
import { ComputationalNutritionEngine } from '@/lib/engine/computationalNutritionEngine';
import { CookingTransformationEngine, RetentionFactorRecord } from '@/lib/engine/cookingTransformationEngine';
import { FoodItem, SourcedValue, OxalateCategory, Meal, NutrientFieldName, scaleFoodItemToGrams } from '@/lib/engine/types';
import { InfoTip } from '@/components/InfoTip';
import type { GlossaryKey } from '@/lib/glossary';
import { NUTRIENT_LABELS_IT, NutrientGap, computeMissingNutrients, describeNutrientGap, summarizeMissingInMeal } from '@/lib/engine/missingNutrients';
import { fetchOffProduct, buildApproximatedFood, ApproximatedFood } from '@/lib/openFoodFacts';
import BarcodeScanner from '@/components/BarcodeScanner';
import { DietType, filterFoodsByDietType } from '@/lib/engine/dietTypeFilter';
import { buildDietNutrientTargets, generateDiet, DietGeneratorResult, OmittedNutrientTarget } from '@/lib/engine/dietGenerator';
import { Sex } from '@/lib/engine/nutrientTargets';
import { PantryGroup, PANTRY_GROUP_LABELS_IT, foodGroupFromFlags, searchPantry } from '@/lib/pantrySearch';

// Quanti alimenti mostra la Dispensa alla volta (2026-12-05): con centinaia
// di alimenti verificati, disegnarli tutti insieme rallenta ogni modifica al
// piatto. "Mostra altri" aggiunge un altro blocco, la ricerca e i filtri
// lavorano comunque su TUTTA la lista.
const PANTRY_PAGE_SIZE = 60;

const nutritionEngine = new ComputationalNutritionEngine();
const microbiotaEngine = new MicrobiotaEngine();
const cookingEngine = new CookingTransformationEngine();

type NutrientRow = {
  nutrient_code: string;
  value: number;
  confidence_low: number | null;
  confidence_high: number | null;
  source_id: string;
  verification_status: string;
};

type FoodRow = {
  food_id: string;
  name_it: string;
  matrix_id: string;
  baseline_cooking_state: string;
  is_heme_iron: boolean;
  matrix_category_calcium: OxalateCategory | null;
  botanical_family: string | null;
  carotenoid_matrix_state: FoodItem['carotenoid_matrix_state'] | null;
  zinc_bioaccessibility_bucket: FoodItem['zinc_bioaccessibility_bucket'] | null;
  is_fortified_folate: boolean | null;
  nutrient_values: NutrientRow[] | null;
  // Popolate da add_diet_compatibility_golden_set.sql (eseguito sul DB
  // reale il 2026-10-11, vedi docs/PRD.md §4.9). null = non ancora
  // classificato per quell'asse (o per nessuno, se la riga non è stata
  // toccata dalla migrazione) -- MAI trattato come "compatibile" di
  // default, vedi dietTypeFilter.ts: un alimento non classificato viene
  // escluso da qualunque filtro diverso da "onnivora", mai assunto
  // compatibile (rischio di proporre carne a un utente vegano).
  diet_compat_vegetarian: boolean | null;
  diet_compat_vegan: boolean | null;
  diet_compat_fruitarian: boolean | null;
};

// source_type attiva una colonna dello schema gia' presente nel DB live
// (vedi docs/PRD.md §4.7, 2026-10-11) ma finora mai letta da qui: quando
// vale 'internal_estimate', il valore non e' una misura diretta citata in
// letteratura/database ufficiale, ma un numero derivato con un metodo
// nostro (es. DERIVED_FDC_RAW_COOKED_RATIO) -- la UI lo segnala con un
// badge "Stima", sullo stesso modello gia' usato per i prodotti scansionati
// via barcode (Misurato/Stimato/Non disponibile, vedi BarcodeScanner.tsx).
// null = non ancora classificata (righe storiche non ancora passate dalla
// migrazione di backfill): trattata come non-estimate, mai come se fosse
// certamente "misurata" -- vedi commento dove viene letta.
type SourceType = 'official_database' | 'peer_reviewed_study' | 'preprint' | 'institutional_report' | 'internal_estimate' | null;
type SourceRow = { id: string; citation: string; url_or_doi: string | null; source_type: SourceType };

interface MealItem {
  instanceId: string; // permette di aggiungere lo stesso alimento più volte
  foodId: string;
  cookingMethod: string;
  grams: number; // quantità reale nel piatto; i valori in DB sono per 100g (vedi scaleFoodItemToGrams)
  // Presente SOLO per alimenti aggiunti via scanner barcode (Open Food
  // Facts, vedi lib/openFoodFacts.ts) -- porta il FoodItem già costruito
  // invece di un riferimento a `foods` (quegli alimenti non sono MAI
  // scritti nel DB, vedi PRD "Dati prodotti confezionati": consultazione
  // live, mai unione col dataset proprietario per gli obblighi ODbL).
  // undefined per gli alimenti del Golden Set, dove foodId punta a `foods`.
  scannedFood?: ApproximatedFood;
}

// Etichette italiane per i valori di cooking_method_enum attualmente nel DB
// (vedi extend_cooking_method_enum.sql). "Fritto" rappresenta anche la
// "padella" (scottatura senza acqua) richiesta dall'utente: i dati sourced
// per cooking_method='fried' esistono oggi SOLO per le matrici 'tubers' e
// 'legumes' (USDA Release 6, vedi retention_factors_padella.sql, status
// 'draft' con riserve documentate nei commenti SQL). Per le altre matrici
// (carote, crucifere, broccoli, verdure a foglia) 'fried' resta un gap
// dichiarato -- non esiste ancora una fonte reale, quindi per quegli
// alimenti availableCookingMethods() sotto non lo mostra come opzione
// (coerente con "zero dati inventati": nessun fattore stimato).
const COOKING_METHOD_LABELS: Record<string, string> = {
  raw: 'Crudo',
  boiled: 'Bollitura',
  boiled_quick_15_20min: 'Bollitura rapida (15-20 min)',
  boiled_in_skin: 'Bollitura in buccia',
  steamed: 'Al vapore',
  roasted: 'Arrosto',
  baked: 'Al forno',
  fried: 'Fritto',
  microwaved: 'Microonde',
};
const COOKING_METHOD_ORDER = [
  'raw',
  'boiled',
  'boiled_quick_15_20min',
  'boiled_in_skin',
  'steamed',
  'roasted',
  'baked',
  'fried',
  'microwaved',
];

// Bug trovato il 2026-10-10 (segnalato dall'utente): CookingTransformationEngine
// presuppone che i nutrient_values salvati per un food_id siano lo stato
// CRUDO dell'alimento. Per 7 alimenti del Golden Set non è così -- i
// valori sono già di una preparazione cotta (patate bollite, legumi
// bolliti, fegato brasato, manzo alla griglia, uovo sodo, salmone,
// pasta). Se la UI avesse comunque offerto il menu di cottura per questi
// (indicizzato per matrice, non per singolo food_id), selezionare un
// metodo con dati reali avrebbe applicato lo sconto di ritenzione una
// SECONDA volta su un valore già scontato dalla cottura vera. Vedi
// fix_baseline_cooking_state.sql per i dettagli e foods_raw.baseline_cooking_state
// per lo stato reale di ogni riga (default difensivo 'unknown', mai 'raw',
// per qualunque alimento futuro non ancora classificato).
//
// Etichette per gli stati non-crudo che NON hanno un cooking_method_enum
// corrispondente (nessun fattore di ritenzione "da crudo a qui" esiste
// ancora per questi): usate solo per mostrare un badge statico, mai per
// popolare il selettore di cottura.
const BASELINE_STATE_LABELS: Record<string, string> = {
  braised: 'Brasato',
  grilled: 'Alla griglia',
  dry_heat_cooked: 'Cotto (calore secco)',
  hard_boiled: 'Sodo',
  unknown: 'Stato di cottura non ancora classificato',
};

// Label italiane per "Genera un piano alimentare" (2026-10-11, docs/PRD.md
// §4.9) -- due mappe distinte perché generateDiet lavora su NutrientFieldName
// (campo grezzo di FoodItem, es. 'vitamin_c_mg') mentre buildDietNutrientTargets
// segnala gli omessi per TargetNutrientKey (es. 'vitamin_c'), due vocabolari
// diversi dello stesso file (vedi lib/engine/nutrientTargets.ts).
const DIET_TARGET_NUTRIENT_LABELS: Record<string, string> = {
  vitamin_c_mg: 'Vitamina C',
  vitamin_b12_mcg: 'Vitamina B12',
  magnesium_mg: 'Magnesio',
  copper_mg: 'Rame',
  selenium_mcg: 'Selenio',
  iodine_mcg: 'Iodio',
  vitamin_k_mcg: 'Vitamina K',
  calcium_mg: 'Calcio',
};
const TARGET_NUTRIENT_KEY_LABELS: Record<string, string> = {
  iron: 'Ferro',
  zinc: 'Zinco',
  calcium: 'Calcio',
  vitamin_c: 'Vitamina C',
  vitamin_b12: 'Vitamina B12',
  folate_dfe: 'Folati (DFE)',
  magnesium: 'Magnesio',
  copper: 'Rame',
  selenium: 'Selenio',
  iodine: 'Iodio',
  vitamin_k: 'Vitamina K',
  vitamin_a_rae: 'Vitamina A (RE)',
};

function baselineStateLabel(state: string): string {
  return COOKING_METHOD_LABELS[state] ?? BASELINE_STATE_LABELS[state] ?? state;
}

function nutrientValue(nutrients: NutrientRow[], code: string): number {
  return nutrients.find((n) => n.nutrient_code === code)?.value ?? 0;
}

function foodRowToFoodItem(row: FoodRow): FoodItem {
  const nutrients = row.nutrient_values ?? [];
  return {
    id: row.food_id,
    name: row.name_it,
    iron_mg: nutrientValue(nutrients, 'iron_mg'),
    zinc_mg: nutrientValue(nutrients, 'zinc_mg'),
    calcium_mg: nutrientValue(nutrients, 'calcium_mg'),
    vitamin_c_mg: nutrientValue(nutrients, 'vitamin_c_mg'),
    phytates_mg: nutrientValue(nutrients, 'phytates_mg'),
    oxalates_mg: nutrientValue(nutrients, 'oxalates_mg'),
    polyphenols_mg: nutrientValue(nutrients, 'polyphenols_mg'),
    is_heme_iron: row.is_heme_iron,
    matrix_category_calcium: row.matrix_category_calcium ?? 'medium_oxalate',
    macs_mg: nutrientValue(nutrients, 'macs_mg'),
    botanical_family: row.botanical_family,
    vitamin_b12_mcg: nutrientValue(nutrients, 'vitamin_b12_mcg'),
    folate_mcg: nutrientValue(nutrients, 'folate_mcg'),
    is_fortified_folate: row.is_fortified_folate ?? false,
    beta_carotene_mcg: nutrientValue(nutrients, 'beta_carotene_mcg'),
    other_provitamin_a_carotenoids_mcg: nutrientValue(nutrients, 'other_provitamin_a_carotenoids_mcg'),
    carotenoid_matrix_state: row.carotenoid_matrix_state ?? 'cooked_or_disrupted',
    zinc_bioaccessibility_bucket: row.zinc_bioaccessibility_bucket ?? 'none',
    magnesium_mg: nutrientValue(nutrients, 'magnesium_mg'),
    copper_mg: nutrientValue(nutrients, 'copper_mg'),
    selenium_mcg: nutrientValue(nutrients, 'selenium_mcg'),
    iodine_mcg: nutrientValue(nutrients, 'iodine_mcg'),
    vitamin_k_mcg: nutrientValue(nutrients, 'vitamin_k_mcg'),
    energy_kcal: nutrientValue(nutrients, 'energy_kcal'),
    protein_g: nutrientValue(nutrients, 'protein_g'),
    carbohydrates_g: nutrientValue(nutrients, 'carbohydrates_g'),
    fat_g: nutrientValue(nutrients, 'fat_g'),
    fiber_g: nutrientValue(nutrients, 'fiber_g'),
    // Campi senza NESSUNA riga in nutrient_values: il valore numerico sopra
    // e' 0 solo perche' i motori richiedono un numero, ma NON significa che
    // il nutriente valga zero -- la UI mostra "n.d." (dato non disponibile
    // in letteratura) invece di 0. Vedi lib/engine/missingNutrients.ts.
    missingNutrients: computeMissingNutrients(nutrients.map((n) => n.nutrient_code)),
    // Popolato SOLO se tutti e 3 gli assi sono classificati nel DB (mai
    // parzialmente, per non far passare un filtro su un asse non
    // verificato) -- vedi commento su FoodRow sopra e dietTypeFilter.ts.
    dietCompatibility:
      row.diet_compat_vegetarian !== null && row.diet_compat_vegan !== null && row.diet_compat_fruitarian !== null
        ? {
            vegetarian: row.diet_compat_vegetarian,
            vegan: row.diet_compat_vegan,
            fruitarian: row.diet_compat_fruitarian,
          }
        : undefined,
  };
}

// ----------------------------------------------------------------------------
// "Perché questo numero?" -- pannello di trasparenza per OGNI valore
// calcolato (docs/PRD.md §1 Regola 1/4: nessun numero senza una fonte visibile).
// ----------------------------------------------------------------------------
function MetricRow({
  label,
  unit,
  result,
  sourcesMap,
  gap,
  term,
}: {
  label: string;
  unit: string;
  term?: GlossaryKey;
  result: SourcedValue;
  sourcesMap: Record<string, SourceRow>;
  // Lacune di dato nel pasto per questo nutriente (vedi
  // lib/engine/missingNutrients.ts). unavailable -> "n.d." al posto dello
  // 0 calcolato; foodsWithGap non vuoto -> avviso di possibile sottostima.
  gap?: NutrientGap;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-stone-100 last:border-b-0 py-2 flex items-start gap-2">
      {term && <InfoTip term={term} className="mt-1" />}
      <div className="flex-1 min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex justify-between items-center text-left"
      >
        <div>
          <span className="text-sm text-stone-700 block">{label}</span>
          <span className="text-[10px] text-stone-400 font-mono">
            {result.verificationStatus === 'draft' ? 'draft' : 'verified'}
            {result.bioavailabilityAdjusted === false ? ' · composizione grezza' : ''}
            {gap?.unavailable ? ' · dato non disponibile' : gap && gap.foodsWithGap.length > 0 ? ' · dato parziale' : ''}
            {' · perché questo numero? '}
            {open ? '▲' : '▼'}
          </span>
        </div>
        <span className="text-lg font-semibold text-stone-900 tabular-nums shrink-0 ml-3">
          {gap?.unavailable ? (
            <span title="Dato non disponibile in letteratura (o non ancora inserito): non significa che il nutriente valga zero.">n.d.</span>
          ) : (
            <>
              {Number.isFinite(result.value) ? result.value.toFixed(2) : result.value}
              <span className="text-xs font-normal text-stone-400 ml-1">{unit}</span>
            </>
          )}
        </span>
      </button>

      {open && (
        <div className="mt-2 bg-stone-50 rounded-xl p-3 text-xs text-stone-600 space-y-1">
          {gap && gap.foodsWithGap.length > 0 && (
            <div className="text-amber-700">
              {gap.unavailable
                ? 'Dato non disponibile in letteratura (o non ancora inserito) per: '
                : 'Attenzione, dato mancante per: '}
              {gap.foodsWithGap.join(', ')}.{' '}
              {gap.unavailable
                ? 'Il valore mostrato come n.d. NON significa che il nutriente valga zero.'
                : 'Per questi alimenti il contributo non e\' stato contato (non e\' uno zero misurato): il totale potrebbe essere sottostimato.'}
            </div>
          )}
          <div>
            <span className="text-stone-500">Livello di evidenza:</span> {result.evidenceLevel}/5
          </div>
          <div>
            <span className="text-stone-500">Intervallo di confidenza:</span>{' '}
            {result.confidenceLow !== null && result.confidenceHigh !== null
              ? `${result.confidenceLow.toFixed(2)} – ${result.confidenceHigh.toFixed(2)} ${unit}`
              : 'non disponibile (la fonte non pubblica un range)'}
          </div>
          <div>
            <span className="text-stone-500">Modello di assorbimento:</span>{' '}
            {result.bioavailabilityAdjusted === false
              ? 'nessuno — valore di composizione grezza (vedi docs/PRD.md §4.0/§4.5)'
              : 'applicato'}
          </div>
          <div>
            <span className="text-stone-500">Fonti:</span>
            <ul className="list-disc list-inside">
              {result.sourceIds.map((sid) => {
                const src = sourcesMap[sid];
                // Badge "Stima" SOLO quando source_type e' esplicitamente
                // 'internal_estimate' -- mai per null/altro valore, per non
                // etichettare come stima una fonte semplicemente non ancora
                // classificata (vedi nota sul tipo SourceType sopra).
                const isEstimate = src?.source_type === 'internal_estimate';
                return (
                  <li key={sid}>
                    {isEstimate && (
                      <span className="inline-block bg-amber-100 text-amber-800 text-[9px] font-bold px-1.5 py-0.5 rounded mr-1 align-middle">
                        STIMA
                      </span>
                    )}
                    {src ? (
                      src.url_or_doi ? (
                        <a href={src.url_or_doi} target="_blank" rel="noreferrer" className="underline">
                          {src.citation}
                        </a>
                      ) : (
                        src.citation
                      )
                    ) : (
                      <>
                        {sid}{' '}
                        <span className="text-stone-500">
                          (citazione completa in docs/PRD.md / nei commenti del motore, non ancora in tabella sources)
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

// Riquadro di un risultato (ferro, zinco, MACs...): etichetta, valore e, se
// presente, lo stato Verified/Draft del modello di assorbimento.
function ResultTile({
  label,
  sub,
  status,
  info,
  valueClass = 'text-stone-900',
  children,
}: {
  label: string;
  info?: GlossaryKey;
  sub?: string;
  status?: string;
  valueClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-stone-50 border border-stone-100 rounded-xl p-3 min-w-0">
      <span className="text-xs font-medium text-stone-600 flex items-center gap-1 leading-tight">
        {label}
        {info && <InfoTip term={info} />}
      </span>
      {sub && <span className="text-[10px] text-stone-400 block leading-tight">{sub}</span>}
      <strong className={`text-xl font-semibold tabular-nums block mt-1.5 leading-tight ${valueClass}`}>{children}</strong>
      {status !== undefined && (
        <span
          className={`inline-block mt-1.5 text-[10px] font-medium rounded-full px-1.5 py-0.5 ${
            status === 'draft' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
          }`}
        >
          {status === 'draft' ? 'Draft' : 'Verified'}
        </span>
      )}
    </div>
  );
}

export default function Home() {
  const [foods, setFoods] = useState<FoodRow[]>([]);
  const [retentionFactors, setRetentionFactors] = useState<RetentionFactorRecord[]>([]);
  const [sourcesMap, setSourcesMap] = useState<Record<string, SourceRow>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mealItems, setMealItems] = useState<MealItem[]>([]);
  const [showFullBreakdown, setShowFullBreakdown] = useState(false);
  // Filtro tipo di dieta (docs/PRD.md §4.9: "ovviamente prima cosa che si
  // offre a cliente è selezionare se vuole dieta onnivora, carnivora,
  // vegana, fruttariana"). Agisce solo sulla Dispensa (cosa si può
  // aggiungere al piatto da ora in poi) -- non rimuove retroattivamente
  // alimenti già aggiunti al piatto se l'utente cambia idea a metà.
  const [dietType, setDietType] = useState<DietType>('omnivore');

  // "Genera un piano alimentare" (docs/PRD.md §4.9) -- età/sesso servono
  // SOLO a buildDietNutrientTargets (target LARN/EFSA di micronutrienti),
  // non a un calcolo del fabbisogno energetico: quello resta un input
  // diretto dell'utente (dietGenTargetKcal), scelta esplicita dell'utente
  // il 2026-10-11 ("togliamo il calcolo del fabbisogno, mettiamo solo
  // l'opzione di settare le kcal") -- vedi commento di testa a
  // lib/engine/dietGenerator.ts.
  const [dietGenAge, setDietGenAge] = useState(30);
  const [dietGenSex, setDietGenSex] = useState<Sex>('female');
  const [dietGenTargetKcal, setDietGenTargetKcal] = useState(2000);
  const [dietGenResult, setDietGenResult] = useState<DietGeneratorResult | null>(null);
  const [dietGenOmitted, setDietGenOmitted] = useState<OmittedNutrientTarget[]>([]);

  // Stato per lo scanner barcode (Open Food Facts, vedi lib/openFoodFacts.ts).
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanStatus, setScanStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [scanErrorMsg, setScanErrorMsg] = useState<string | null>(null);
  // Prodotto trovato, in attesa di conferma dell'utente prima di entrare
  // nel piatto (mostra nome/marca/badge di fiducia prima dell'aggiunta).
  const [pendingScan, setPendingScan] = useState<ApproximatedFood | null>(null);

  // Ricerca e filtro per gruppo della Dispensa (lib/pantrySearch.ts,
  // tests/pantrySearch.test.ts). Questi hook stanno QUI, prima dei return
  // anticipati di caricamento/errore, per rispettare le regole degli hook di
  // React.
  const [pantryQuery, setPantryQuery] = useState('');
  const [pantryGroup, setPantryGroup] = useState<PantryGroup>('all');
  const [pantryVisibleCount, setPantryVisibleCount] = useState(PANTRY_PAGE_SIZE);

  // Alimenti ammessi per il tipo di dieta selezionato. Riusa
  // filterFoodsByDietType (stessa funzione del motore/engine, non una
  // riscrittura locale della regola "non classificato -> escluso") sui
  // FoodItem derivati dai FoodRow, poi riporta il risultato a un Set di
  // food_id. Memoizzato: prima veniva ricalcolato a ogni modifica del piatto.
  const visibleFoodIds = useMemo(
    () => new Set(filterFoodsByDietType(foods.map(foodRowToFoodItem), dietType).map((f) => f.id)),
    [foods, dietType]
  );

  // Dispensa dopo ricerca e filtro per gruppo (ordinata). La lista dei
  // risultati completa; ne viene disegnata solo una parte (pantryVisibleCount).
  const pantryResults = useMemo(
    () =>
      searchPantry(
        foods.filter((food) => visibleFoodIds.has(food.food_id)),
        { query: pantryQuery, group: pantryGroup }
      ),
    [foods, visibleFoodIds, pantryQuery, pantryGroup]
  );

  // matrix_id che hanno almeno un fattore di ritenzione con fonte
  // classificata internal_estimate (stessa regola di prima, calcolata una
  // volta invece che per ogni alimento a ogni disegno della pagina).
  const estimatedRetentionMatrices = useMemo(() => {
    const set = new Set<string>();
    for (const rf of retentionFactors) {
      if (rf.source_id && sourcesMap[rf.source_id]?.source_type === 'internal_estimate') set.add(rf.matrix_id);
    }
    return set;
  }, [retentionFactors, sourcesMap]);

  // Quanti alimenti per gruppo (sul tipo di dieta scelto, senza ricerca):
  // mostrati nei pulsanti dei gruppi.
  const pantryGroupCounts = useMemo(() => {
    const counts: Record<PantryGroup, number> = {
      all: 0, meat_fish: 0, egg_dairy: 0, fresh_fruit: 0, plant_non_fruit: 0, unclassified: 0,
    };
    for (const food of foods) {
      if (!visibleFoodIds.has(food.food_id)) continue;
      counts.all += 1;
      counts[foodGroupFromFlags(food)] += 1;
    }
    return counts;
  }, [foods, visibleFoodIds]);

  useEffect(() => {
    async function fetchAllData() {
      // Solo foods_raw con verification_status='verified' -- gli stessi 20
      // alimenti del Golden Set promossi in golden_set_promote_verified.sql.
      // Vedi nota storica in fondo al commento di intestazione: le
      // nutrient_values NON vengono filtrate per il proprio
      // verification_status (alcune righe sourced da letteratura restano
      // 'draft' non per sospetto, ma perché non ri-controllate oggi --
      // escluderle sovrastimerebbe l'assorbimento, un errore peggiore).
      // Lettura a pagine da 1000 (aggiunto 2026-10-23): Supabase tronca in
      // silenzio a 1000 righe per query, e gli alimenti verificati stanno
      // per superare quella soglia con la promozione dei lotti pipeline
      // (Regola 4: nessun troncamento silenzioso). Ordinamento stabile
      // (name_it, poi food_id) cosi' le pagine non si sovrappongono.
      const PAGE = 1000;
      const allFoods: FoodRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data: foodsData, error: foodsError } = await supabase
          .from('foods_raw')
          .select(
            `food_id, name_it, matrix_id, baseline_cooking_state, is_heme_iron, matrix_category_calcium,
           botanical_family, carotenoid_matrix_state, zinc_bioaccessibility_bucket,
           is_fortified_folate, diet_compat_vegetarian, diet_compat_vegan, diet_compat_fruitarian,
           nutrient_values ( nutrient_code, value, confidence_low, confidence_high, source_id, verification_status )`
          )
          .eq('verification_status', 'verified')
          .order('name_it')
          .order('food_id')
          .range(from, from + PAGE - 1);

        if (foodsError) {
          setError(`Errore nel caricare foods_raw da Supabase: ${foodsError.message}`);
          setLoading(false);
          return;
        }
        allFoods.push(...((foodsData ?? []) as unknown as FoodRow[]));
        if (!foodsData || foodsData.length < PAGE) break;
      }
      setFoods(allFoods);

      const { data: factorsData, error: factorsError } = await supabase
        .from('retention_factors')
        .select('matrix_id, cooking_method, nutrient, value, confidence_low, confidence_high, source_id');
      if (!factorsError && factorsData) {
        setRetentionFactors(factorsData as RetentionFactorRecord[]);
      }

      const { data: sourcesData, error: sourcesError } = await supabase
        .from('sources')
        .select('id, citation, url_or_doi, source_type');
      if (!sourcesError && sourcesData) {
        const map: Record<string, SourceRow> = {};
        for (const s of sourcesData as SourceRow[]) map[s.id] = s;
        setSourcesMap(map);
      }

      setLoading(false);
    }
    fetchAllData();
  }, []);

  if (loading) {
    return <div className="p-10 text-stone-500 font-sans">Sincronizzazione con Supabase in corso...</div>;
  }

  if (error) {
    return <div className="p-10 text-red-700 font-sans">{error}</div>;
  }

  // visibleFoodIds (alimenti ammessi per il tipo di dieta) e' calcolato piu'
  // in alto con useMemo, vedi commento li'.

  // Genera un piano con l'euristica generateDiet, sui soli alimenti
  // compatibili col tipo di dieta selezionato sopra (visibleFoodIds) --
  // mai sugli alimenti scansionati via barcode (dati stimati, non adatti
  // come candidati di un generatore algoritmico).
  function runDietGenerator() {
    const { targets, omittedNutrients } = buildDietNutrientTargets(dietGenSex, dietGenAge);
    const candidateFoods = foods
      .filter((food) => visibleFoodIds.has(food.food_id))
      .map(foodRowToFoodItem);
    const result = generateDiet(candidateFoods, targets, dietGenTargetKcal);
    setDietGenResult(result);
    setDietGenOmitted(omittedNutrients);
  }

  // Sostituisce il piatto corrente col piano generato -- azione esplicita
  // dell'utente (un bottone dedicato, mai automatico), coerente con
  // "genera un piano" come alternativa alla composizione manuale, non
  // un'aggiunta silenziosa a un piatto già in corso.
  function loadGeneratedDietIntoMeal() {
    if (!dietGenResult) return;
    setMealItems(
      dietGenResult.foods.map(({ food, grams }, index) => ({
        instanceId: `${food.id}-gen-${Date.now()}-${index}`,
        foodId: food.id,
        cookingMethod: 'raw',
        grams,
      }))
    );
    setDietGenResult(null);
  }

  const addToMeal = (foodId: string) => {
    // 100g di default: i valori in DB sono per 100g (convenzione USDA), quindi
    // 100g è la porzione che corrisponde esattamente al dato grezzo -- non è
    // una "porzione tipica" inventata, è il default che non altera nulla finché
    // l'utente non lo modifica (vedi scaleFoodItemToGrams in lib/engine/types.ts).
    setMealItems((prev) => [...prev, { instanceId: `${foodId}-${Date.now()}`, foodId, cookingMethod: 'raw', grams: 100 }]);
  };
  const removeFromMeal = (instanceId: string) => {
    setMealItems((prev) => prev.filter((item) => item.instanceId !== instanceId));
  };
  const updateCookingMethod = (instanceId: string, method: string) => {
    setMealItems((prev) =>
      prev.map((item) => (item.instanceId === instanceId ? { ...item, cookingMethod: method } : item))
    );
  };
  // Architettura difensiva: l'input del campo numerico può arrivare come
  // stringa vuota (utente che cancella per riscrivere) o testo non numerico.
  // Number("") è 0, non NaN -- gestito comunque correttamente da
  // scaleFoodItemToGrams (0g valido). Qualunque altro input non interpretabile
  // diventa NaN qui, e scaleFoodItemToGrams lo tratta come 0g, mai un valore
  // inventato o un crash silenzioso a valle nei motori.
  const updateGrams = (instanceId: string, rawValue: string) => {
    const grams = Number(rawValue);
    setMealItems((prev) =>
      prev.map((item) => (item.instanceId === instanceId ? { ...item, grams } : item))
    );
  };

  // --- Scanner barcode (Open Food Facts) ---------------------------------

  async function handleBarcodeDetected(barcode: string) {
    setScannerOpen(false);
    setScanStatus('loading');
    setScanErrorMsg(null);
    const result = await fetchOffProduct(barcode);
    if (!result.ok) {
      setScanStatus('error');
      setScanErrorMsg(
        result.error.kind === 'not_found'
          ? `Nessun prodotto trovato su Open Food Facts per il codice ${barcode}.`
          : `Errore nella ricerca del prodotto: ${result.error.message}`
      );
      return;
    }
    setPendingScan(buildApproximatedFood(result.product));
    setScanStatus('idle');
  }

  function confirmAddScannedFood() {
    if (!pendingScan) return;
    setMealItems((prev) => [
      ...prev,
      {
        instanceId: `${pendingScan.item.id}-${Date.now()}`,
        foodId: pendingScan.item.id,
        cookingMethod: 'raw',
        grams: 100,
        scannedFood: pendingScan,
      },
    ]);
    setPendingScan(null);
  }

  function cancelPendingScan() {
    setPendingScan(null);
  }

  // Metodi di cottura disponibili per una data matrice: SOLO quelli per cui
  // esiste davvero un fattore di ritenzione sourced in DB (+ 'raw', sempre
  // disponibile) -- non mostriamo un'opzione che non cambierebbe nulla,
  // facendo credere all'utente che il metodo sia stato "applicato" quando
  // in realtà non esiste un dato per quella matrice (vedi CookingTransformationEngine:
  // nessun fattore corrispondente -> alimento invariato, silenziosamente).
  function availableCookingMethods(matrixId: string): string[] {
    const methods = new Set<string>(['raw']);
    for (const rf of retentionFactors) {
      if (rf.matrix_id === matrixId) methods.add(rf.cooking_method);
    }
    return COOKING_METHOD_ORDER.filter((m) => methods.has(m));
  }

  const currentMealFoods: FoodItem[] = mealItems
    .map((item) => {
      // Alimenti da scanner barcode (Open Food Facts): il FoodItem è già
      // costruito (vedi confirmAddScannedFood), niente lookup in `foods`
      // (non ci sono, per design -- mai scritti nel DB) né trasformazione
      // di cottura (un prodotto confezionato è "com'è", non ha un fattore
      // di ritenzione sourced per nessuna matrice).
      if (item.scannedFood) {
        return scaleFoodItemToGrams(item.scannedFood.item, item.grams);
      }
      const dbFood = foods.find((f) => f.food_id === item.foodId);
      if (!dbFood) return null;
      const rawFoodItem = foodRowToFoodItem(dbFood);
      // Difensivo (vedi fix_baseline_cooking_state.sql): se il valore
      // salvato per questo alimento non è genuinamente crudo, ignoriamo
      // qualunque cookingMethod memorizzato e forziamo 'raw' -- che per
      // CookingTransformationEngine significa "nessuna trasformazione",
      // l'unico comportamento corretto quando il dato è già di uno stato
      // cotto specifico. La UI non offre più il selettore in questo caso
      // (vedi sotto), ma questo guard resta anche se in futuro cambiasse.
      const effectiveCookingMethod = dbFood.baseline_cooking_state === 'raw' ? item.cookingMethod : 'raw';
      const cookedFoodItem = cookingEngine.applyCookingTransformation(rawFoodItem, dbFood.matrix_id, effectiveCookingMethod, retentionFactors);
      // Scala DOPO la trasformazione di cottura: i fattori di ritenzione sono
      // percentuali (indipendenti dalla grammatura), quindi l'ordine è
      // matematicamente equivalente, ma logicamente più chiaro così --
      // "crudo per 100g" -> "cotto per 100g" -> "cotto per la porzione reale".
      return scaleFoodItemToGrams(cookedFoodItem, item.grams);
    })
    .filter((f): f is FoodItem => f !== null);

  const mealContext: Meal = { foods: currentMealFoods };

  // Campi senza dato per un alimento del Golden Set/pipeline (vedi
  // lib/engine/missingNutrients.ts), per la riga dell'alimento nel piatto.
  function mealMissing(food: FoodRow): NutrientFieldName[] {
    return computeMissingNutrients((food.nutrient_values ?? []).map((n) => n.nutrient_code));
  }

  // Vedi lib/openFoodFacts.ts: i prodotti scansionati entrano in
  // currentMealFoods con un profilo inibitori/promotori parzialmente
  // approssimato o assente (vedi ApproximatedFood.approximatedFields /
  // .unavailableFields). I motori sotto NON sanno nulla di questa
  // provenienza -- il loro verificationStatus riflette solo il rigore
  // del modello di assorbimento (es. derating zinco, categoria ossalati
  // per il calcio), non la qualità del dato alimentare in ingresso. Un
  // pasto con un prodotto scansionato può quindi mostrare "Verified" sul
  // badge anche se uno dei suoi input (es. fitati=0 perché non misurati
  // da Open Food Facts, non perché genuinamente assenti) è approssimato.
  // "Trasparenza": segnaliamo questo scollamento con un avviso dedicato
  // vicino ai badge, invece di toccare il motore per fargli conoscere
  // OFF (vedi PRD "Dati prodotti confezionati": mai unito al dataset
  // proprietario).
  const hasScannedItems = mealItems.some((item) => item.scannedFood !== undefined);

  const ironScore = nutritionEngine.calculateBioavailableIron(mealContext);
  const zincScore = nutritionEngine.calculateBioavailableZinc(mealContext);
  const calciumScore = nutritionEngine.calculateBioavailableCalcium(mealContext);
  const b12Score = nutritionEngine.calculateBioavailableB12(mealContext);
  const folateScore = nutritionEngine.calculateFolateDFE(mealContext);
  const vitaminAScore = nutritionEngine.calculateVitaminARAE(mealContext);
  const magnesiumScore = nutritionEngine.calculateMagnesium(mealContext);
  const copperScore = nutritionEngine.calculateCopper(mealContext);
  const seleniumScore = nutritionEngine.calculateSelenium(mealContext);
  const iodineScore = nutritionEngine.calculateIodine(mealContext);
  const vitaminKScore = nutritionEngine.calculateVitaminK(mealContext);
  const microbiotaScores = microbiotaEngine.calculateMicrobiotaImpactScore(mealContext);
  const energyScore = nutritionEngine.calculateEnergy(mealContext);
  const proteinScore = nutritionEngine.calculateProtein(mealContext);
  const carbsScore = nutritionEngine.calculateCarbohydrates(mealContext);
  const fatScore = nutritionEngine.calculateFat(mealContext);
  const fiberScore = nutritionEngine.calculateFiber(mealContext);

  const totalRawIron = currentMealFoods.reduce((acc, f) => acc + f.iron_mg, 0).toFixed(2);
  const totalRawZinc = currentMealFoods.reduce((acc, f) => acc + f.zinc_mg, 0).toFixed(2);
  const totalVitC = currentMealFoods.reduce((acc, f) => acc + f.vitamin_c_mg, 0).toFixed(2);
  const totalPhytates = currentMealFoods.reduce((acc, f) => acc + f.phytates_mg, 0).toFixed(2);

  // Lacune di dato nel pasto (decisione dell'utente 2026-10-22): un
  // nutriente senza dato in letteratura NON e' uno zero. I motori sopra
  // lavorano con 0 per quei campi (richiedono un numero); qui si decide
  // cosa MOSTRARE: "n.d." quando nessun alimento del pasto ha il dato,
  // avviso di possibile sottostima quando il dato manca solo per alcuni.
  const gapOf = (...fields: NutrientFieldName[]) => describeNutrientGap(currentMealFoods, fields);
  const ironGap = gapOf('iron_mg');
  const zincGap = gapOf('zinc_mg');
  const calciumGap = gapOf('calcium_mg');
  // Il modello del calcio (Weaver 2024) dipende anche da ossalati e fitati:
  // se un alimento che porta calcio non ha questi dati, il motore li conta
  // come 0 e l'assorbimento puo' risultare sovrastimato. Lo diciamo accanto
  // al risultato (lista degli alimenti coinvolti).
  const calciumInhibitorGap = describeNutrientGap(
    currentMealFoods.filter((f) => f.calcium_mg > 0),
    ['oxalates_mg', 'phytates_mg']
  );
  const vitCGap = gapOf('vitamin_c_mg');
  const phytatesGap = gapOf('phytates_mg');
  const macsGap = gapOf('macs_mg');
  const polyphenolsGap = gapOf('polyphenols_mg');
  const b12Gap = gapOf('vitamin_b12_mcg');
  const folateGap = gapOf('folate_mcg');
  const vitaminAGap = gapOf('beta_carotene_mcg', 'other_provitamin_a_carotenoids_mcg');
  const magnesiumGap = gapOf('magnesium_mg');
  const copperGap = gapOf('copper_mg');
  const seleniumGap = gapOf('selenium_mcg');
  const iodineGap = gapOf('iodine_mcg');
  const vitaminKGap = gapOf('vitamin_k_mcg');
  const energyGap = gapOf('energy_kcal');
  const proteinGap = gapOf('protein_g');
  const carbsGap = gapOf('carbohydrates_g');
  const fatGap = gapOf('fat_g');
  const fiberGap = gapOf('fiber_g');
  const missingSummary = summarizeMissingInMeal(currentMealFoods);
  const ND = 'n.d.';
  const ND_TITLE = 'Dato non disponibile in letteratura (o non ancora inserito): non significa che il nutriente valga zero.';

  return (
    <div className="min-h-screen bg-stone-50 text-stone-800 font-sans antialiased">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-stone-200">
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600 shrink-0" aria-hidden="true" />
            <h1 className="text-base font-semibold text-stone-900 truncate">Simulatore Bio-Nutrizionale</h1>
          </div>
          <a
            href="/admin/data-entry"
            className="shrink-0 text-xs font-medium text-stone-500 hover:text-emerald-700 transition-colors"
          >
            Pannello data-entry →
          </a>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-4 md:px-8 py-6 md:py-8">
        <p className="text-sm text-stone-500 max-w-3xl mb-6">
          Costruisci un piatto dalla dispensa e guarda quanto ferro, zinco e calcio assorbi davvero, tenendo conto di
          cottura e interazioni. Ogni numero ha una fonte: apri &quot;perché questo numero?&quot; su qualunque valore.
        </p>

        {foods.length === 0 && (
          <p className="text-sm text-stone-600 bg-white border border-stone-200 rounded-xl p-4 mb-6">
            Nessun alimento con verification_status=&apos;verified&apos; trovato. Hai eseguito golden_set_foods.sql e
            golden_set_promote_verified.sql su questo progetto Supabase?
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* COLONNA 1: Dispensa */}
          <section className="lg:col-span-3 lg:sticky lg:top-20 bg-white rounded-2xl border border-stone-200 shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-stone-900">Dispensa</h2>
              <button
                onClick={() => {
                  setScanErrorMsg(null);
                  setScannerOpen(true);
                }}
                className="text-xs font-medium text-stone-600 hover:text-emerald-700 border border-stone-200 hover:border-emerald-300 rounded-lg px-2.5 py-1.5 transition-colors"
                title="Scansiona un codice a barre (Open Food Facts)"
              >
                📷 Scansiona
              </button>
            </div>

            {/* Selettore tipo di dieta (docs/PRD.md §4.9) -- filtra solo cosa
                si può aggiungere da qui in avanti, vedi commento su
                dietType sopra. */}
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
              {([
                ['omnivore', 'Onnivora'],
                ['vegetarian', 'Vegetariana'],
                ['vegan', 'Vegana'],
                ['fruitarian', 'Fruttariana'],
              ] as [DietType, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setDietType(value);
                    setPantryVisibleCount(PANTRY_PAGE_SIZE);
                  }}
                  className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
                    dietType === value
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-white border-stone-200 text-stone-600 hover:border-stone-300'
                  }`}
                >
                  {label}
                </button>
              ))}
              <InfoTip term="dietType" />
            </div>
            {dietType !== 'omnivore' && visibleFoodIds.size === 0 && (
              <div className="bg-stone-50 text-stone-500 text-xs rounded-xl p-3 mb-3">
                Nessun alimento del Golden Set è ancora classificato come compatibile con questo tipo di dieta (o la classificazione non è ancora stata sincronizzata da questa sessione).
              </div>
            )}
            {scanStatus === 'loading' && (
              <div className="bg-amber-50 text-amber-800 text-xs rounded-xl p-3 mb-3">
                Ricerca del prodotto su Open Food Facts…
              </div>
            )}
            {scanErrorMsg && (
              <div className="bg-red-50 text-red-700 text-xs rounded-xl p-3 mb-3 flex justify-between items-start gap-2">
                <span>{scanErrorMsg}</span>
                <button onClick={() => setScanErrorMsg(null)} className="shrink-0 font-bold">✕</button>
              </div>
            )}

            {/* Ricerca per nome (senza accenti, parole in qualunque ordine) e
                filtro per gruppo alimentare -- lib/pantrySearch.ts. */}
            <input
              type="search"
              value={pantryQuery}
              onChange={(e) => {
                setPantryQuery(e.target.value);
                setPantryVisibleCount(PANTRY_PAGE_SIZE);
              }}
              placeholder="Cerca un alimento (es. salmone)"
              aria-label="Cerca un alimento nella dispensa"
              className="w-full text-sm bg-stone-50 border border-stone-200 rounded-xl px-3 py-2 mb-3 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
            <div className="flex flex-wrap gap-1.5 mb-3">
              {(['all', 'meat_fish', 'egg_dairy', 'fresh_fruit', 'plant_non_fruit', 'unclassified'] as PantryGroup[])
                .filter((g) => g !== 'unclassified' || pantryGroupCounts.unclassified > 0)
                .map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setPantryGroup(g);
                      setPantryVisibleCount(PANTRY_PAGE_SIZE);
                    }}
                    className={`text-[11px] font-medium px-2.5 py-1 rounded-full transition-colors ${
                      pantryGroup === g
                        ? 'bg-stone-800 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    {PANTRY_GROUP_LABELS_IT[g]} <span className="opacity-60">{pantryGroupCounts[g]}</span>
                  </button>
                ))}
            </div>
            <div className="text-[11px] text-stone-400 mb-2">
              {pantryResults.length === pantryGroupCounts.all
                ? `${pantryResults.length} alimenti`
                : `${pantryResults.length} alimenti trovati su ${pantryGroupCounts.all}`}
              {pantryResults.length > pantryVisibleCount && ` · ne mostro ${pantryVisibleCount}`}
            </div>
            {pantryResults.length === 0 && foods.length > 0 && (
              <div className="bg-stone-50 text-stone-500 text-xs rounded-xl p-3 mb-3">
                Nessun alimento corrisponde a questa ricerca. Prova con meno parole o scegli &quot;Tutti&quot;.
              </div>
            )}
            <div className="space-y-1.5 max-h-[60vh] lg:max-h-[calc(100vh-24rem)] overflow-y-auto -mr-1 pr-1">
              {pantryResults.slice(0, pantryVisibleCount).map((food) => {
                const hasDraft = (food.nutrient_values ?? []).some((n) => n.verification_status === 'draft');
                const pantryMissing = computeMissingNutrients((food.nutrient_values ?? []).map((n) => n.nutrient_code));
                // "Stima": almeno un fattore di ritenzione applicabile a questa
                // matrice (qualunque metodo di cottura, non solo quello
                // eventualmente selezionato ora) cita una fonte classificata
                // internal_estimate -- oggi solo DERIVED_FDC_RAW_COOKED_RATIO
                // (vedi docs/PRD.md §4.7). Questo e' il punto di integrazione
                // corretto per il badge "stima": il MetricRow in basso legge
                // result.sourceIds, che per i punteggi calcolati e' la lista
                // fissa delle fonti del MODELLO di assorbimento/punteggio
                // (es. HALLBERG_2000_SCANDJNUTR), non il source_id del singolo
                // retention_factor/nutrient_value usato -- quindi non si
                // illuminerebbe mai per questo caso reale. sourcesMap[id] puo'
                // non esistere ancora (riga 'sources' non sincronizzata): in
                // quel caso optional chaining restituisce undefined, trattato
                // come non-estimate, mai come se fosse certamente misurato.
                const hasEstimatedRetention = estimatedRetentionMatrices.has(food.matrix_id);
                return (
                  <div
                    key={food.food_id}
                    className="group flex justify-between items-center gap-2 rounded-xl border border-transparent hover:border-stone-200 hover:bg-stone-50 px-3 py-2 transition-colors"
                  >
                    <div className="min-w-0">
                      <h3 className="font-medium text-stone-800 text-sm leading-snug">{food.name_it}</h3>
                      <span className="text-[11px] text-stone-400 leading-snug block">
                        {food.botanical_family || 'Animale'}
                        {hasDraft && <span className="text-amber-600"> · contiene dati draft</span>}
                        {pantryMissing.length > 0 && (
                          <span
                            className="text-stone-500"
                            title={`Dati non disponibili in letteratura (o non ancora inseriti), non sono zero: ${pantryMissing.map((f) => NUTRIENT_LABELS_IT[f]).join(', ')}`}
                          >
                            {' '}· {pantryMissing.length} dati non disponibili
                          </span>
                        )}
                        {hasEstimatedRetention && (
                          <span className="text-amber-600" title="Il fattore di ritenzione da crudo a cotto per questo alimento e' stimato (derivato dal rapporto USDA crudo/cotto), non misurato da uno studio dedicato.">
                            {' '}· cottura stimata
                          </span>
                        )}
                      </span>
                    </div>
                    <button
                      onClick={() => addToMeal(food.food_id)}
                      aria-label={`Aggiungi ${food.name_it} al piatto`}
                      className="bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white hover:bg-emerald-700 h-8 w-8 rounded-full flex items-center justify-center text-lg leading-none transition-colors shrink-0"
                    >
                      +
                    </button>
                  </div>
                );
              })}
              {pantryResults.length > pantryVisibleCount && (
                <button
                  type="button"
                  onClick={() => setPantryVisibleCount((c) => c + PANTRY_PAGE_SIZE)}
                  className="w-full border border-stone-200 hover:bg-stone-50 text-stone-600 text-xs font-medium rounded-xl py-2.5 transition-colors"
                >
                  Mostra altri {Math.min(PANTRY_PAGE_SIZE, pantryResults.length - pantryVisibleCount)} (restano {pantryResults.length - pantryVisibleCount})
                </button>
              )}
            </div>
          </section>

          {/* COLONNA 2: Piatto + generatore di piano */}
          <section className="lg:col-span-5 space-y-6">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-stone-900">
                  Il tuo piatto
                  {mealItems.length > 0 && (
                    <span className="ml-2 text-xs font-medium text-stone-500 bg-stone-100 rounded-full px-2 py-0.5">
                      {mealItems.length}
                    </span>
                  )}
                </h2>
                {mealItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMealItems([])}
                    className="text-xs font-medium text-stone-500 hover:text-red-600 transition-colors"
                  >
                    Svuota piatto
                  </button>
                )}
              </div>
              {mealItems.length === 0 ? (
                <div className="bg-white p-10 rounded-2xl border border-dashed border-stone-300 text-center">
                  <div className="text-3xl mb-2" aria-hidden="true">🥣</div>
                  <p className="text-sm font-medium text-stone-700">Il piatto è vuoto</p>
                  <p className="text-xs text-stone-400 mt-1">
                    Aggiungi alimenti dalla dispensa per calcolare assorbimento e interazioni.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {mealItems.some((i) => i.scannedFood) && (
                    <div className="bg-white border border-stone-200 rounded-xl p-3 text-[11px] text-stone-500 flex flex-wrap gap-x-4 gap-y-1">
                      <span className="font-semibold text-stone-600">Legenda prodotti scansionati:</span>
                      <span><span className="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-1" />misurato (etichetta prodotto)</span>
                      <span><span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1" />stimato dalla categoria</span>
                      <span><span className="inline-block w-2 h-2 rounded-full bg-stone-300 mr-1" />non disponibile</span>
                    </div>
                  )}
                  {mealItems.map((item) => {
                    if (item.scannedFood) {
                      const sf = item.scannedFood;
                      return (
                        <div
                          key={item.instanceId}
                          className="bg-white p-4 rounded-2xl border border-amber-200 shadow-sm flex flex-col sm:flex-row justify-between items-start gap-4"
                        >
                          <div className="min-w-0">
                            <h3 className="font-semibold text-stone-900">{sf.productName}</h3>
                            {sf.brand && <span className="text-xs text-stone-400 block">{sf.brand}</span>}
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <span className="text-[10px] text-amber-700 uppercase tracking-wide font-semibold">
                                Prodotto confezionato — dati approssimativi
                              </span>
                              <a
                                href={sf.productUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[10px] text-stone-400 underline hover:text-stone-600"
                              >
                                © Open Food Facts contributors
                              </a>
                            </div>
                            <div className="flex items-center gap-1 mt-2">
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500"
                                title={`Misurati: ${sf.measuredFields.join(', ')}`}
                              />
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400"
                                title={`Stimati: ${sf.approximatedFields.join(', ')}`}
                              />
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-full bg-stone-300"
                                title={`Non disponibili: ${sf.unavailableFields.join(', ')}`}
                              />
                            </div>
                            <p className="text-[10px] text-stone-400 mt-1 leading-snug">
                              i valori di ferro/zinco/calcio entrano nel calcolo del pasto, ma il profilo fitati/ossalati/ferro-eme di questo prodotto è stimato o assente (vedi legenda) — il punteggio del pasto può essere meno accurato
                            </p>
                          </div>

                          <div className="flex items-end gap-3 w-full sm:w-auto shrink-0">
                            <div className="flex flex-col flex-grow sm:flex-grow-0">
                              <label className="text-[10px] font-semibold uppercase tracking-wide text-stone-500 mb-1 flex items-center gap-1">
                                Quantità (g)
                                <InfoTip term="quantity" />
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                value={item.grams}
                                onChange={(e) => updateGrams(item.instanceId, e.target.value)}
                                className="bg-stone-50 border border-stone-200 text-stone-800 text-sm rounded-lg px-3 py-2 w-24 tabular-nums focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                              />
                            </div>
                            <button
                              onClick={() => removeFromMeal(item.instanceId)}
                              className="text-stone-400 hover:text-red-600 hover:bg-red-50 h-9 w-9 rounded-lg flex items-center justify-center transition-colors"
                              title="Rimuovi dal piatto"
                              aria-label="Rimuovi dal piatto"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      );
                    }

                    const dbFood = foods.find((f) => f.food_id === item.foodId);
                    if (!dbFood) return null;
                    const hasRawBaseline = dbFood.baseline_cooking_state === 'raw';
                    const methods = availableCookingMethods(dbFood.matrix_id);

                    return (
                      <div
                        key={item.instanceId}
                        className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm flex flex-col sm:flex-row justify-between items-start gap-4"
                      >
                        <div className="min-w-0">
                          <h3 className="font-semibold text-stone-900 leading-snug">{dbFood.name_it}</h3>
                          <span className="text-[10px] text-stone-400 font-mono">{dbFood.matrix_id}</span>
                          {mealMissing(dbFood).length > 0 && (
                            <span
                              className="text-[11px] text-stone-500 block mt-1"
                              title={`Non disponibili (non sono zero): ${mealMissing(dbFood).map((f) => NUTRIENT_LABELS_IT[f]).join(', ')}`}
                            >
                              {mealMissing(dbFood).length} dati non disponibili in letteratura (non contati come zero)
                            </span>
                          )}
                        </div>

                        <div className="flex items-end gap-3 w-full sm:w-auto shrink-0">
                          <div className="flex flex-col flex-grow sm:flex-grow-0">
                            <label className="text-[10px] font-semibold uppercase tracking-wide text-stone-500 mb-1 flex items-center gap-1">
                              Quantità (g)
                              <InfoTip term="quantity" />
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={item.grams}
                              onChange={(e) => updateGrams(item.instanceId, e.target.value)}
                              className="bg-stone-50 border border-stone-200 text-stone-800 text-sm rounded-lg px-3 py-2 w-24 tabular-nums focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                            />
                            {/* I valori nutrienti sono per 100g (convenzione USDA, vedi
                                lib/engine/types.ts): questo campo scala linearmente ogni
                                calcolo a valle. 0 o negativo -> trattato come porzione
                                assente (0g), mai un valore inventato -- vedi scaleFoodItemToGrams. */}
                            {(!Number.isFinite(item.grams) || item.grams <= 0) && (
                              <span className="text-[10px] text-amber-700 mt-1 max-w-[7rem] leading-snug">
                                quantità non valida: trattata come 0g (porzione assente)
                              </span>
                            )}
                          </div>

                          <div className="flex flex-col flex-grow sm:flex-grow-0">
                            <label className="text-[10px] font-semibold uppercase tracking-wide text-stone-500 mb-1 flex items-center gap-1">
                              Cottura
                              <InfoTip term="cooking" />
                            </label>
                            {hasRawBaseline ? (
                              <>
                                <select
                                  value={item.cookingMethod}
                                  onChange={(e) => updateCookingMethod(item.instanceId, e.target.value)}
                                  className="bg-stone-50 border border-stone-200 text-stone-800 text-sm rounded-lg px-3 py-2 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 cursor-pointer"
                                >
                                  {methods.map((m) => (
                                    <option key={m} value={m}>
                                      {COOKING_METHOD_LABELS[m] ?? m}
                                    </option>
                                  ))}
                                </select>
                                {methods.length === 1 && (
                                  <span className="text-[10px] text-stone-400 mt-1 max-w-[9rem] leading-snug">
                                    nessun fattore di ritenzione sourced per questa matrice: solo crudo
                                  </span>
                                )}
                              </>
                            ) : (
                              // Il valore salvato per questo alimento è GIA' di uno stato
                              // cotto specifico (vedi fix_baseline_cooking_state.sql):
                              // nessun selettore, per non permettere di applicare un
                              // fattore di ritenzione due volte sullo stesso dato.
                              <>
                                <span className="bg-stone-100 text-stone-600 text-sm rounded-lg px-3 py-2">
                                  {baselineStateLabel(dbFood.baseline_cooking_state)}
                                </span>
                                <span className="text-[10px] text-stone-400 mt-1 max-w-[9rem] leading-snug">
                                  dato già di questa preparazione: nessun altro metodo disponibile
                                </span>
                              </>
                            )}
                          </div>

                          <button
                            onClick={() => removeFromMeal(item.instanceId)}
                            className="text-stone-400 hover:text-red-600 hover:bg-red-50 h-9 w-9 rounded-lg flex items-center justify-center transition-colors"
                            title="Rimuovi dal piatto"
                            aria-label="Rimuovi dal piatto"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* GENERA UN PIANO ALIMENTARE (2026-10-11, docs/PRD.md §4.9) --
                generateDiet + buildDietNutrientTargets, sui soli alimenti
                compatibili col tipo di dieta selezionato nella Dispensa.
                Euristica golosa dichiarata (non un ottimo LP/MILP garantito),
                opera SOLO su composizione grezza -- vedi i warning del motore,
                mostrati sempre, mai silenziati (Regola 6). Sezione richiudibile
                (aperta in automatico quando c'e' un piano generato). */}
            <details
              className="group bg-white rounded-2xl border border-stone-200 shadow-sm"
              open={dietGenResult !== null}
            >
              <summary className="cursor-pointer list-none flex items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="text-sm font-semibold text-stone-900">Genera un piano alimentare</h2>
                  <p className="text-xs text-stone-400 mt-0.5">
                    Proposta automatica sui {visibleFoodIds.size} alimenti compatibili con la dieta scelta
                  </p>
                </div>
                <span className="text-stone-400 text-xs transition-transform group-open:rotate-180" aria-hidden="true">▼</span>
              </summary>
              <div className="px-4 pb-4">
                <p className="text-xs text-stone-400 mb-4">
                  Euristica &quot;weakest-link first&quot;: non è un ottimo globale garantito (nessun solver LP/MILP,
                  vedi commento di testa a lib/engine/dietGenerator.ts). Età e sesso servono solo ai target di
                  micronutrienti LARN/EFSA, non calcolano il fabbisogno energetico — quello lo imposti tu.
                </p>
                <div className="flex flex-wrap items-end gap-3 mb-4">
                  <label className="text-xs font-medium text-stone-500">
                    Età
                    <input
                      type="number"
                      min={0}
                      value={dietGenAge}
                      onChange={(e) => setDietGenAge(Number(e.target.value))}
                      className="block w-20 mt-1 px-2.5 py-2 rounded-lg border border-stone-200 bg-stone-50 text-sm text-stone-800 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    />
                  </label>
                  <label className="text-xs font-medium text-stone-500">
                    Sesso
                    <select
                      value={dietGenSex}
                      onChange={(e) => setDietGenSex(e.target.value as Sex)}
                      className="block w-28 mt-1 px-2.5 py-2 rounded-lg border border-stone-200 bg-stone-50 text-sm text-stone-800 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    >
                      <option value="female">Donna</option>
                      <option value="male">Uomo</option>
                    </select>
                  </label>
                  <label className="text-xs font-medium text-stone-500">
                    Target energetico
                    <input
                      type="number"
                      min={0}
                      value={dietGenTargetKcal}
                      onChange={(e) => setDietGenTargetKcal(Number(e.target.value))}
                      className="block w-28 mt-1 px-2.5 py-2 rounded-lg border border-stone-200 bg-stone-50 text-sm text-stone-800 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    />
                    <span className="block text-[10px] text-stone-400 mt-0.5">kcal/giorno, input diretto</span>
                  </label>
                  <button
                    type="button"
                    onClick={runDietGenerator}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
                  >
                    Genera
                  </button>
                </div>

                {dietGenResult && (
                  <div className="border-t border-stone-100 pt-4">
                    {dietGenResult.warnings.length > 0 && (
                      <div className="bg-amber-50 text-amber-800 text-xs rounded-xl p-3 mb-4 space-y-1">
                        {dietGenResult.warnings.map((w, i) => (
                          <div key={i}>⚠ {w}</div>
                        ))}
                      </div>
                    )}
                    {dietGenOmitted.length > 0 && (
                      <div className="bg-stone-50 text-stone-500 text-xs rounded-xl p-3 mb-4">
                        <span className="font-semibold text-stone-600">Nutrienti non ancora inclusi in questo piano</span>{' '}
                        (richiederebbero i valori bioavailability-adjusted dei motori esistenti, non ancora integrati
                        in generateDiet — gap dichiarato, docs/PRD.md §4.9):{' '}
                        {dietGenOmitted.map((o) => TARGET_NUTRIENT_KEY_LABELS[o.nutrientKey] ?? o.nutrientKey).join(', ')}.
                      </div>
                    )}

                    {dietGenResult.foods.length === 0 ? (
                      <p className="text-stone-400 text-sm">Nessun piano generato — vedi i warning sopra.</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                          <span className="text-sm font-semibold text-stone-800">
                            MAR <InfoTip term="mar" />: {(dietGenResult.mar * 100).toFixed(0)}%{' '}
                            <span className="font-normal text-stone-400 text-xs">(media dei NAR sui nutrienti target inclusi)</span>
                          </span>
                          <button
                            type="button"
                            onClick={loadGeneratedDietIntoMeal}
                            className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium px-3 py-2 rounded-lg transition-colors"
                          >
                            Sostituisci il piatto con questo piano
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                          {dietGenResult.foods.map(({ food, grams }) => (
                            <div key={food.id} className="flex justify-between gap-2 bg-stone-50 rounded-lg px-3 py-2 text-sm">
                              <span className="text-stone-600">{food.name}</span>
                              <span className="font-medium text-stone-800 tabular-nums">{grams}g</span>
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {(Object.entries(dietGenResult.narByNutrient) as [string, number][]).map(([code, nar]) => (
                            <div key={code} className="bg-stone-50 rounded-lg p-2 text-center">
                              <span className="text-[10px] text-stone-500 block">
                                {DIET_TARGET_NUTRIENT_LABELS[code] ?? code}
                              </span>
                              <span className="text-sm font-semibold text-stone-800 tabular-nums">{(nar * 100).toFixed(0)}%</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </details>
          </section>

          {/* COLONNA 3: Risultati del pasto (sempre visibili accanto al piatto) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto space-y-4">
            <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-4 space-y-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-stone-900">Risultati del pasto</h2>
                {mealItems.length === 0 && (
                  <span className="text-[11px] text-stone-400">aggiungi alimenti al piatto</span>
                )}
              </div>

              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-stone-400 mb-2 flex items-center gap-1.5">
                  Assorbimento reale
                  <InfoTip term="realAbsorption" />
                  <InfoTip term="verifiedDraft" />
                </h3>
                {hasScannedItems && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg p-2 mb-2 leading-snug">
                    ⚠️ Il pasto contiene un prodotto scansionato (vedi legenda accanto al piatto): il badge
                    Verified/Draft riguarda solo il modello di assorbimento, non la qualità del dato del prodotto —
                    i punteggi possono quindi essere meno accurati di quanto indicato.
                  </p>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <ResultTile label="Ferro" info="iron" sub="Eq.2 H&H" status={ironScore.verificationStatus}>
                    {ironGap.unavailable ? (
                      <span title={ND_TITLE}>{ND}</span>
                    ) : (
                      <>
                        {ironScore.value}
                        <span className="block text-[11px] font-normal text-stone-400">/ {totalRawIron} mg</span>
                      </>
                    )}
                  </ResultTile>
                  <ResultTile label="Zinco" info="zinc" sub="Miller '07" status={zincScore.verificationStatus}>
                    {zincGap.unavailable ? (
                      <span title={ND_TITLE}>{ND}</span>
                    ) : (
                      <>
                        {zincScore.value}
                        <span className="block text-[11px] font-normal text-stone-400">/ {totalRawZinc} mg</span>
                      </>
                    )}
                  </ResultTile>
                  <ResultTile label="Calcio" info="calcium" sub="Weaver '24" status={calciumScore.verificationStatus}>
                    {calciumGap.unavailable ? (
                      <span title={ND_TITLE}>{ND}</span>
                    ) : (
                      <>
                        {calciumScore.value}
                        <span className="block text-[11px] font-normal text-stone-400">mg</span>
                      </>
                    )}
                  </ResultTile>
                </div>
                {!calciumGap.unavailable && calciumInhibitorGap.foodsWithGap.length > 0 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg p-2 mt-2 leading-snug">
                    Calcio: ossalati o fitati non disponibili per {calciumInhibitorGap.foodsWithGap.join(', ')}. Il
                    modello li conta come 0, quindi il calcio assorbito può essere sovrastimato.
                  </p>
                )}
              </div>

              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-stone-400 mb-2 flex items-center gap-1.5">
                  Asse microbiota
                  <InfoTip term="microbiotaAxis" />
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <ResultTile label="MACs" info="macs" valueClass="text-emerald-700">
                    {macsGap.unavailable ? (
                      <span title={ND_TITLE}>{ND}</span>
                    ) : (
                      <>
                        {microbiotaScores.macsScore.value}
                        <span className="text-[11px] font-normal text-stone-400"> /100</span>
                      </>
                    )}
                  </ResultTile>
                  <ResultTile label="Polifenoli" info="polyphenols" valueClass="text-violet-700">
                    {polyphenolsGap.unavailable ? (
                      <span title={ND_TITLE}>{ND}</span>
                    ) : (
                      <>
                        {microbiotaScores.polyphenolsScore.value}
                        <span className="text-[11px] font-normal text-stone-400"> /100</span>
                      </>
                    )}
                  </ResultTile>
                </div>
              </div>

              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-stone-400 mb-2 flex items-center gap-1.5">
                  Ambiente chimico
                  <InfoTip term="chemEnv" />
                </h3>
                <div className="rounded-xl border border-stone-100 bg-stone-50 px-3 py-2 space-y-1.5">
                  <div className="flex justify-between text-sm">
                    <span className="text-stone-500 flex items-center gap-1.5">Vit. C (promotore) <InfoTip term="vitaminC" /></span>
                    <strong className="font-semibold text-stone-800 tabular-nums" title={vitCGap.unavailable ? ND_TITLE : undefined}>{vitCGap.unavailable ? ND : `${totalVitC} mg`}</strong>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-stone-500 flex items-center gap-1.5">Fitati (inibitore) <InfoTip term="phytates" /></span>
                    <strong className="font-semibold text-stone-800 tabular-nums" title={phytatesGap.unavailable ? ND_TITLE : undefined}>{phytatesGap.unavailable ? ND : `${totalPhytates} mg`}</strong>
                  </div>
                </div>
              </div>

              {/* Macronutrienti (Pasto Totale) -- richiesta esplicita dell'utente
                  (2026-10-10: "non abbiamo da nessuna parte i macro"). Composizione
                  grezza USDA FDC, nessun modello di digeribilità -- vedi
                  MetricRow nel dettaglio completo sotto per fonte/evidenza per
                  ciascun valore. */}
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-stone-400 mb-2 flex items-center gap-1.5">
                  Macronutrienti · composizione grezza
                  <InfoTip term="nd" />
                </h3>
                <div className="grid grid-cols-5 gap-1.5">
                  {([
                    ['Energia', 'kcal', energyGap, energyScore, 'energy'],
                    ['Proteine', 'g', proteinGap, proteinScore, 'protein'],
                    ['Carbo', 'g', carbsGap, carbsScore, 'carbs'],
                    ['Grassi', 'g', fatGap, fatScore, 'fat'],
                    ['Fibra', 'g', fiberGap, fiberScore, 'fiber'],
                  ] as [string, string, NutrientGap, SourcedValue, GlossaryKey][]).map(([label, unit, gap, score, term]) => (
                    <div key={label} className="bg-stone-50 border border-stone-100 rounded-lg py-2 px-1 text-center">
                      <span className="text-[10px] text-stone-500 flex items-center justify-center gap-0.5">
                        {label}
                        <InfoTip term={term} />
                      </span>
                      <strong className="text-sm font-semibold text-stone-800 tabular-nums" title={gap.unavailable ? ND_TITLE : undefined}>
                        {gap.unavailable ? ND : score.value}
                      </strong>
                      <span className="text-[10px] text-stone-400 block">{unit}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Dettaglio completo: B12/folati/vitamina A/Mg/Cu/Se/I/vitK -- stessa
                  copertura della vecchia pagina a card, ora sul pasto totale.
                  Collassato di default per non affollare, ma sempre a un
                  click: "zero dati inventati" vale anche come "zero dati nascosti". */}
              <div className="border-t border-stone-100 pt-3">
                <button
                  type="button"
                  onClick={() => setShowFullBreakdown((o) => !o)}
                  className="text-xs font-medium text-emerald-700 hover:text-emerald-800 text-left"
                >
                  {showFullBreakdown ? '▲ Nascondi' : '▼ Mostra'} dettaglio completo (B12, folati, vitamina A, Mg, Cu,
                  Se, I, vit. K) — con fonti
                </button>
                {showFullBreakdown && (
                  <div className="mt-3">
                    <MetricRow term="b12" label="Vitamina B12 assorbita" unit="µg" result={b12Score} sourcesMap={sourcesMap} gap={b12Gap} />
                    <MetricRow term="folate" label="Folati (DFE)" unit="µg" result={folateScore} sourcesMap={sourcesMap} gap={folateGap} />
                    <MetricRow term="vitaminA" label="Vitamina A (RE)" unit="µg" result={vitaminAScore} sourcesMap={sourcesMap} gap={vitaminAGap} />
                    <MetricRow term="magnesium" label="Magnesio" unit="mg" result={magnesiumScore} sourcesMap={sourcesMap} gap={magnesiumGap} />
                    <MetricRow term="copper" label="Rame" unit="mg" result={copperScore} sourcesMap={sourcesMap} gap={copperGap} />
                    <MetricRow term="selenium" label="Selenio" unit="µg" result={seleniumScore} sourcesMap={sourcesMap} gap={seleniumGap} />
                    <MetricRow term="iodine" label="Iodio" unit="µg" result={iodineScore} sourcesMap={sourcesMap} gap={iodineGap} />
                    <MetricRow term="vitaminK" label="Vitamina K" unit="µg" result={vitaminKScore} sourcesMap={sourcesMap} gap={vitaminKGap} />
                    <MetricRow term="energy" label="Energia" unit="kcal" result={energyScore} sourcesMap={sourcesMap} gap={energyGap} />
                    <MetricRow term="protein" label="Proteine" unit="g" result={proteinScore} sourcesMap={sourcesMap} gap={proteinGap} />
                    <MetricRow term="carbs" label="Carboidrati" unit="g" result={carbsScore} sourcesMap={sourcesMap} gap={carbsGap} />
                    <MetricRow term="fat" label="Grassi" unit="g" result={fatScore} sourcesMap={sourcesMap} gap={fatGap} />
                    <MetricRow term="fiber" label="Fibra" unit="g" result={fiberScore} sourcesMap={sourcesMap} gap={fiberGap} />
                  </div>
                )}
              </div>
            </div>

            {/* DATI NON DISPONIBILI NEL PASTO (2026-10-23, decisione dell'utente):
                un nutriente senza dato in letteratura non e' uno zero. Elenca,
                per ogni nutriente con lacune, quali alimenti del piatto non
                hanno il dato. Mostrato solo se c'e' almeno una lacuna. */}
            {missingSummary.length > 0 && (
              <details className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-sm text-amber-900">
                <summary className="cursor-pointer font-medium">
                  Dati non disponibili in questo piatto ({missingSummary.length} nutrienti) — non significano &quot;zero&quot;
                </summary>
                <p className="text-xs mt-2 mb-2">
                  Per i nutrienti qui sotto la letteratura consultata non riporta un valore per almeno uno degli alimenti
                  scelti. L&apos;app non lo conta come zero misurato: dove i valori sopra mostrano &quot;n.d.&quot; nessun
                  alimento ha il dato; dove il dato manca solo per alcuni alimenti il totale potrebbe essere sottostimato.
                </p>
                <ul className="text-xs space-y-1 list-disc list-inside">
                  {missingSummary.map((m) => (
                    <li key={m.field}>
                      <strong>{m.label}</strong>
                      {m.allFoodsMissing ? ' (nessun alimento del piatto)' : ''}: {m.foodNames.join(', ')}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </aside>
        </div>
      </main>

      {scannerOpen && (
        <BarcodeScanner
          onScan={handleBarcodeDetected}
          onClose={() => setScannerOpen(false)}
          onError={(msg) => {
            setScanStatus('error');
            setScanErrorMsg(msg);
          }}
        />
      )}

      {pendingScan && (
        <div className="fixed inset-0 bg-stone-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl">
            <h3 className="font-semibold text-stone-900 text-lg">{pendingScan.productName}</h3>
            {pendingScan.brand && <span className="text-sm text-stone-400 block mb-2">{pendingScan.brand}</span>}
            <p className="text-xs text-amber-800 bg-amber-50 rounded-xl p-3 my-3">
              Prodotto confezionato da Open Food Facts: i macronutrienti sono quelli dichiarati in etichetta
              (non verificati da Claude come il Golden Set). Ferro/zinco/calcio/ecc. ENTRANO nel calcolo di
              biodisponibilità del pasto, ma {pendingScan.approximatedFields.length} campi di questo prodotto
              (es. se il ferro è eme, categoria ossalati) sono <strong>stimati</strong> dalla categoria del
              prodotto, non misurati, e {pendingScan.unavailableFields.length} campi non sono disponibili per
              un prodotto confezionato generico (es. fitati, ossalati, MACs) — restano a zero. Il punteggio di
              biodisponibilità del pasto può quindi risultare più o meno accurato di quanto sembri.
            </p>
            <a
              href={pendingScan.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] text-stone-400 underline hover:text-stone-600"
            >
              © Open Food Facts contributors — vedi scheda prodotto
            </a>
            <div className="flex justify-end gap-3 mt-5">
              <button
                onClick={cancelPendingScan}
                className="px-4 py-2 rounded-lg text-stone-500 hover:bg-stone-100 font-medium text-sm transition-colors"
              >
                Annulla
              </button>
              <button
                onClick={confirmAddScannedFood}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium text-sm transition-colors"
              >
                Aggiungi al piatto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
