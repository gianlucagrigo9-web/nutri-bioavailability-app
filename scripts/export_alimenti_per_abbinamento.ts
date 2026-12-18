// scripts/export_alimenti_per_abbinamento.ts
//
// SOLA LETTURA (non scrive nulla sul database). Esporta l'elenco degli alimenti in
// foods_raw in un file CSV, per preparare l'abbinamento con i dati ambientali di
// Agribalyse (aggiunto 2026-12-05). Non chiama USDA: usa solo cio' che e' gia' nel database.
//
// Uso:  npx tsx scripts/export_alimenti_per_abbinamento.ts
// Output: lotti_alimenti/export_alimenti_per_abbinamento.csv
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "fs";
import { loadEnvLocal, requireEnv } from "../lib/loadEnvLocal";

loadEnvLocal();
const SUPABASE_URL = requireEnv("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const COLUMNS = [
  "food_id",
  "name_it",
  "fdc_id",
  "fdc_name",
  "matrix_id",
  "baseline_cooking_state",
  "verification_status",
] as const;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const PAGE = 1000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("foods_raw")
      .select(COLUMNS.join(", "))
      .order("food_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error(`ERRORE: lettura foods_raw fallita: ${error.message}`);
      process.exit(1);
    }
    if (!data || data.length === 0) break;
    rows.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < PAGE) break;
  }

  const lines = [COLUMNS.join(",")];
  for (const r of rows) lines.push(COLUMNS.map((c) => csvCell(r[c])).join(","));
  mkdirSync("lotti_alimenti", { recursive: true });
  const out = "lotti_alimenti/export_alimenti_per_abbinamento.csv";
  writeFileSync(out, "﻿" + lines.join("\r\n") + "\r\n", "utf-8");

  const senzaNomeUsda = rows.filter((r) => !r["fdc_name"]).length;
  console.log(`Alimenti esportati: ${rows.length}`);
  console.log(`Di cui senza nome USDA (fdc_name vuoto): ${senzaNomeUsda}`);
  console.log(`File scritto: ${out}`);
}

main();
