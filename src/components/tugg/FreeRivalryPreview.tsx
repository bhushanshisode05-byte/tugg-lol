import { useState } from "react";

/** Local-only prototype. Never calls payment APIs or changes production scores. */
export function FreeRivalryPreview() {
  const [side, setSide] = useState<"A" | "B" | null>(null);
  const [rating, setRating] = useState(0);
  const [review, setReview] = useState("");
  const [saved, setSaved] = useState(false);
  return (
    <section className="mx-auto max-w-3xl space-y-6 p-6">
      <p className="text-sm text-muted-foreground">Prototype · local session only</p>
      <h1 className="font-display text-4xl font-extrabold">Pick a side. Pull for free.</h1>
      <p>No payment required. Choose your side and share your opinion.</p>
      <div className="grid grid-cols-2 gap-4">
        {(["A", "B"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={side === s}
            className={`rounded-2xl border-2 p-6 font-bold ${side === s ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}
            onClick={() => { setSide(s); setSaved(false); }}>
            Side {s}
          </button>
        ))}
      </div>
      <button type="button" disabled={!side || saved}
        className="rounded-full bg-primary px-6 py-3 font-bold text-primary-foreground disabled:opacity-50"
        onClick={() => setSaved(true)}>
        {saved ? "Saved in this preview" : "Confirm free pull"}
      </button>
      {saved && <p role="status">Your choice: Side {side}. This preview is not stored on the server.</p>}
      <fieldset className="space-y-3">
        <legend className="text-xl font-bold">Rate this rivalry</legend>
        <div className="flex gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} aria-label={`Rate ${n} out of 5`} aria-pressed={rating === n}
              className={`rounded-lg border px-4 py-2 ${rating === n ? "border-primary text-primary" : "border-border"}`}
              onClick={() => setRating(n)}>{n} ★</button>
          ))}
        </div>
        <label className="block" htmlFor="preview-review">Review (local draft)</label>
        <textarea id="preview-review" value={review} maxLength={500} onChange={(e) => setReview(e.target.value)}
          className="w-full rounded-lg border border-border bg-card p-3" />
        <p className="text-sm text-muted-foreground">{review.length}/500 characters · not published</p>
      </fieldset>
    </section>
  );
}
