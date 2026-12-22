// Skill and stock profiles in Supabase (table `player_profiles`, see supabase/schema.sql).
import { getClient, pricesConfigured } from "./prices";

export type ProfileKind = "skills" | "stock";

export interface ProfileRow {
  id: string;
  name: string;
  data: unknown;
}

/** What a profile store needs from the database (replaced by a fake in tests). */
export interface ProfilesApi {
  list(): Promise<ProfileRow[]>;
  create(row: ProfileRow): Promise<ProfileRow>;
  save(id: string, data: unknown): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}

const TABLE = "player_profiles";
const COLUMNS = "id, name, data";

export function profilesApi(kind: ProfileKind): ProfilesApi | null {
  if (!pricesConfigured()) return null;
  const table = () => getClient().from(TABLE);
  // A row that no longer exists is an error, never a silent no-op.
  const update = async (id: string, patch: { name: string } | { data: unknown }) => {
    const { data, error } = await table().update(patch).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) throw new Error("profile not found");
  };
  return {
    async list() {
      const { data, error } = await table().select(COLUMNS).eq("kind", kind).order("created_at");
      if (error) throw new Error(error.message);
      return (data ?? []) as ProfileRow[];
    },
    async create(row) {
      // Upsert: a retry after a lost answer must not fail on the row it already made.
      const { data, error } = await table()
        .upsert({ kind, ...row })
        .select(COLUMNS)
        .single();
      if (error) throw new Error(error.message);
      return data as ProfileRow;
    },
    save: (id, value) => update(id, { data: value }),
    rename: (id, name) => update(id, { name }),
    async remove(id) {
      const { error } = await table().delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
  };
}
