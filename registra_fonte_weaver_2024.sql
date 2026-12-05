-- Registra la fonte del nuovo modello del calcio (Weaver et al. 2024) nella tabella sources.
-- Da incollare nel SQL Editor di Supabase. Sicuro da rieseguire: se la riga esiste gia' non fa nulla.
-- Senza questa riga l'app funziona lo stesso, ma nel "perche' questo numero?" la fonte compare
-- come codice invece che come citazione completa.
INSERT INTO sources (id, citation, url_or_doi, source_type)
VALUES (
  'WEAVER_2024_JNUTR',
  'Weaver CM, Wastney M, Fletcher A, Lividini K. An algorithm to assess calcium bioavailability from foods. J Nutr 2024;154(3):921-927.',
  'https://doi.org/10.1016/j.tjnut.2023.12.005',
  'peer_reviewed_study'
)
ON CONFLICT (id) DO NOTHING;
