import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";

// Draft schema is not in generated Database types until migration is applied.
const db = supabase as unknown as SupabaseClient;

async function userId() {
  const { data, error } = await db.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("Sign in to participate.");
  return data.user.id;
}

export function utcWeekStart(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export async function saveFreePull(rivalryId: string, side: "A" | "B") {
  const id = await userId();
  const { error } = await db.from("free_rivalry_pulls").insert({
    rivalry_id: rivalryId, user_id: id, week_start: utcWeekStart(), side,
  });
  if (error) throw error;
}

export async function saveFreeReview(rivalryId: string, rating: number, review: string) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || review.length > 500)
    throw new Error("Choose a rating from 1–5 and keep the review within 500 characters.");
  const id = await userId();
  const { error } = await db.from("free_rivalry_reviews").upsert({
    rivalry_id: rivalryId, user_id: id, rating, review, updated_at: new Date().toISOString(),
  }, { onConflict: "rivalry_id,user_id" });
  if (error) throw error;
}

export async function createFreeRivalry(title: string, sideA: string, sideB: string) {
  const id = await userId();
  const { data, error } = await db.from("free_rivalries").insert({
    creator_id: id, title: title.trim(), side_a: sideA.trim(), side_b: sideB.trim(),
  }).select("id").single();
  if (error) throw error;
  return data.id as string;
}
