-- check_accenti.sql: SOLO LETTURA. Elenca gli alimenti con nomi che contengono lettere accentate o simboli strani
-- (es. 'Baccalà', 'Caffè', 'Renna (caribù)') per vedere se sono salvati bene. Se compaiono 'Ã' o '�' il nome e' rovinato.
SELECT food_id, name_it FROM foods_raw WHERE name_it ~ '[^\x01-\x7F]' ORDER BY food_id;
