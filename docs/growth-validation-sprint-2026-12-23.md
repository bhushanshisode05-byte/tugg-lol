# Tugg $0 acquisition validation sprint
Date prepared: 2026-12-23
Status: internal plan only; no outreach, publishing, spend, or production changes.

## Priority: recruit one tiny, real community around a repeatable rivalry
The current highest-value experiment is not broad traffic. It is to prove that a host can bring a group back to participate in a rivalry more than once. Start with one creator/admin in one narrow fandom (sports club, gaming community, tech-tool audience, entertainment fandom). Do not target private or sensitive groups.

### Why this route
- Heartbeat's 2026 survey of 100+ community builders reports word of mouth/referrals (25%) and email/newsletters (18%) as the two largest sources of new members; together 43%. Source: https://www.heartbeat.chat/reports/creator-economy-statistics (accessed 2026-12-23).
- The same report says 34% of communities collecting $10,000+ in the past year had 100 or fewer members. This supports testing a small community first, not assuming mass reach is required.
- Influencer Marketing Hub's 2026 benchmark reports expansion intent among nano creators (51.43%) and micro creators (52.83%). Source: https://influencermarketinghub.com/influencer-marketing-benchmark-report/ (accessed 2026-12-23).
These are directional survey/industry findings, not forecasts for Tugg.

## Pilot design (14 days after the product is stable)
1. Select one creator/community host who already runs an active, opt-in audience.
2. Host creates one non-sensitive, balanced rivalry relevant to that audience.
3. Host shares a unique tracked link in a channel they control; no unsolicited DMs or scraping.
4. Invite participants to choose a side for free, then return to see results and leave a rating/review.
5. Host posts one follow-up result/update and invites a second participation cycle.
6. Review aggregate outcomes with the host; ask permission before using their name or quote.

## Success criteria (pilot targets, not observed results)
- 1 host opts in.
- 25 unique visitors from that host link.
- 10 completed free pulls.
- 5 ratings/reviews.
- At least 20% of participants return within 7 days.
- One host agrees to run a second rivalry.
If the first host cannot produce 25 visits, test a second niche before building paid acquisition.

## Instrumentation required before inviting anyone
Track: host/referral code, landing visits, signed-in participants, unique pulls, repeat participants, reviews submitted, moderation outcomes, returning users, and timestamps. Do not log private message content. Publish aggregate metrics only with appropriate privacy controls.

## Revenue path toward $1,000,000 cumulative
Free participation is the activation loop, not revenue. Keep charitable donations entirely separate and excluded from Tugg revenue. Do not restore pay-to-pull until the product's rules, legal review, user demand, and payment controls are explicitly approved. Potential later Tugg revenue hypotheses to validate independently: clearly labelled sponsorship/featured placements, creator/brand campaign fees, and optional creator analytics tools. Do not count any as revenue until paid and reconciled.
A $1M goal is not yet forecastable: baseline revenue, active audience, conversion, price, retention and unit economics are not currently verified in this run.

## Current blockers / safety gates
- Free pull/review implementation exists only on an isolated branch; it is not integrated into the existing production routes.
- Draft SQL has not been applied or tested. It needs schema, auth, moderation, abuse/rate-limit and privacy review first.
- Main already has legacy paid leaderboards, a creators table, and a paid create-matchup flow. New free features must be reconciled with these rather than duplicating them.
- Creator identity/profile model is not yet defined.
- No analytics connector is connected for Tugg; Metricool reports no social network connected.
- Public site could not be verified through the web lookup in this run. Do not infer traffic or live status.

## Execution log — 2026-12-23
- Reviewed repository main and feature/tugg-free-rivalries. Feature branch is 7 commits ahead, 0 behind; five files changed, all isolated from main.
- Confirmed existing main already contains a paid leaderboard route and creator/payment schema; the free branch has no references found for its new pull/review tables in existing app routes.
- Checked workflow runs for the latest branch commit: no push workflow runs were returned (not proof that tests pass).
- Analytics unavailable: connected Metricool brand has no social network connected.
- Research completed: Heartbeat 2026 creator community report; Influencer Marketing Hub 2026 benchmark.
- Safe action completed: this acquisition pilot plan and measurable validation gates added to the development branch. No outreach or publishing.
- Measured Tugg outcomes from this run: new users 0 verified; visits 0 verified; free pulls 0 verified; reviews 0 verified; Tugg revenue $0 newly verified. These are unavailable/unverified run measurements, not proof that actual activity was zero.
- Budget: $0 spent; ₹0 validation budget preserved.
