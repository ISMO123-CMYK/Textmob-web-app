# TextMob — Statistics & Analytics

_Generated 2026-10-27T06:26:05.323Z · source: **latest B2 snapshot snapshots/main/snap-2026-10-26T06-52-04-249Z.db.gz @ 2026-10-26T06:51:57.248Z + 290 newer row events (23.0MB)** · all times UTC._

## 1. Data source & method

- Pulled through the **TextDB helpers** (`openTextDbSync()` / `Engine` + B2 `manifest` → snapshot download → `replayObjectsAfter()`), so this reflects the newest snapshot plus every row event that landed after it.
- Signals come from durable rows only: `users.created_at` (signups), `Posts.views[]`, `Posts.comments[]`, `Posts.likes[]`, `Posts.reactions[]`, `Posts.created_at`.
- Runtime telemetry (`tatuEvents` behind `/tatu`) lives **in memory only** and is not persisted, so it is excluded here — it disappears on restart.

**Data freshness**

| Signal | Latest timestamp | Age |
|---|---|---|
| Last signup | 2026-10-26T21:26:13.190Z | 0.4d ago |
| Last post created | 2026-10-27T06:15:45.796Z | 0.0d ago |
| Last view event | 2026-10-27T06:16:36.963Z | 0.0d ago |
| Last comment | 2026-10-26T08:06:32.697Z | 0.9d ago |

## 2. Scorecard

| Metric | Value | Window |
|---|---|---|
| Total registered users | 386 | all time |
| New users | 31 | last 7d |
| New users | 56 | last 30d |
| Active users (any action) | 46 | last 7d |
| Active users (any action) | 88 | last 30d |
| Avg daily active users | 7.8 | last 30d |
| Views | 3,815 | last 30d |
| Views / day | 127.2 | last 30d |
| Comments | 10 | last 7d |
| Posts + snaps created | 33 | last 7d |
| Total posts | 3,283 | all time |
| Total views (deduped per user/post) | 9,818 | all time |
| Total likes (no timestamps in schema) | 10,765 | all time |
| Total comments | 2,129 | all time |

## 3. User growth

### 3.1 New users per month

| Month | New users | Days with signups | Avg / day |
|---|---|---|---|
| 2025-04 | 9 | 7 | 0.3 |
| 2025-05 | 17 | 8 | 0.5 |
| 2025-06 | 2 | 2 | 0.1 |
| 2025-07 | 26 | 19 | 0.8 |
| 2025-08 | 49 | 21 | 1.6 |
| 2025-09 | 19 | 20 | 0.6 |
| 2025-10 | 17 | 31 | 0.5 |
| 2025-11 | 2 | 29 | 0.1 |
| 2025-12 | 9 | 30 | 0.3 |
| 2026-01 | 6 | 13 | 0.2 |
| 2026-02 | 2 | 5 | 0.1 |
| 2026-03 | 29 | 24 | 0.9 |
| 2026-04 | 3 | 7 | 0.1 |
| 2026-05 | 36 | 29 | 1.2 |
| 2026-06 | 28 | 29 | 0.9 |
| 2026-07 | 27 | 30 | 0.9 |
| 2026-08 | 27 | 30 | 0.9 |
| 2026-09 | 21 | 30 | 0.7 |
| 2026-10 *(MTD)* | 56 | 27 | 2.1 |

**Averages**

| Measure | Value |
|---|---|
| Avg new users / day (last 7d) | 4.43 |
| Avg new users / day (last 30d) | 1.87 |
| Avg new users / day (last 90d) | 1.17 |
| Avg new users / day (all time) | 0.69 |
| Avg new users / week (last 8 weeks) | 9.1 |
| Avg new users / month (all time) | 20.3 |
| Peak month | 2026-10 — 56 signups |

### 3.2 New users per week

| Week (Sun–Sat) | New users | Active users | Views | Comments |
|---|---|---|---|---|
| 2026-08-09 | 2 | 10 | 0 | 10 |
| 2026-08-16 | 6 | 18 | 0 | 17 |
| 2026-08-23 | 13 | 25 | 0 | 273 |
| 2026-08-30 | 5 | 15 | 0 | 191 |
| 2026-09-06 | 9 | 30 | 3,188 | 247 |
| 2026-09-13 | 5 | 28 | 2,564 | 48 |
| 2026-09-20 | 3 | 16 | 251 | 4 |
| 2026-09-27 | 1 | 13 | 363 | 6 |
| 2026-10-04 | 8 | 31 | 1,200 | 8 |
| 2026-10-11 | 13 | 30 | 847 | 10 |
| 2026-10-18 | 22 | 38 | 1,063 | 10 |
| 2026-10-25 *(current)* | 12 | 18 | 342 | 2 |

### 3.3 New users per day (last 21 days)

| Day | New users | Active users | Views | Comments | Posts+snaps |
|---|---|---|---|---|---|
| 2026-10-07 | 0 | 6 | 202 | 1 | 2 |
| 2026-10-08 | 1 | 1 | 1 | 0 | 0 |
| 2026-10-09 | 4 | 19 | 441 | 1 | 5 |
| 2026-10-10 | 2 | 14 | 283 | 1 | 8 |
| 2026-10-11 | 3 | 14 | 160 | 0 | 3 |
| 2026-10-12 | 0 | 7 | 75 | 3 | 4 |
| 2026-10-13 | 0 | 7 | 31 | 0 | 1 |
| 2026-10-14 | 3 | 8 | 98 | 1 | 5 |
| 2026-10-15 | 2 | 8 | 149 | 3 | 9 |
| 2026-10-16 | 4 | 9 | 249 | 1 | 6 |
| 2026-10-17 | 1 | 7 | 85 | 2 | 1 |
| 2026-10-18 | 1 | 9 | 93 | 1 | 3 |
| 2026-10-19 | 2 | 6 | 47 | 1 | 0 |
| 2026-10-20 | 0 | 5 | 132 | 0 | 2 |
| 2026-10-21 | 3 | 11 | 124 | 3 | 4 |
| 2026-10-22 | 3 | 11 | 153 | 1 | 4 |
| 2026-10-23 | 10 | 18 | 273 | 1 | 8 |
| 2026-10-24 | 3 | 12 | 241 | 3 | 5 |
| 2026-10-25 | 5 | 10 | 151 | 1 | 3 |
| 2026-10-26 | 7 | 12 | 182 | 1 | 6 |
| 2026-10-27 *(today)* | 0 | 2 | 9 | 0 | 1 |

## 4. Active users (views, comments, posts, signups)

### 4.1 Activity by window

| Window | Active users | Actions | Avg DAU | Active days | Signups | New active users |
|---|---|---|---|---|---|---|
| Last 24h | 12 | 199 | 7.0 | 2/2 | 7 | 6 |
| Last 7 days | 46 | 1,287 | 10.1 | 8/8 | 31 | 30 |
| Last 30 days | 88 | 3,953 | 7.8 | 31/31 | 56 | 60 |
| Last 90 days | 136 | 11,751 | 7.3 | 90/91 | 105 | 99 |

_"Actions" = views + comments + posts/snaps created. "Avg DAU" is the mean of distinct active users per calendar day over the days the window spans; "Active days" = days with ≥1 action / days spanned._

### 4.2 Activity mix per window

| Window | Views | Comments | Posts | Snaps | Signups |
|---|---|---|---|---|---|
| Last 24h | 191 | 1 | 7 | 0 | 7 |
| Last 7 days | 1,244 | 10 | 24 | 9 | 31 |
| Last 30 days | 3,815 | 36 | 70 | 32 | 56 |
| Last 90 days | 9,818 | 1,021 | 726 | 186 | 105 |

### 4.3 Daily / weekly / monthly actives

| Measure | Value |
|---|---|
| Avg DAU (last 7d) | 10.1 |
| Avg DAU (last 30d) | 7.8 |
| Avg DAU (last 90d) | 7.3 |
| Days with ≥1 action (last 30d) | 31/31 |
| Avg WAU (last 8 weeks) | 25.5 |
| Avg MAU (last 6 months) | 47.5 |
| MAU (last 30d, unique actors) | 88 |
| DAU : MAU stickiness (30d) | 8.8% |
| Unique viewers ever | 116 |
| Unique commenters ever | 83 |
| Unique likers ever | 167 |

### 4.4 Monthly actives (all time)

| Month | Active users | Actions | Views | Comments | New users |
|---|---|---|---|---|---|
| 2025-04 | 3 | 3 | 0 | 0 | 9 |
| 2025-05 | 4 | 4 | 0 | 2 | 17 |
| 2025-06 | 1 | 1 | 0 | 0 | 2 |
| 2025-07 | 11 | 70 | 0 | 38 | 26 |
| 2025-08 | 14 | 67 | 0 | 37 | 49 |
| 2025-09 | 13 | 120 | 0 | 57 | 19 |
| 2025-10 | 15 | 272 | 0 | 65 | 17 |
| 2025-11 | 5 | 37 | 0 | 4 | 2 |
| 2025-12 | 7 | 62 | 0 | 11 | 9 |
| 2026-01 | 4 | 13 | 0 | 4 | 6 |
| 2026-02 | 2 | 11 | 0 | 1 | 2 |
| 2026-03 | 23 | 939 | 0 | 338 | 29 |
| 2026-04 | 9 | 21 | 0 | 4 | 3 |
| 2026-05 | 37 | 556 | 0 | 150 | 36 |
| 2026-06 | 36 | 564 | 0 | 144 | 28 |
| 2026-07 | 33 | 887 | 0 | 365 | 27 |
| 2026-08 | 44 | 1,001 | 0 | 481 | 27 |
| 2026-09 | 50 | 6,865 | 6,231 | 396 | 21 |
| 2026-10 | 85 | 3,713 | 3,587 | 32 | 56 |

### 4.5 Most active users (last 30 days)

| # | User | Views | Comments | Posts/snaps | Total | Last seen |
|---|---|---|---|---|---|---|
| 1 | @IBG | 675 | 376 | 339 | 1,390 | 2026-10-27 05:53 |
| 2 | @ismailg | 892 | 124 | 136 | 1,152 | 2026-10-27 06:16 |
| 3 | @handifuncomedy | 616 | 260 | 152 | 1,028 | 2026-10-06 11:09 |
| 4 | @neurostack | 645 | 12 | 87 | 744 | 2026-10-26 23:43 |
| 5 | @anuoluwapo | 91 | 84 | 451 | 626 | 2026-09-27 15:04 |
| 6 | @Mufiat Gidado | 619 | 3 | 1 | 623 | 2026-10-25 09:40 |
| 7 | @Mubii | 11 | 175 | 388 | 574 | 2026-10-20 15:48 |
| 8 | @Peace 🕊️ | 437 | 8 | 56 | 501 | 2026-10-24 23:52 |
| 9 | @autoguy | 118 | 54 | 231 | 403 | 2026-10-22 22:04 |
| 10 | @alexander | 328 | 1 | 8 | 337 | 2026-10-04 14:27 |
| 11 | @nigeriatoday | 155 | 0 | 82 | 237 | 2026-10-26 21:36 |
| 12 | @daddyboy | 185 | 27 | 17 | 229 | 2026-09-29 06:27 |

## 5. Content & actions

### 5.1 Content inventory

| Content type | Count |
|---|---|
| post | 2,480 |
| snap | 751 |
| poll | 39 |
| live_ended | 10 |
| group-post-9fc85e57-4a1d-4515-839a-5549dfeb0c74 | 2 |
| group-post-94b4894d-5791-46bc-af93-191f913e12aa | 1 |
| **Total posts** | **3,283** |

| Metric | Value |
|---|---|
| Posts with ≥1 view | 1,592 (48%) |
| Posts with ≥1 like | 3,087 |
| Posts with ≥1 comment | 1,079 |
| Avg views per post (all time) | 6.17 |
| Max views on one post | 58 |
| Live rooms | 6 (43 messages) |
| Direct messages | 0 |
| Verification requests | 7 |
| Moderation flags (negative_signals) | 17 |
| Profile views (summed) | 0 |
| Verified accounts | 13 |
| Accounts with ≥1 follower | 63 |
| Total follower edges | 693 |

### 5.2 Engagement totals (likes/reactions carry no timestamp in the schema → all-time only)

| Action | All time | Last 30d | Last 7d |
|---|---|---|---|
| Views | 9,818 | 3,815 | 1,244 |
| Comments | 2,129 | 36 | 10 |
| Likes | 10,765 | n/a | n/a |
| Reactions (emoji) | 243 | n/a | n/a |
| Posts + snaps created | 3,283 | 102 | 33 |
| Signups | 386 | 56 | 31 |

### 5.3 Top posts by views (last 30 days)

| Post | Author | Type | Posted | Views | Likes | Comments |
|---|---|---|---|---|---|---|
| Unveiled. 🔵 | @neurostack | snap | 2026-10-09 | 24 | 6 | 0 |
| Hello! 👋 I'm Murphy, a digital marketing enthusiast, freela | @moses | post | 2026-10-20 | 21 | 10 | 1 |
| — | @IBG | snap | 2026-10-10 | 21 | 8 | 0 |
| Textmob | @textmobofficial | snap | 2026-10-23 | 21 | 7 | 0 |
| 🙏🏾🛐 | @zorviq | snap | 2026-10-09 | 19 | 7 | 1 |
| Some ppl have skill isues | @ismailg | post | 2026-10-07 | 19 | 6 | 0 |
| New identity. Same vision. Bigger moves. 🔵 <d | @neurostack | post | 2026-10-09 | 18 | 7 | 0 |
| I see you bro | @ismailg | snap | 2026-10-23 | 18 | 6 | 0 |
| Think about how many videos you remember from hours of scrol | @ismailg | post | 2026-10-24 | 18 | 6 | 1 |
| I dey my prime of peace#lonewolf motivation | @jumaijibril | snap | 2026-10-23 | 18 | 4 | 0 |

### 5.4 Top posts by views (all time)

| Post | Author | Type | Posted | Views | Likes | Comments |
|---|---|---|---|---|---|---|
| Can't wait for it to drop @abraham | @ismailg | post | 2026-07-30 | 58 | 11 | 3 |
| lol | @ismailg | snap | 2026-09-14 | 49 | 10 | 3 |
| Hello Textmobers👋 I’ve been working on a messaging app cal | @neurostack | post | 2026-09-05 | 46 | 6 | 1 |
| Nice Update | @ismailg | post | 2026-08-26 | 43 | 8 | 4 |
| Wetin he dey think | @ismailg | snap | 2026-09-17 | 43 | 6 | 2 |
| What do you want next on textmob, Comments below | @textmobofficial | post | 2026-03-18 | 42 | 10 | 2 |
| Click see more to see it fully ⣿⣿⣿⣿⣿⣿⣿⣿⣟⣿⣻⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ ⣿⣿⣿⣿⣿⣿⣽ | @ismailg | post | 2026-07-28 | 41 | 8 | 0 |
| 💡 The Legal Way to Earn MobCoins &amp; Followers on Text | @textmobofficial | post | 2026-07-04 | 40 | 5 | 0 |
| Help us build the future of textmob! 🚀To our dedicated comm | @textmobofficial | poll | 2026-03-27 | 40 | 5 | 0 |
| When someone wants to give you money, do you still say don't | @autoguy | post | 2026-08-29 | 40 | 4 | 0 |

## 6. Milestones

### 6.1 This week (week to date, Sun 2026-10-25 → now, 3 days)

| Metric | This week | Same days last week | Change |
|---|---|---|---|
| New users | 12 | 3 | +300% |
| Active users | 18 | 14 | +29% |
| Views | 342 | 272 | +26% |
| Comments | 2 | 2 | +0% |
| Posts + snaps | 10 | 5 | +100% |
| Avg daily active users | 8.0 | 6.7 | +20% |

_Previous full week (2026-10-18): 22 new users, 38 active users, 1,063 views, 10 comments, 26 posts._

### 6.2 This month (month to date, 2026-10, 27 days)

| Metric | This month MTD | Same days last month | Change |
|---|---|---|---|
| New users | 56 | 21 | +167% |
| Active users | 85 | 50 | +70% |
| Views | 3,587 | 6,140 | -42% |
| Comments | 32 | 396 | -92% |
| Posts + snaps | 94 | 238 | -61% |
| Avg daily active users | 8.4 | 8.7 | -3% |

**Today (UTC)**: 0 new users · 2 active users · 9 views · 0 comments.

### 6.3 All-time milestones & records

| Milestone | Value | When |
|---|---|---|
| Registered users | 386 | since 2025-04-21 |
| Posts created | 3,283 | since 2025-04-21 |
| Views recorded | 9,818 | all time |
| Likes given | 10,765 | all time |
| Comments written | 2,129 | all time |
| Busiest day for views | 834 views | 2026-09-15 |
| Best day for signups | 11 signups | 2025-05-01 |
| Consecutive active days (views) | 51 days | running since 2026-09-07 |
| Last day with any activity | 2026-10-27 | 0.3d ago |

## 7. Are we ready for ads?

| Readiness criterion | Current state | Met? |
|---|---|---|
| Scale of audience (MAU ≥ 10k typical for meaningful ad revenue) | 88 MAU / 30d | ❌ |
| Daily traffic (≥ 1k page impressions/day baseline) | 127.2 views/day | ❌ |
| Daily actives (≥ 500 DAU before display ads pay off) | 7.8 avg DAU | ❌ |
| Supply of fresh inventory (content published daily) | last action 0.0d ago | ✅ |
| Growth trend (last 30d signups ≥ previous 30d) | 56 vs 23 prior 30d (+143%) | ✅ |
| Ad slots in the UI (banner/interstitial units) | none found in client or server | ❌ |
| ads.txt / app-ads.txt publisher file | not present in repo or public/ | ❌ |
| Consent / privacy handling for personalized ads | no consent gate found | ❌ |
| Content moderation verified for ad-network policy | 17 moderation flags logged; queue status unverified | ❌ |

_Thresholds are conventional display-ad benchmarks (1k impressions/day, 500 DAU, 10k MAU); ad-network policy items are checked against this repo._

### Verdict: **not yet — 2/9 criteria met**

The audience and traffic are still far below the level where display ads produce meaningful revenue, and none of the ad plumbing exists yet (no ad units, no `ads.txt`, no consent handling). Serving ads now would cost more in page weight and UX than they would earn.

**What to do before switching ads on**

1. **Grow traffic first.** Target roughly 1,000 views/day and 500 DAU (≈ 10,000 MAU) — at today’s rate of 127.2 views/day that is the gating item, not the code.
2. **Persist real telemetry.** `tatuEvents` (page views, sessions, devices, geo, likes/comments/poll votes) is memory-only; write it to TextDB so DAU/MAU and ad-viewability numbers survive restarts and can be reported reliably.
3. **Instrument ad inventory.** Add a dedicated ad slot component (feed + post detail), an impression/pixel counter, and an `ads.txt` in `public/` before applying to any network.
4. **Handle consent & privacy.** Add a consent gate and privacy-policy coverage for personalized ads before enabling behavioral targeting.
5. **Keep content clean.** 17 moderation flags so far — ad networks reject sites with policy-violating user content, so enforce the moderation queue before applying.
6. **Re-measure monthly** with `node utilities/analytics-report.js`.

## 8. Caveats & data quality

- **Views are deduped per user per post** — `Posts.views` records the first view only; repeat views are invisible, so impressions are a floor, not a total.
- **Likes and emoji reactions have no timestamp** in the schema, so they cannot be bucketed by day/week/month; they appear as all-time totals only.
- **Live/runtime stats are not durable**: `/tatu` DAU, sessions, devices, browsers and locations come from in-memory maps (`tatuSessions`, `tatuEvents`, `tatuDeviceMap`) that reset on every restart.
- **Direct messages table is empty** (0 rows), so messaging contributes nothing to activity metrics.
- **Local engine can lag**: if the B2 fetch fails the report falls back to `server/data/textdb/main.db` — check the source line at the top of this document.
- 0 view entries carry no timestamp and are excluded from time-windowed numbers (they still count in all-time totals).

_Regenerate: `node utilities/analytics-report.js`_
