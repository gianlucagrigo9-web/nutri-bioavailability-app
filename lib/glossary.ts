// lib/glossary.ts
//
// Testi dei pulsanti "i" (InfoTip) dell'app: spiegazioni brevi, in italiano e
// in inglese, di cos'e' ogni nutriente, punteggio o controllo. Tutto in UN
// file, cosi' il cambio lingua (quando verra' attivato) non richiede di
// toccare la pagina.
//
// Principi (vedi tests/glossary.test.ts):
// - Spiegano COSA e' una cosa e COME va letto il numero nell'app; non danno
//   consigli medici, non indicano dosi personali, non promettono effetti.
// - Brevi (massimo 420 caratteri): sono promemoria, non articoli.
// - Dove il valore mostrato e' una stima di assorbimento (ferro, zinco,
//   calcio) lo dicono: il numero NON e' il contenuto totale dell'alimento.

export type Lang = "it" | "en";

export interface GlossaryEntry {
  title: Record<Lang, string>;
  text: Record<Lang, string>;
}

export const GLOSSARY = {
  // --- Minerali con modello di assorbimento ---------------------------------
  iron: {
    title: { it: "Ferro", en: "Iron" },
    text: {
      it: "Minerale che serve a trasportare l'ossigeno nel sangue. Nei cibi è di due tipi: eme (carne, pesce), assorbito meglio, e non-eme (vegetali), il cui assorbimento dipende da vitamina C e fitati. Il numero mostrato è la quota stimata che assorbi davvero, non il totale contenuto.",
      en: "A mineral needed to carry oxygen in the blood. In food it comes in two forms: heme (meat, fish), absorbed better, and non-heme (plants), whose absorption depends on vitamin C and phytates. The number shown is the estimated amount you actually absorb, not the total content.",
    },
  },
  zinc: {
    title: { it: "Zinco", en: "Zinc" },
    text: {
      it: "Minerale coinvolto nelle difese immunitarie, nella guarigione delle ferite e in molti enzimi. Cereali integrali e legumi contengono fitati, che ne riducono l'assorbimento. Il numero mostrato è la quota stimata assorbita, non il totale contenuto.",
      en: "A mineral involved in immune defences, wound healing and many enzymes. Whole grains and legumes contain phytates, which reduce its absorption. The number shown is the estimated absorbed amount, not the total content.",
    },
  },
  calcium: {
    title: { it: "Calcio", en: "Calcium" },
    text: {
      it: "Il minerale principale di ossa e denti, utile anche a muscoli e nervi. L'assorbimento cala con ossalati (spinaci, bietole) e, di meno, con i fitati, e dipende dalla quantità nel pasto (modello Weaver 2024). Il numero è il calcio assorbito stimato, in mg.",
      en: "The main mineral of bones and teeth, also useful for muscles and nerves. Absorption drops with oxalates (spinach, chard) and, less so, phytates, and depends on the amount in the meal (Weaver 2024 model). The number is the estimated absorbed calcium, in mg.",
    },
  },
  vitaminC: {
    title: { it: "Vitamina C", en: "Vitamin C" },
    text: {
      it: "Vitamina antiossidante presente in frutta e verdura fresca. Nel pasto ha un ruolo particolare: favorisce l'assorbimento del ferro non-eme, per questo l'app la considera un promotore.",
      en: "An antioxidant vitamin found in fresh fruit and vegetables. In a meal it has a special role: it improves absorption of non-heme iron, so the app treats it as a promoter.",
    },
  },
  phytates: {
    title: { it: "Fitati", en: "Phytates" },
    text: {
      it: "Sostanze presenti in semi, cereali integrali e legumi che legano minerali come ferro, zinco e calcio e ne riducono l'assorbimento. Ammollo, germinazione e fermentazione ne abbassano il contenuto. Per questo li chiamiamo inibitori.",
      en: "Compounds found in seeds, whole grains and legumes that bind minerals such as iron, zinc and calcium and reduce their absorption. Soaking, sprouting and fermenting lower their content. That is why we call them inhibitors.",
    },
  },
  oxalates: {
    title: { it: "Ossalati", en: "Oxalates" },
    text: {
      it: "Sostanze presenti soprattutto in spinaci, bietole e rabarbaro. Si legano al calcio formando composti poco assorbibili: sono il principale inibitore dell'assorbimento del calcio nel modello usato dall'app.",
      en: "Compounds found mainly in spinach, chard and rhubarb. They bind calcium into poorly absorbed compounds: they are the main inhibitor of calcium absorption in the model the app uses.",
    },
  },
  polyphenols: {
    title: { it: "Polifenoli", en: "Polyphenols" },
    text: {
      it: "Composti vegetali presenti in frutti di bosco, tè, caffè, cacao e legumi, con proprietà antiossidanti. Qui il punteggio (0-100) stima quanto il pasto ne apporta per i batteri intestinali; la stima è meno solida delle altre.",
      en: "Plant compounds found in berries, tea, coffee, cocoa and legumes, with antioxidant properties. Here the 0-100 score estimates how much the meal provides for gut bacteria; the estimate is less solid than the others.",
    },
  },
  macs: {
    title: { it: "MACs", en: "MACs" },
    text: {
      it: "Carboidrati accessibili al microbiota: fibre e altri carboidrati che non digeriamo ma che i batteri intestinali fermentano. Il punteggio (0-100) stima quanto il pasto ne apporta, con un limite di tolleranza oltre il quale non migliora.",
      en: "Microbiota-accessible carbohydrates: fibres and other carbohydrates we cannot digest but gut bacteria ferment. The 0-100 score estimates how much the meal provides, with a tolerance limit beyond which it stops improving.",
    },
  },
  // --- Macronutrienti -------------------------------------------------------
  energy: {
    title: { it: "Energia", en: "Energy" },
    text: {
      it: "L'energia che il cibo fornisce, in kilocalorie (kcal). Deriva soprattutto da carboidrati, grassi e proteine. Qui è la composizione grezza dell'alimento, senza modelli di digeribilità.",
      en: "The energy food provides, in kilocalories (kcal). It comes mainly from carbohydrates, fats and proteins. Here it is the raw composition of the food, with no digestibility model.",
    },
  },
  protein: {
    title: { it: "Proteine", en: "Protein" },
    text: {
      it: "I mattoni con cui il corpo costruisce e ripara muscoli, enzimi e tessuti. Il valore è in grammi di composizione grezza: non considera quanto la proteina sia completa o digeribile.",
      en: "The building blocks the body uses to build and repair muscles, enzymes and tissues. The value is in grams of raw composition: it does not account for how complete or digestible the protein is.",
    },
  },
  carbs: {
    title: { it: "Carboidrati", en: "Carbohydrates" },
    text: {
      it: "Zuccheri e amidi, la principale fonte di energia per il corpo. Il valore è in grammi di composizione grezza (include gli zuccheri e l'amido, non distingue quelli a rapido o lento assorbimento).",
      en: "Sugars and starches, the body's main energy source. The value is in grams of raw composition (it includes sugars and starch and does not distinguish fast from slow absorption).",
    },
  },
  fat: {
    title: { it: "Grassi", en: "Fat" },
    text: {
      it: "Fonte concentrata di energia, necessaria anche per assorbire le vitamine A, D, E e K. Il valore è in grammi di grasso totale, senza distinguere i tipi di acidi grassi.",
      en: "A concentrated energy source, also needed to absorb vitamins A, D, E and K. The value is in grams of total fat, without distinguishing types of fatty acids.",
    },
  },
  fiber: {
    title: { it: "Fibra", en: "Fibre" },
    text: {
      it: "La parte dei vegetali che non digeriamo. Aiuta la funzione intestinale e nutre i batteri del microbiota. Il valore è in grammi di fibra alimentare totale.",
      en: "The part of plants we do not digest. It supports bowel function and feeds gut bacteria. The value is in grams of total dietary fibre.",
    },
  },
  // --- Vitamine e minerali del dettaglio completo ----------------------------
  b12: {
    title: { it: "Vitamina B12", en: "Vitamin B12" },
    text: {
      it: "Vitamina necessaria a sistema nervoso e globuli rossi. È presente praticamente solo in alimenti di origine animale o fortificati. Il valore è la quota assorbita stimata, che dipende dalla dose del pasto.",
      en: "A vitamin needed for the nervous system and red blood cells. It is found almost only in animal-origin or fortified foods. The value is the estimated absorbed amount, which depends on the dose in the meal.",
    },
  },
  folate: {
    title: { it: "Folati (DFE)", en: "Folate (DFE)" },
    text: {
      it: "Vitamina B9, serve alla produzione di DNA e globuli rossi. DFE significa equivalenti di folato dietetico: tiene conto che l'acido folico aggiunto agli alimenti si assorbe meglio dei folati naturali.",
      en: "Vitamin B9, needed to make DNA and red blood cells. DFE means dietary folate equivalents: it accounts for added folic acid being absorbed better than natural folate.",
    },
  },
  vitaminA: {
    title: { it: "Vitamina A (RE)", en: "Vitamin A (RE)" },
    text: {
      it: "Serve a vista, pelle e difese. RE sono gli equivalenti di retinolo: i carotenoidi vegetali (come il beta-carotene) vengono convertiti in vitamina A e contati con un fattore di conversione.",
      en: "Needed for vision, skin and defences. RE are retinol equivalents: plant carotenoids (such as beta-carotene) are converted to vitamin A and counted with a conversion factor.",
    },
  },
  magnesium: {
    title: { it: "Magnesio", en: "Magnesium" },
    text: {
      it: "Minerale coinvolto in centinaia di reazioni: muscoli, nervi, produzione di energia, ossa. Il valore è la composizione grezza degli alimenti, senza modello di assorbimento.",
      en: "A mineral involved in hundreds of reactions: muscles, nerves, energy production, bones. The value is the raw composition of the foods, with no absorption model.",
    },
  },
  copper: {
    title: { it: "Rame", en: "Copper" },
    text: {
      it: "Oligoelemento che serve a molti enzimi e al metabolismo del ferro. Il valore è la composizione grezza degli alimenti, senza modello di assorbimento.",
      en: "A trace element needed by many enzymes and for iron metabolism. The value is the raw composition of the foods, with no absorption model.",
    },
  },
  selenium: {
    title: { it: "Selenio", en: "Selenium" },
    text: {
      it: "Oligoelemento presente negli enzimi antiossidanti e nel funzionamento della tiroide. Il contenuto degli alimenti vegetali varia molto con il suolo. Valore di composizione grezza.",
      en: "A trace element found in antioxidant enzymes and needed for thyroid function. The content of plant foods varies a lot with the soil. Raw composition value.",
    },
  },
  iodine: {
    title: { it: "Iodio", en: "Iodine" },
    text: {
      it: "Oligoelemento necessario alla tiroide per produrre i suoi ormoni. Si trova in pesce, alghe, latticini e sale iodato. Valore di composizione grezza.",
      en: "A trace element the thyroid needs to make its hormones. It is found in fish, seaweed, dairy and iodised salt. Raw composition value.",
    },
  },
  vitaminK: {
    title: { it: "Vitamina K", en: "Vitamin K" },
    text: {
      it: "Vitamina coinvolta nella coagulazione del sangue e nella salute delle ossa. È abbondante nelle verdure a foglia verde. Valore di composizione grezza.",
      en: "A vitamin involved in blood clotting and bone health. It is abundant in leafy green vegetables. Raw composition value.",
    },
  },
  // --- Sezioni e punteggi ----------------------------------------------------
  realAbsorption: {
    title: { it: "Assorbimento reale", en: "Real absorption" },
    text: {
      it: "Un alimento contiene una certa quantità di un minerale, ma il corpo ne assorbe solo una parte, che cambia con cottura e abbinamenti. Qui trovi la stima della quota assorbita dal pasto intero, con la formula scientifica usata e le sue fonti.",
      en: "A food contains a certain amount of a mineral, but the body absorbs only part of it, and that changes with cooking and food combinations. Here you see the estimated absorbed share for the whole meal, with the scientific formula used and its sources.",
    },
  },
  microbiotaAxis: {
    title: { it: "Asse microbiota", en: "Microbiota axis" },
    text: {
      it: "Il microbiota è l'insieme dei batteri che vivono nell'intestino. Questi due punteggi (da 0 a 100) stimano quanto il pasto offre loro: carboidrati accessibili (MACs) e polifenoli. Sono stime, non misure sul tuo intestino.",
      en: "The microbiota is the community of bacteria living in the gut. These two scores (0 to 100) estimate how much the meal offers them: accessible carbohydrates (MACs) and polyphenols. They are estimates, not measurements of your own gut.",
    },
  },
  chemEnv: {
    title: { it: "Ambiente chimico", en: "Chemical environment" },
    text: {
      it: "Le sostanze del pasto che influenzano l'assorbimento dei minerali: la vitamina C lo favorisce (promotore), i fitati lo riducono (inibitore). Sono i totali sull'intero piatto, in mg.",
      en: "The substances in the meal that influence mineral absorption: vitamin C helps it (promoter), phytates reduce it (inhibitor). They are totals across the whole plate, in mg.",
    },
  },
  verifiedDraft: {
    title: { it: "Verified e Draft", en: "Verified and Draft" },
    text: {
      it: "Verified: modello e dati controllati contro le fonti. Draft: il modello è applicato correttamente, ma qualche dato in ingresso non è ancora stato controllato o è incompleto. Il numero resta utilizzabile, ma con più cautela.",
      en: "Verified: model and data checked against sources. Draft: the model is applied correctly, but some input data has not been checked yet or is incomplete. The number is still usable, but with more caution.",
    },
  },
  nd: {
    title: { it: "n.d. (dato non disponibile)", en: "n.d. (data not available)" },
    text: {
      it: "Significa che per questo nutriente non abbiamo un dato in letteratura (o non è ancora stato inserito). Non vuol dire zero: il nutriente potrebbe esserci. Per questo non lo contiamo come zero.",
      en: "It means we have no literature data for this nutrient (or it has not been entered yet). It does not mean zero: the nutrient may well be there. That is why we do not count it as zero.",
    },
  },
  // --- Controlli --------------------------------------------------------------
  cooking: {
    title: { it: "Cottura", en: "Cooking" },
    text: {
      it: "La cottura cambia la quantità di alcuni nutrienti (ad esempio una parte delle vitamine passa nell'acqua di cottura). Il metodo è scelto tra quelli per cui abbiamo un fattore di ritenzione con fonte; dove non c'è, resta solo crudo.",
      en: "Cooking changes the amount of some nutrients (for example part of the vitamins ends up in the cooking water). The method is chosen among those for which we have a sourced retention factor; where there is none, only raw is offered.",
    },
  },
  quantity: {
    title: { it: "Quantità (g)", en: "Quantity (g)" },
    text: {
      it: "I grammi dell'alimento nel piatto. I valori in archivio sono per 100 g e vengono scalati sulla tua quantità. 100 g è il valore di partenza, non una porzione consigliata.",
      en: "The grams of the food on the plate. Stored values are per 100 g and are scaled to your quantity. 100 g is the starting value, not a recommended serving.",
    },
  },
  dietType: {
    title: { it: "Tipo di dieta", en: "Diet type" },
    text: {
      it: "Filtra la dispensa mostrando solo gli alimenti compatibili: vegetariana esclude carne e pesce, vegana anche uova e latticini, fruttariana lascia solo la frutta fresca. Gli alimenti non ancora classificati restano nascosti nei filtri diversi da onnivora.",
      en: "Filters the pantry to show only compatible foods: vegetarian excludes meat and fish, vegan also eggs and dairy, fruitarian keeps only fresh fruit. Foods not yet classified stay hidden under every filter except omnivore.",
    },
  },
  mar: {
    title: { it: "MAR", en: "MAR" },
    text: {
      it: "Mean Adequacy Ratio: per ogni nutriente si calcola quanto del target è coperto (al massimo 100%), poi si fa la media. 100% significa che tutti i nutrienti considerati raggiungono il loro target. Eccedere non alza il punteggio.",
      en: "Mean Adequacy Ratio: for each nutrient we compute how much of its target is covered (at most 100%), then average them. 100% means every nutrient considered reaches its target. Exceeding a target does not raise the score.",
    },
  },
} satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;

export const GLOSSARY_KEYS = Object.keys(GLOSSARY) as GlossaryKey[];

export function getGlossaryEntry(key: GlossaryKey, lang: Lang): { title: string; text: string } {
  const entry: GlossaryEntry = GLOSSARY[key];
  return { title: entry.title[lang], text: entry.text[lang] };
}
