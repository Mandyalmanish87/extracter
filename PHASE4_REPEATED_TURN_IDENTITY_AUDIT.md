# EXTRACTER — Phase 4: Repeated-Turn Identity Audit

**Date:** 2026-12-28  
**Mode:** **AUDIT ONLY** (zero source files modified)  
**Capture ID:** `cap_my6efiw9_q9hvjxi`  
**Conversation ID:** `6b318bd2-65f0-83ee-ab94-ed31f5c1654c`  
**Source Diagnostics:** `C:\Users\mandy\Downloads\extracter-diagnostics-cap_my6efiw9_q9hvjxi.json` & `LEDGER_AUDIT_COMPACT.json`

---

## 1. Executive Conclusion (Proven)

**`sha:40d1f0a633b2d620` (user, `14` chars, `0` attachments) / `sha:486dad21547bdd6e` (assistant, `311` chars, `1` attachment) is NOT 7 separate conversation turns.**

It is **1 single trailing pair** that stays continuously mounted at the **bottom** of the virtualized DOM window during **every** scroll pass (`Pass 1 → Pass 314`, `scrollTop: 0 → 144,775`).

As you scroll down, ChatGPT **inserts each newly mounted real turn pair `[U_NEW, A_NEW]` in the middle** between the previous pair and that trailing pair:

```
Previous window: [..., U_PREV, A_PREV,              U_PIN, A_PIN]
New window:      [..., U_PREV, A_PREV, U_NEW, A_NEW, U_PIN, A_PIN]
```

Because **no existing matcher supports a gap/insertion inside the middle of a fixed-offset alignment**, all 6 transitions fell through to Step 3 (`unanchored_new` / `ambiguous_unanchored`) and appended the entire mounted window (`6` or `8` messages) again!

- **Recorded ledger entries:** `42` (`4 + 6 + 6 + 6 + 6 + 6 + 8`)
- **Pure duplicate remounts inside those 42:** **`24`** (`6` repeated `[U_PREV, A_PREV]` pairs + `6` extra copies of `[U_PIN, A_PIN]`)
- **Actual unique turns in this capture:** **`18` (`9` user + `9` assistant)** — the `16` progressive turns plus the single `14`-char / `311`-char trailing pair (`occ_0041/0042` at the bottom).

---

## 2. Complete Timeline of `sha:40d1f0a633b2d620` / `sha:486dad21547bdd6e`

| Occurrence IDs | Indices | Roles | `firstSeen → lastSeen` (`scrollTop`) | First → Last Pass | `seenCount` | Preceding Pair | Content Version | Classification |
| --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| `occ_0003/0004` | `2, 3` | user / assistant | `0 → 21,060` | `1 → 46` | `46` | `occ_0001/0002` (`sha:6e014f…` / `sha:211714…`) | `v1 / v1` | Trailing-mounted **same** pair (1st capture) |
| `occ_0009/0010` | `8, 9` | user / assistant | `21,528 → 43,524` | `47 → 94` | `48` | `occ_0007/0008` (`sha:45cd40…` / `sha:ffcc26…`) | `v1 / v1` | **Duplicate remount** (Pass 47 gap) |
| `occ_0015/0016` | `14, 15` | user / assistant | `43,992 → 69,264` | `95 → 149` | `55` | `occ_0013/0014` (`sha:45cd40…` / `sha:874da8…`) | `v1 / v1` | **Duplicate remount** (Pass 95 gap) |
| `occ_0021/0022` | `20, 21` | user / assistant | `69,732 → 142,740` | `150 → 306` | `62` | `occ_0019/0020` (`sha:8c971d…` / `sha:1ab36e…`) | `v1 / v1` | **Duplicate remount** (Pass 150 gap) |
| `occ_0027/0028` | `26, 27` | user / assistant | `97,812 → 119,808` | `210 → 257` | `48` | `occ_0025/0026` (`sha:8c971d…` / `sha:fea979…`) | `v1 / v1` | **Duplicate remount** (Pass 210 gap) |
| `occ_0033/0034` | `32, 33` | user / assistant | `120,276 → 141,804` | `258 → 304` | `47` | `occ_0031/0032` (`sha:45cd40…` / `sha:de78fa…`) | `v1 / v1` | **Duplicate remount** (Pass 258 gap) |
| `occ_0041/0042` | `40, 41` | user / assistant | `143,208 → 144,775` | `307 → 311–314` | `8` | `occ_0039/0040` (`sha:fa9543…` / `sha:22b56b…`) | `v1 / v1` | **Duplicate remount** (Pass 307 gap; final real position) |

`sourceId`: `null` on all 42 ledger entries (no `data-message-id` exposed in the rendered DOM).  
*(Note: `occ_0001..0004` through `occ_0039/0040` also show 1 `sourceId: null` across the board; DOM element identity / `WeakMap` reference is not yet recorded in diagnostics.)*

---

## 3. Evidence for All 6 Transitions

| Transition | `scrollTop` (prev → cur) | `scrollHeight` (prev → cur, `ΔH`) | `mounted` | `new` | `dupes` | `acc` | Next Pass Hydration |
| --- | --- | --- | ---: | ---: | ---: | --- | --- |
| **Pass 46 → 47** | `21,060 → 21,528` | `47,857 → 69,828` (`+21,971`) | `4 → 6` | `6` | `0` | `4 → 10` | Pass 48: `occ_0008` (`v2`), Pass 49: `occ_0008` (`v3`) |
| **Pass 94 → 95** | `43,524 → 43,992` | `70,151 → 95,656` (`+25,505`) | `4 → 6` | `6` | `0` | `10 → 16` | Pass 96: `occ_0014` (`v2`) |
| **Pass 149 → 150** | `69,264 → 69,732` | `95,656 → 123,663` (`+28,007`) | `4 → 6` | `6` | `0` | `16 → 22` | Pass 151: `occ_0020` (`v2`) |
| **Pass 209 → 210** | `97,344 → 97,812` | `123,663 → 145,814` (`+22,151`) | `4 → 6` | `6` | `0` | `22 → 28` | Pass 211: `occ_0026` (`v2`) |
| **Pass 257 → 258** | `119,808 → 120,276` | `145,814 → 145,814` (`0`) | `4 → 6` | `6` | `0` | `28 → 34` | Pass 259: `occ_0032` (`v2`) |
| **Pass 306 → 307** | `142,740 → 143,208` | `145,814 → 145,814` (`0`) | `6 → 8` | `8` | `0` | `34 → 42` | None (final window) |

### Exact Window Proof (from `dedupDecisions`)
- **Pass 46 tail:** `[u:d9b276(453), a:729958(19757), u:b2d620(14), a:7bdd6e(311)]`
- **Pass 47 window:** `[u:d9b276(453), a:729958(19757),` **`u:12b4ed(9), a:f664bd(17601)`**`, u:b2d620(14), a:7bdd6e(311)]`
- **Pass 94 tail:** `[u:d9b276(453), a:729958(19757), u:12b4ed(9), a:547b55(19290), u:b2d620(14), a:7bdd6e(311)]`
- **Pass 95 window:** `[u:12b4ed(9), a:547b55(19290),` **`u:12b4ed(9), a:b7a00e(19653)`**`, u:b2d620(14), a:7bdd6e(311)]`

Notice why `scrollHeight` jumped `+21,971`, `+25,505`, `+28,007`, and `+22,151` at Passes 47, 95, 150, and 210: **each jump is the exact rendered height of the newly mounted ~15k–20k character assistant turn pair `[U_NEW, A_NEW]`** inserted above the trailing `[U_PIN, A_PIN]` pair! Passes 258 and 307 had `ΔH = 0` because those final turns were already accounted for in the container height (`145,814 px`).

---

## 4. Why the Capture Engine Lost Overlap Continuity

All 3 matching stages in `mergeOrderedWindow()` assumed newly discovered messages appear **only at the end** (after the overlap) of `windowMsgs`:
1. **Step 1 (exact suffix-prefix):** Expected `windowMsgs[0..k-1]` to match `ordered[L-k..L-1]`. Failed because `U_PIN, A_PIN` remained at `ordered[L-2..L-1]` while moving to `windowMsgs[W-2..W-1]`.
2. **Step 2 (exact tail subwindow):** Expected `windowMsgs` to be a contiguous slice of `ordered`. Failed because `[U_NEW, A_NEW]` was inserted inside the window.
3. **Step 2.5 (bounded local sequence alignment):** Used fixed-offset alignment `ordered[s + j]` vs. `windowMsgs[j]`. An insertion of 2 elements in the **middle** shifts `U_PIN, A_PIN` by `+2`, invalidating the fixed offset.

**Result:** Step 3 appended the entire window (`6` or `8` messages) every time, producing **42 entries instead of 18**.

---

## 5. Is a Code Change Justified? — **YES (Minimal, Safe Proposal)**

**Smallest safe proposed correction (awaiting your review before implementation):**

1. **Record a lightweight `WeakMap` DOM element token** (or structural `data-node-token`) per mounted message element during traversal so diagnostics can **prove** whether `U_PIN, A_PIN` is the **same live DOM node** across Passes 1 → 314 (zero guessing).
2. **Support a single bounded insertion (gap) before a pinned trailing pair** inside `mergeOrderedWindow()` Step 2.5:
   - Only when the **head** of `windowMsgs` matches a local prefix of the tail (`>= 2` exact matches, e.g., `[U_PREV, A_PREV]`) **AND** the **trailing** pair of `windowMsgs` (`[U_PIN, A_PIN]`) matches the **trailing** pair of `ordered` (identical roles + identical fingerprints + same DOM node if available).
   - Action: **insert** the middle `[U_NEW, A_NEW]` pair right **before** `[U_PIN, A_PIN]` in `ordered`, updating `[U_PIN, A_PIN]`'s `lastSeenScrollTop` and `seenCount` in place instead of appending 6–8 duplicate entries!
   - Never merge globally by content hash. Never collapse genuine repeated turns with different positions.

### Additional Runtime Instrumentation Needed to Independently Verify Live DOM Identity
- Per-element `domNodeToken` (via `WeakMap<Element, number>`) in `dedupDecisions` and `ledger` to confirm whether `U_PIN, A_PIN` is literally the exact same DOM node or a recycled/re-created React node.
- Remove or raise the 500-entry export cap on `dedupDecisions` (or keep a separate unbounded `suspiciousDecisions` array) so passes beyond Pass 119 are never truncated from diagnostics.

*No source files were edited. Awaiting your approval before implementing.*
