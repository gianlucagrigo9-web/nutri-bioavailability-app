// lib/engine/computationalNutritionEngine.ts
//
// Rispetto alla versione precedente, tre correzioni sostanziali:
//
// 1. FERRO: la base non-eme passa dal 5% flat (inventato) al 22.1% di
//    riferimento misurato da Hallberg (N=310, SD 0.18) su panini di farina
//    bianca fermentata priva di fitati, a uno stato marziale standardizzato
//    (assorbimento della dose di riferimento = 40%). L'interazione vitamina
//    C x fitati usa ora la vera Equazione 2 del paper (non una curva a
//    saturazione inventata). Fonte: Hallberg L. "New tools in studies on
//    iron nutrition". Scand J Nutr 2000;44:150-154 (che corregge un errore
//    tipografico dell'originale: Hallberg L, Hulthen L. Am J Clin Nutr
//    2000;71:1147-60).
// 2. ZINCO: la fascia di confidenza non è più null ne un numero inventato:
//    è calcolata facendo variare AMAX nel suo vero intervallo di confidenza
//    al 95% pubblicato (0.034-0.23 mmol/d), tenendo KR/KP al valore
//    centrale. E' una propagazione semplificata (un solo parametro), non
//    la propagazione completa dei tre parametri — lo dichiariamo.
// 3. CALCIO (aggiornato 2026-12-05): dal modello a 3 categorie di Heaney &
//    Weaver (valori fissi 5% / 32% / 40.9%) all'algoritmo continuo di
//    Weaver et al. 2024 (J Nutr 154:921-927), che usa carico di calcio,
//    ossalato e fitato. Vedi il commento di calculateBioavailableCalcium.
//
// Limitazioni dichiarate (non implementate, per onestà invece che finzione):
// - Il modello di Hallberg prevede 8 fattori (vit C, carne, fitati,
//   polifenoli, calcio, soia, alcol, uova). Qui ne sono implementati 3
//   (vit C, fitati, polifenoli); il termine polifenoli resta una stima
//   euristica non verificata contro l'equazione originale di Hallberg per
//   i polifenoli (che non abbiamo ancora recuperato in forma completa).
// - Il fattore carne (MFP) non è implementato: un pasto con carne e ferro
//   non-eme viene sottostimato rispetto alla realtà.

import { SourcedValue, Meal, DailyDiet, FoodItem, NutrientFieldName, isDailyDiet, flattenFoods, createZeroValue, mergeSourceIds } from "./types";

export class ComputationalNutritionEngine {

  // --- ZINCO (Miller, Krebs & Hambidge, J Nutr 2007;137(1):135-141, DOI 10.1093/jn/137.1.135) ---
  //
  // Terzo strato aggiunto il 2026-10-09 (decisione esplicita dell'utente):
  // bioaccessibilità post-cottura per i cavoletti di Bruxelles, da Doniec
  // et al. 2022 (Molecules 27(6):1861, Tabella 5, digestione in vitro
  // simulata): crudo 17.02%, bollito 6.57%, vapore 6.83% dello zinco
  // totale è "dializzabile" (chimicamente disponibile).
  //
  // SCOPO: ESCLUSIVAMENTE cavoletti di Bruxelles (vedi zinc_bioaccessibility_
  // bucket in types.ts) -- il paper stesso non generalizza ad altre
  // crucifere, anzi nota differenze di specie come possibile causa di
  // discrepanze con altri studi. Nessuna estensione a "crucifere" in generale.
  //
  // PERCHÉ APPLICATO DOPO L'EQUAZIONE DI MILLER, NON PRIMA: la bioaccessibilità
  // in vitro e il modello di Miller (calibrato su dati di assorbimento IN
  // VIVO, usando come input il contenuto totale di zinco dietetico come
  // normalmente misurato, non una frazione "pre-filtrata" per bioaccessibilità)
  // sono due paradigmi di misura diversi. Dare in input a Miller una massa
  // già scontata per bioaccessibilità rischierebbe di applicare due volte
  // lo stesso tipo di sconto (il modello di Miller include già, nella sua
  // costante AMAX fittata su dati reali, qualunque bioaccessibilità media
  // fosse presente nei 21 studi usati per calibrarlo). Trattiamo quindi la
  // bioaccessibilità dei cavoletti come una correzione EMPIRICA AGGIUNTIVA,
  // separata e dichiarata, applicata in proporzione alla quota di zinco che
  // i cavoletti rappresentano sul totale del pasto/giornata -- non dentro
  // l'equazione di Miller.
  //
  // Limite dichiarato: l'allocazione proporzionale (quanto dell'assorbito
  // aggregato "appartiene" ai cavoletti) è una nostra semplificazione, non
  // una misura — ragionevole perché Miller non scompone per alimento, ma va
  // detto. evidenceLevel scende quando questa correzione si applica
  // (eredita il livello più debole tra le evidenze coinvolte, come da
  // docs/PRD.md §6).
  public calculateBioavailableZinc(context: Meal | DailyDiet): SourcedValue {
    const foods = flattenFoods(context);
    const daily = isDailyDiet(context);

    let totalZincMg = 0;
    let totalPhytatesMg = 0;
    let boiledSproutsZincMg = 0;
    let steamedSproutsZincMg = 0;
    foods.forEach(f => {
      totalZincMg += f.zinc_mg;
      totalPhytatesMg += f.phytates_mg;
      if (f.zinc_bioaccessibility_bucket === "brussels_sprouts_boiled") boiledSproutsZincMg += f.zinc_mg;
      if (f.zinc_bioaccessibility_bucket === "brussels_sprouts_steamed") steamedSproutsZincMg += f.zinc_mg;
    });

    if (totalZincMg === 0) return { ...createZeroValue(["MILLER_2007_JNUTR"]), bioavailabilityAdjusted: true };

    const TDZ = totalZincMg / 65.38;   // mmol/d (o per pasto, vedi nota sotto)
    const TDP = totalPhytatesMg / 660.04;
    const KR = 0.10;
    const KP = 1.2;

    const faz = (amax: number, tdz: number, tdp: number): number => {
      const term1 = amax + tdz + KR * (1 + tdp / KP);
      const discriminant = Math.pow(term1, 2) - 4 * amax * tdz;
      return 0.5 * (term1 - Math.sqrt(Math.max(0, discriminant)));
    };

    const AMAX_CENTRAL = 0.13;
    const AMAX_CI95_LOW = 0.034;
    const AMAX_CI95_HIGH = 0.23;

    const taz = faz(AMAX_CENTRAL, TDZ, TDP) * 65.38;
    const tazLow = faz(AMAX_CI95_LOW, TDZ, TDP) * 65.38;
    const tazHigh = faz(AMAX_CI95_HIGH, TDZ, TDP) * 65.38;

    // Bioaccessibilità cavoletti: media pesata fra la quota "normale" (1.0,
    // nessuno sconto aggiuntivo) e la quota cavoletti (rapporto cotto/crudo
    // misurato da Doniec), proporzionale alla composizione del pasto.
    const BIOACCESS_RAW = 17.02;
    const BIOACCESS_BOILED = 6.57;
    const BIOACCESS_STEAMED = 6.83;
    const boiledShare = boiledSproutsZincMg / totalZincMg;
    const steamedShare = steamedSproutsZincMg / totalZincMg;
    const normalShare = 1 - boiledShare - steamedShare;
    const effectiveRetainedFraction =
      normalShare * 1.0 +
      boiledShare * (BIOACCESS_BOILED / BIOACCESS_RAW) +
      steamedShare * (BIOACCESS_STEAMED / BIOACCESS_RAW);
    const usedBioaccessibilityDerating = boiledShare > 0 || steamedShare > 0;

    const finalValue = taz * effectiveRetainedFraction;
    const finalLow = Math.min(tazLow, tazHigh) * effectiveRetainedFraction;
    const finalHigh = Math.max(tazLow, tazHigh) * effectiveRetainedFraction;

    // Il modello di Miller è validato SOLO sul totale giornaliero (TDZ/TDP
    // = mmol/die). Applicato a un singolo pasto è un'estrapolazione fuori
    // dal dominio di validazione: evidenceLevel piu basso, draft.
    return {
      value: +finalValue.toFixed(2),
      confidenceLow: +finalLow.toFixed(2),
      confidenceHigh: +finalHigh.toFixed(2),
      // eredita il livello più debole tra le evidenze coinvolte (docs/PRD.md §6):
      // la correzione di bioaccessibilità (studio singolo, n=3, in vitro) è
      // più debole sia del Miller giornaliero (1) che di quello per pasto (2).
      evidenceLevel: usedBioaccessibilityDerating ? 3 : (daily ? 1 : 2),
      sourceIds: mergeSourceIds(
        usedBioaccessibilityDerating
          ? ["MILLER_2007_JNUTR", "DONIEC_2022_MOLECULES"]
          : ["MILLER_2007_JNUTR"],
        foods,
        ["zinc_mg", "phytates_mg"]
      ),
      verificationStatus: usedBioaccessibilityDerating ? "draft" : (daily ? "verified" : "draft"),
      bioavailabilityAdjusted: true // vedi docs/PRD.md §4.0: equazione di Miller 2007 realmente applicata
    };
  }

  // --- CALCIO (Weaver, Wastney, Fletcher, Lividini 2024, J Nutr 154(3):921-927, DOI 10.1016/j.tjnut.2023.12.005) ---
  //
  // Sostituisce (2026-12-05, decisione dell'utente) il vecchio modello a 3
  // categorie di Heaney & Weaver (5% / 32% / 40.9% fissi per categoria). Il
  // modello di Weaver 2024 e' continuo: stima la frazione di calcio assorbita
  // da 496 osservazioni con traccianti isotopici, normalizzate al latte come
  // riferimento (per annullare le differenze fisiologiche dei soggetti), in
  // funzione del carico di calcio e dei carichi di ossalato e fitato.
  //
  //   frazione = 0.889 - 0.0964 * ln(Ca) - 1.000 * ossalato - 0.060 * fitato
  //
  // con Ca in mg e ossalato/fitato in GRAMMI (Equazione 2 del paper). Il
  // calcio assorbito e' frazione x carico di calcio. Gli errori riportati
  // dal paper sui due coefficienti inibitori sono +/- 0.115 (ossalato) e
  // +/- 0.019 (fitato): li usiamo per la fascia di confidenza. Quella fascia
  // contiene SOLO l'incertezza dei due coefficienti, non l'errore residuo del
  // modello ne' l'incertezza sui dati d'ingresso: va letta come minima.
  //
  // IL CARICO E' PER PASTO: il modello descrive un singolo pasto/assunzione
  // (il carico di calcio entra con un logaritmo, quindi due pasti da 100 mg
  // NON equivalgono a uno da 200 mg). Con un DailyDiet la funzione calcola
  // quindi ogni pasto separatamente e somma il calcio assorbito.
  //
  // Scelte nostre, non del paper (dichiarate):
  // - la frazione e' limitata all'intervallo [0, 1]: a carichi di ossalato
  //   alti (es. spinaci) la formula lineare darebbe valori negativi, che
  //   fisicamente non esistono; a carichi di calcio minuscoli il termine
  //   logaritmico darebbe oltre il 100%. Non e' un'estrapolazione validata.
  // - nessuna distinzione tra tipi di inibitori oltre ossalato e fitato
  //   (come nel paper): altri fattori (vitamina D, fibra, lattosio, sali di
  //   calcio fortificanti) non sono modellati.
  // - ossalati/fitati MANCANTI nei dati valgono 0 nel calcolo (i motori
  //   vogliono un numero): in quel caso il calcio assorbito puo' essere
  //   SOVRASTIMATO. Il badge resta "draft" finche' un alimento con calcio ha
  //   ossalati o fitati non disponibili; la UI elenca quali (vedi
  //   missingNutrients.ts).
  // - il vecchio campo matrix_category_calcium non entra piu' nel calcolo
  //   (resta nei dati: serve alla gestione dati e a eventuali confronti).
  public calculateBioavailableCalcium(context: Meal | DailyDiet): SourcedValue {
    const MODEL_SOURCE_IDS = ["WEAVER_2024_JNUTR"];
    const INTERCEPT = 0.889;
    const LN_CA_SLOPE = 0.0964;
    const OXALATE_COEF = 1.000;
    const OXALATE_COEF_ERR = 0.115;
    const PHYTATE_COEF = 0.060;
    const PHYTATE_COEF_ERR = 0.019;

    const fraction = (caMg: number, oxalateG: number, phytateG: number, oxCoef: number, phCoef: number): number =>
      Math.min(1, Math.max(0, INTERCEPT - LN_CA_SLOPE * Math.log(caMg) - oxCoef * oxalateG - phCoef * phytateG));

    const meals: Meal[] = isDailyDiet(context) ? context.meals : [context];
    const allFoods = flattenFoods(context);

    let totalCalciumMg = 0;
    let absorbedMg = 0;
    let absorbedLowMg = 0;
    let absorbedHighMg = 0;

    for (const meal of meals) {
      let caMg = 0;
      let oxalateG = 0;
      let phytateG = 0;
      for (const f of meal.foods) {
        caMg += f.calcium_mg;
        oxalateG += f.oxalates_mg / 1000;
        phytateG += f.phytates_mg / 1000;
      }
      if (!(caMg > 0)) continue;
      totalCalciumMg += caMg;
      absorbedMg += caMg * fraction(caMg, oxalateG, phytateG, OXALATE_COEF, PHYTATE_COEF);
      // Piu' inibizione = meno assorbimento: la fascia bassa usa i coefficienti
      // alti, quella alta i coefficienti bassi.
      absorbedLowMg += caMg * fraction(caMg, oxalateG, phytateG, OXALATE_COEF + OXALATE_COEF_ERR, PHYTATE_COEF + PHYTATE_COEF_ERR);
      absorbedHighMg += caMg * fraction(caMg, oxalateG, phytateG, OXALATE_COEF - OXALATE_COEF_ERR, PHYTATE_COEF - PHYTATE_COEF_ERR);
    }

    if (totalCalciumMg === 0) {
      return { ...createZeroValue(MODEL_SOURCE_IDS), bioavailabilityAdjusted: true };
    }

    // "verified" solo se ogni alimento con calcio ha ossalati e fitati noti
    // (anche se pari a zero in letteratura). missingNutrients assente (es.
    // prodotti scansionati, test) = nessuna lacuna dichiarata.
    const inhibitorDataGap = allFoods.some(
      f => f.calcium_mg > 0 && ((f.missingNutrients ?? []).includes("oxalates_mg") || (f.missingNutrients ?? []).includes("phytates_mg"))
    );

    return {
      value: +absorbedMg.toFixed(2),
      confidenceLow: +absorbedLowMg.toFixed(2),
      confidenceHigh: +absorbedHighMg.toFixed(2),
      evidenceLevel: 2, // regressione su 496 osservazioni da studi isotopici (come le meta-regressioni di zinco e ferro)
      sourceIds: mergeSourceIds(MODEL_SOURCE_IDS, allFoods, ["calcium_mg", "oxalates_mg", "phytates_mg"]),
      verificationStatus: inhibitorDataGap ? "draft" : "verified",
      bioavailabilityAdjusted: true // vedi docs/PRD.md §4.0: equazione di Weaver 2024 realmente applicata
    };
  }

  // --- FERRO (Hallberg 2000; base 22.1% verificata; Eq.2 per vit C x fitati; Young 2007 per il range) ---
  public calculateBioavailableIron(meal: Meal): SourcedValue {
    let totalHemeIron = 0;
    let totalNonHemeIron = 0;
    let totalVitaminCmg = 0;
    let totalPhytatesMg = 0;
    let totalPolyphenolsMg = 0;

    meal.foods.forEach(food => {
      if (food.is_heme_iron) totalHemeIron += food.iron_mg;
      else totalNonHemeIron += food.iron_mg;
      totalVitaminCmg += food.vitamin_c_mg;
      totalPhytatesMg += food.phytates_mg;
      totalPolyphenolsMg += food.polyphenols_mg;
    });

    if (totalHemeIron === 0 && totalNonHemeIron === 0) {
      return { ...createZeroValue(["HALLBERG_2000_SCANDJNUTR", "YOUNG_2007_JNUTR"]), bioavailabilityAdjusted: true };
    }

    // Ferro eme: ~25% costante, indipendente dagli inibitori (letteratura generale)
    const hemeAbsorbed = totalHemeIron * 0.25;

    // Base di riferimento Hallberg: 22.1% +/- 0.18 (N=310), su panini privi
    // di fitati a uno stato marziale standard (reference dose absorption 40%)
    const BASE_NON_HEME = 0.221;

    // Fitato -> fosforo fitico (PP). Approssimazione: il fosforo e' circa
    // il 28.2% della massa dell'acido fitico (6 gruppi fosfato su una massa
    // molare di 660.04 g/mol di IP6, P = 30.97 g/mol x 6 / 660.04).
    // Non e' lo stesso dato che una misura diretta di PP, quindi la
    // chiamiamo "stimata", non "misurata".
    const PP_mg = totalPhytatesMg * 0.282;
    const AA_mg = totalVitaminCmg;

    // Equazione 2 di Hallberg (corretta nell'errata del 2000, non quella
    // errata pubblicata originariamente su AJCN):
    // absorptionRatio = 1 + 0.01*AA + log10(PP+1)*0.01*10^(0.8875*log10(AA+1))
    const absorptionRatio =
      1 +
      0.01 * AA_mg +
      Math.log10(PP_mg + 1) * 0.01 * Math.pow(10, 0.8875 * Math.log10(AA_mg + 1));

    let nonHemeRate = BASE_NON_HEME * absorptionRatio;

    // Polifenoli: NON fa parte dell'Equazione 2 verificata sopra. Resta
    // l'euristica precedente (rapporto molare, non mg assoluti), ma
    // dichiarata esplicitamente come non verificata contro la letteratura
    // primaria di Hallberg sui polifenoli (che non abbiamo ancora in mano).
    if (totalPolyphenolsMg > 0 && totalNonHemeIron > 0) {
      const ironMoles = totalNonHemeIron / 55.84;
      const polyphenolMoles = totalPolyphenolsMg / 300; // massa molare media assunta, non misurata per classe
      const polyphenolRatio = polyphenolMoles / ironMoles;
      nonHemeRate *= Math.exp(-0.1 * polyphenolRatio); // euristica non sourced, vedi commento sopra
    }

    // Pavimento fisiologico difensivo (mai zero assoluto)
    nonHemeRate = Math.max(nonHemeRate, 0.01);

    const nonHemeAbsorbed = totalNonHemeIron * nonHemeRate;
    const totalAbsorbed = hemeAbsorbed + nonHemeAbsorbed;

    // Young et al. 2007 (J Nutr 137(7):1741): confrontando gli algoritmi
    // pubblicati (incluso Hallberg & Hulthen) con un trial di 9 mesi,
    // l'assorbimento REALE misurato (via ferritina) era ~2-3x quello
    // predetto dagli algoritmi. Usiamo questo come correzione sourced del
    // limite superiore, non come margine inventato.
    return {
      value: +totalAbsorbed.toFixed(2),
      confidenceLow: +(totalAbsorbed * 0.90).toFixed(2), // margine difensivo minimo, non da una fonte specifica
      confidenceHigh: +(totalAbsorbed * 2.5).toFixed(2), // sourced: Young et al. 2007
      evidenceLevel: 2,
      sourceIds: mergeSourceIds(
        ["HALLBERG_2000_SCANDJNUTR", "YOUNG_2007_JNUTR"],
        meal.foods,
        ["iron_mg", "vitamin_c_mg", "phytates_mg", "polyphenols_mg"]
      ),
      // "draft": il termine polifenoli e il fattore carne mancante restano
      // non verificati contro la letteratura primaria completa.
      verificationStatus: "draft",
      bioavailabilityAdjusted: true // vedi docs/PRD.md §4.0: Eq.2 di Hallberg 2000 realmente applicata
    };
  }

  // --- VITAMINA B12 (IOM, Dietary Reference Intakes for B Vitamins, 1998,
  // NBK114302 su NCBI Bookshelf) ---
  //
  // Due componenti reali, sourced separatamente, SOMMATI:
  // 1. Via attiva (fattore intrinseco, ileale): satura. Il range di
  //    saturazione riportato (Scott 1997, citato nel report IOM 1998) e'
  //    1.5-2.5 ug/pasto. Usiamo 2.0 come centrale, 1.5/2.5 come fascia di
  //    confidenza reale (stesso trattamento dato all'AMAX dello zinco).
  // 2. Via passiva (diffusione di massa, non satura): ~1% della dose,
  //    indipendente dal fattore intrinseco (Berlin 1968; Doscherholmen &
  //    Hagen 1957, entrambi citati nello stesso report IOM 1998).
  //
  // LIMITE DICHIARATO (non nascosto): la FORMA della curva di saturazione
  // della via attiva (qui: Michaelis-Menten con Km=1.0 ug) NON e' essa
  // stessa sourced da un fit statistico pubblicato -- a differenza
  // dell'equazione di Miller 2007 per lo zinco, qui non abbiamo in mano il
  // paper primario con Km fittato e la sua CI. Km=1.0 e' scelto solo per
  // dare una forma a saturazione fisiologicamente plausibile (stesso
  // pattern già usato in microbiotaEngine.ts per Km dei MACs/polifenoli),
  // coerente con i punti dose-risposta riportati nello stesso report IOM
  // (Adams et al. 1971: 1ug->~50%, 5ug->~20%, 25ug->~5%; Heyssel et al.
  // 1966: 38ug da pasta di fegato -> media 4.1ug/11% assorbiti). Non e'
  // un fit statistico di questi punti: evidenceLevel e verificationStatus
  // riflettono questa differenza rispetto a ferro/zinco/calcio.
  public calculateBioavailableB12(context: Meal | DailyDiet): SourcedValue {
    const foods = flattenFoods(context);
    let totalB12Mcg = 0;
    foods.forEach(f => { totalB12Mcg += f.vitamin_b12_mcg; });

    if (totalB12Mcg === 0) {
      return { ...createZeroValue(["IOM_1998_DRI_B_VITAMINS"]), bioavailabilityAdjusted: true };
    }

    // Km=3.0: non e' un parametro riportato da un paper con una propria CI
    // (a differenza di AMAX). E' calibrato SOLO sul punto a dose=1ug di
    // Adams et al. 1971 (dose cristallina, stessa metodologia della fonte
    // della soglia AMAX) perche' e' il punto piu' vicino al contenuto
    // reale di B12 di una porzione di cibo. A dosi piu' alte (5-25ug) la
    // curva SOVRASTIMA l'assorbimento reale riportato da Adams di un
    // 30-60% (vedi test "LIMITE NOTO" sotto) — dichiarato, non nascosto.
    const KM_UNSOURCED = 3.0;
    const PASSIVE_FRACTION = 0.01; // Berlin 1968; Doscherholmen & Hagen 1957

    const activeAbsorbed = (amax: number) => (amax * totalB12Mcg) / (KM_UNSOURCED + totalB12Mcg);

    const AMAX_CENTRAL = 2.0;
    const AMAX_LOW = 1.5;
    const AMAX_HIGH = 2.5;

    const passiveAbsorbed = totalB12Mcg * PASSIVE_FRACTION;

    const central = activeAbsorbed(AMAX_CENTRAL) + passiveAbsorbed;
    const low = activeAbsorbed(AMAX_LOW) + passiveAbsorbed;
    const high = activeAbsorbed(AMAX_HIGH) + passiveAbsorbed;

    return {
      value: +central.toFixed(3),
      confidenceLow: +Math.min(low, high).toFixed(3),
      confidenceHigh: +Math.max(low, high).toFixed(3),
      evidenceLevel: 3, // via attiva + passiva sourced, ma Km della curva non fittato (vedi commento)
      sourceIds: mergeSourceIds(["IOM_1998_DRI_B_VITAMINS", "ADAMS_1971", "HEYSSEL_1966"], foods, ["vitamin_b12_mcg"]),
      verificationStatus: "draft",
      bioavailabilityAdjusted: true
    };
  }

  // --- FOLATI -> Dietary Folate Equivalents (FNB; NIH Office of Dietary
  // Supplements, Folate Health Professional Fact Sheet) ---
  //
  // Conversione ufficiale, non un'equazione di assorbimento continua:
  // 1 DFE = 1ug folato alimentare = 0.6ug acido folico da fonte fortificata
  // consumata con cibo. Non implementiamo il caso "acido folico a digiuno"
  // (fattore 0.5) perche' l'app modella pasti, non integratori a digiuno.
  // Nessuna incertezza (confidenceLow/High) e' pubblicata per questi
  // fattori: sono una convenzione normativa, non una misura con SD --
  // restano null, non inventiamo una fascia.
  public calculateFolateDFE(context: Meal | DailyDiet): SourcedValue {
    const foods = flattenFoods(context);
    let totalDFE = 0;
    let anyFood = false;

    foods.forEach(f => {
      if (f.folate_mcg === 0) return;
      anyFood = true;
      totalDFE += f.is_fortified_folate ? f.folate_mcg / 0.6 : f.folate_mcg;
      // dividere per 0.6 e' equivalente a moltiplicare per 1.7 (mcg DFE =
      // folato naturale + 1.7 x acido folico), la stessa formula FDA.
    });

    if (!anyFood) {
      return { ...createZeroValue(["NIH_ODS_FOLATE_FACT_SHEET"]), bioavailabilityAdjusted: true };
    }

    return {
      value: +totalDFE.toFixed(2),
      confidenceLow: null, // nessuna SD pubblicata: convenzione normativa, non misura
      confidenceHigh: null,
      evidenceLevel: 2, // conversione ufficiale FNB, ma non una meta-analisi/studio continuo
      sourceIds: mergeSourceIds(["NIH_ODS_FOLATE_FACT_SHEET"], foods, ["folate_mcg"]),
      verificationStatus: "verified", // la conversione stessa è pacifica/ufficiale, non in discussione
      bioavailabilityAdjusted: true
    };
  }

  // --- VITAMINA A (da carotenoidi provitaminici) -> Retinol Activity
  // Equivalents (RAE) ---
  //
  // Fonte base: Olsen T, Lerner UH. "Vitamin A - a scoping review for
  // Nordic Nutrition Recommendations 2023." Food Nutr Res. 2023;67:10229.
  // Fattore ADOTTATO per NNR2023 per beta-carotene alimentare: 6:1. La
  // fonte stessa dice "the evidence does not yet allow a precise factor"
  // e non cita una fonte specifica per questo numero -- e' una convenzione,
  // non un risultato di uno studio dedicato.
  //
  // Fonte per la differenza crudo/cotto: Livny O, et al. "Beta-carotene
  // bioavailability from differently processed carrot meals in human
  // ileostomy volunteers." Eur J Nutr. 2003;42(6):338-45. Misura DIRETTA
  // di assorbimento intestinale (non plasma): 65.1+/-7.4% da carote
  // cotte/pureed vs 41.4+/-7.4% da carote crude tritate (stesso pasto,
  // stesso contenuto di olio in entrambe le condizioni).
  //
  // INTEGRAZIONE (decisione esplicita dell'utente, 2026-10-09, accettando
  // il rischio sotto): trattiamo il 6:1 di NNR2023 come il fattore per lo
  // stato "cooked_or_disrupted" (le revisioni citate da NNR2023 si basano
  // in buona parte su diete con verdure cotte/processate), e deriviamo il
  // fattore per "raw_intact" scalando 6:1 per il rapporto di assorbimento
  // Livny (cotto/crudo = 65.1/41.4 = 1.573): 6 x 1.573 = 9.44:1 circa.
  //
  // RISCHIO DICHIARATO (non nascosto, accettato esplicitamente
  // dall'utente): questa combinazione è una nostra ricombinazione di due
  // fonti che non si citano a vicenda, non un numero che compare in un
  // singolo paper. Se il 6:1 di NNR2023 incorpora GIA' una miscela
  // implicita crudo/cotto nella popolazione di riferimento, il fattore
  // derivato per "raw_intact" (9.44:1) rischia di contare l'effetto
  // cottura una seconda volta. evidenceLevel riflette questo (piu' basso
  // di entrambe le fonti prese singolarmente). Rimovibile: se smentito,
  // si torna al 6:1 flat (vedi docs/PRD.md §4.2).
  //
  // other_provitamin_a_carotenoids_mcg (alfa-carotene, beta-criptoxantina):
  // Livny ha misurato solo beta-carotene da carote -- nessun aggiustamento
  // crudo/cotto per questo bucket, resta 12:1 flat (NNR2023).
  // Preformed retinol (fonti animali) non e' ancora un campo dell'app:
  // limitazione dichiarata, non silenziosa.
  //
  // NB (2026-10-14): i fattori usati qui (6:1 per il beta-carotene, 12:1 per
  // gli altri carotenoidi) sono quelli del sistema europeo RE (equivalenti
  // di retinolo, EFSA/LARN), non quelli del RAE statunitense (12:1 e 24:1).
  // Il nome del metodo e la chiave vitamin_a_rae restano per compatibilita';
  // in interfaccia l'etichetta e' "Vitamina A (RE)". Dettagli: docs/INDAGINE_CAROTENOID_MATRIX_STATE.md.
  public calculateVitaminARAE(context: Meal | DailyDiet): SourcedValue {
    const foods = flattenFoods(context);

    const RAE_FACTOR_COOKED = 6;
    const LIVNY_COOKED_FRACTION = 0.651;
    const LIVNY_RAW_FRACTION = 0.414;
    const RAE_FACTOR_RAW = RAE_FACTOR_COOKED * (LIVNY_COOKED_FRACTION / LIVNY_RAW_FRACTION); // ≈9.44:1, derivato, non pubblicato così

    let raeMcg = 0;
    let anyFood = false;

    foods.forEach(f => {
      if (f.beta_carotene_mcg > 0) {
        anyFood = true;
        const factor = f.carotenoid_matrix_state === "raw_intact" ? RAE_FACTOR_RAW : RAE_FACTOR_COOKED;
        raeMcg += f.beta_carotene_mcg / factor;
      }
      if (f.other_provitamin_a_carotenoids_mcg > 0) {
        anyFood = true;
        raeMcg += f.other_provitamin_a_carotenoids_mcg / 12; // non aggiustato, vedi commento sopra
      }
    });

    if (!anyFood) {
      return { ...createZeroValue(["NNR2023_OLSEN_LERNER_FNR"]), bioavailabilityAdjusted: false };
    }

    return {
      value: +raeMcg.toFixed(2),
      confidenceLow: null, // nessuna delle due fonti pubblica un intervallo per la combinazione
      confidenceHigh: null,
      evidenceLevel: 4, // ricombinazione nostra di due fonti non co-pubblicate (vedi commento sopra)
      sourceIds: mergeSourceIds(
        ["NNR2023_OLSEN_LERNER_FNR", "LIVNY_2003_EURJNUTR"],
        foods,
        ["beta_carotene_mcg", "other_provitamin_a_carotenoids_mcg"]
      ),
      verificationStatus: "draft",
      bioavailabilityAdjusted: true // ora sì: un aggiustamento per stato della matrice è realmente applicato al beta-carotene
    };
  }

  // --- MICRONUTRIENTI SENZA MODELLO DI BIODISPONIBILITÀ PUBBLICATO
  // (magnesio, rame, selenio, iodio, vitamina K) ---
  //
  // Vedi docs/PRD.md §4.0 e §4.5. A differenza di ferro/zinco/calcio/B12/folati/
  // vitamina A, per questi nutrienti non abbiamo recuperato in letteratura
  // un'equazione o un fattore di conversione che modelli l'ASSORBIMENTO
  // (quanto viene davvero captato dall'organismo, a seconda della matrice/
  // inibitori/stato nutrizionale). Decisione dell'utente (sessione
  // precedente): questi nutrienti NON vanno lasciati vuoti -- vanno
  // comunque mostrati, usando il valore di composizione standard (es.
  // USDA FoodData Central) così com'è, ma marcati esplicitamente come
  // "non passati per un modello" tramite bioavailabilityAdjusted=false,
  // cosi' che la UI possa distinguerli visivamente (es. colore diverso)
  // come "info sommarie" dai nutrienti con un vero modello di assorbimento.
  //
  // Questo e' deliberatamente UNA SOMMA, non un modello: nessuna
  // interazione fra nutrienti, nessuna saturazione, nessun effetto
  // matrice. E' la stessa semplicita' architetturale del "pass-through"
  // gia' usato per Folati -> DFE prima della conversione (qui non c'e'
  // nemmeno la conversione), applicata qui a cinque nutrienti diversi
  // tramite un unico helper privato per evitare di duplicare la logica
  // (stesso pattern, stesso contratto, un solo punto da correggere se la
  // policy cambia).
  private sumRawNutrient(
    context: Meal | DailyDiet,
    selector: (f: FoodItem) => number,
    sourceIds: string[],
    fieldName: NutrientFieldName
  ): SourcedValue {
    const foods = flattenFoods(context);
    let total = 0;
    let anyFood = false;
    foods.forEach(f => {
      const v = selector(f);
      if (v > 0) { anyFood = true; total += v; }
    });

    if (!anyFood) {
      return { ...createZeroValue(sourceIds), bioavailabilityAdjusted: false };
    }

    return {
      value: +total.toFixed(3),
      confidenceLow: null,  // nessun modello di assorbimento: nessuna fascia da propagare
      confidenceHigh: null,
      evidenceLevel: 5, // database di composizione, non uno studio di assorbimento (vedi docs/PRD.md §4.0)
      sourceIds: mergeSourceIds(sourceIds, foods, [fieldName]),
      verificationStatus: "draft", // non ancora verificato riga per riga nel Golden Set
      bioavailabilityAdjusted: false // composizione grezza: nessun modello esiste ancora, vedi docs/PRD.md §4.0
    };
  }

  public calculateMagnesium(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.magnesium_mg, ["USDA_FDC"], "magnesium_mg");
  }

  public calculateCopper(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.copper_mg, ["USDA_FDC"], "copper_mg");
  }

  public calculateSelenium(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.selenium_mcg, ["USDA_FDC"], "selenium_mcg");
  }

  public calculateIodine(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.iodine_mcg, ["USDA_FDC"], "iodine_mcg");
  }

  public calculateVitaminK(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.vitamin_k_mcg, ["USDA_FDC"], "vitamin_k_mcg");
  }

  // --- MACRONUTRIENTI (aggiunti 2026-10-10) ---
  // Stesso helper sumRawNutrient di magnesio/rame/selenio/iodio/vitK:
  // composizione grezza USDA FDC, nessun modello di assorbimento (la
  // digeribilità proteica non è implementata -- vedi nota in types.ts).

  public calculateEnergy(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.energy_kcal, ["USDA_FDC"], "energy_kcal");
  }

  public calculateProtein(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.protein_g, ["USDA_FDC"], "protein_g");
  }

  public calculateCarbohydrates(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.carbohydrates_g, ["USDA_FDC"], "carbohydrates_g");
  }

  public calculateFat(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.fat_g, ["USDA_FDC"], "fat_g");
  }

  public calculateFiber(context: Meal | DailyDiet): SourcedValue {
    return this.sumRawNutrient(context, f => f.fiber_g, ["USDA_FDC"], "fiber_g");
  }
}
