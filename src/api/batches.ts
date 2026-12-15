// Production batches in Supabase (table `batches`, see supabase/schema.sql).
import { parseBatch, type Batch } from "../domain/batches";
import { getClient, pricesConfigured } from "./prices";

export interface BatchRow {
  id: string;
  batch: Batch;
  createdAt: string;
  updatedAt: string;
}

const TABLE = "batches";
const COLUMNS = "id, data, created_at, updated_at";

export const batchesConfigured = pricesConfigured;

type Raw = { id: string; data: unknown; created_at: string; updated_at: string };

function toRow(r: Raw): BatchRow {
  return { id: r.id, batch: parseBatch(r.data), createdAt: r.created_at, updatedAt: r.updated_at };
}

/** All batches, newest first. */
export async function listBatches(): Promise<BatchRow[]> {
  const { data, error } = await getClient().from(TABLE).select(COLUMNS).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map(toRow);
}

export async function getBatch(id: string): Promise<BatchRow | null> {
  const { data, error } = await getClient().from(TABLE).select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toRow(data as Raw) : null;
}

export async function createBatch(b: Batch): Promise<BatchRow> {
  const { data, error } = await getClient().from(TABLE).insert({ item_id: b.itemId, data: b }).select(COLUMNS).single();
  if (error) throw new Error(error.message);
  return toRow(data as Raw);
}

/** Writes the whole batch; a row that no longer exists is an error (never a silent no-op). */
export async function saveBatch(id: string, b: Batch): Promise<void> {
  const { data, error } = await getClient()
    .from(TABLE)
    .update({ item_id: b.itemId, data: b })
    .eq("id", id)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("batch not found");
}

export async function deleteBatch(id: string): Promise<void> {
  const { error } = await getClient().from(TABLE).delete().eq("id", id);
  if (error) throw new Error(error.message);
}
