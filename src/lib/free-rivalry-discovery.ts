import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
const db = supabase as unknown as SupabaseClient;

export async function listFreeRivalries() {
  const { data, error } = await db.from("free_rivalries")
    .select("id,title,side_a,side_b,creator_id,created_at")
    .order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  return data;
}

export async function getCreatorRivalries(creatorId: string) {
  const { data, error } = await db.from("free_rivalries")
    .select("id,title,side_a,side_b,creator_id,created_at")
    .eq("creator_id", creatorId).order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Public leaderboard requires a reviewed aggregate RPC; never expose individual votes.
export async function getFreeLeaderboard() {
  const { data, error } = await db.rpc("free_rivalry_leaderboard");
  if (error) throw error;
  return data;
}
