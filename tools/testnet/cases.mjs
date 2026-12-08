// The Testnet cases, tiers 1, 2 and 3. Each case is data: how to set the account up,
// the exact balance it must reach, the plan, and (where the SignerReach
// specification says what should happen) the expected result, typed by hand.
//
// `spec` is what docs/SPEC.md of SignerReach says. It is NOT read from the
// library. A case without `spec` is an observation: the library's prediction and
// the network's answer are both recorded, and nothing is assumed in advance.
//
// Keys are names. "A" is the account under test. Every other name is a fresh
// key made for the case; only its public key is ever used.
//
// Tiers 1 and 2 are signer changes. Tier 3 rests on state that is built with other
// operations first (data entries, an offer, a sponsorship); see `setup` and `state`.

const names = (n) => Array.from({ length: n }, (_, i) => `S${i + 1}`);
const add = (key, weight = 1) => ({ key, weight });
const remove = (key) => ({ key, weight: 0 });
const reweight = (key, weight) => ({ key, weight });
const tx = (id, ops, bid) => ({ id, ops, ...(bid === undefined ? {} : { bid }) });
const accepted = { outcome: "accepted" };
const lowReserve = { outcome: "failed", reason: "low_reserve" };
const insufficient = { outcome: "rejected", reason: "insufficient_balance" };

export function buildCases(base = 5_000_000n, fee = 100n) {
  // The balance at which an account with `n` sub-entries is exactly at its minimum.
  const min = (n) => BigInt(2 + n) * base;
  const cases = [];
  const push = (c) => cases.push({ observeOnly: false, ...c });

  // ---- Tier 1: the seven cases SignerReach recorded on 2026-11-23, as a baseline.
  push({ id: "sr-fx-10a", tier: 1, what: "add a signer with exactly one reserve and the fee available",
    signers: ["B"], target: min(1) + base + fee, plan: [tx("add-d", [add("D")])], spec: [accepted] });
  push({ id: "sr-fx-10b", tier: 1, what: "the same, one stroop short",
    signers: ["B"], target: min(1) + base + fee - 1n, plan: [tx("add-d", [add("D")])], spec: [lowReserve] });
  push({ id: "sr-fx-11a", tier: 1, what: "remove one signer, then add one, at the boundary",
    signers: ["B", "C"], target: min(2) + 2n * fee, plan: [tx("swap", [remove("C"), add("D")])], spec: [accepted] });
  push({ id: "sr-fx-11b", tier: 1, what: "add one signer, then remove one, at the same balance",
    signers: ["B", "C"], target: min(2) + 2n * fee, plan: [tx("swap", [add("D"), remove("C")])], spec: [lowReserve] });
  push({ id: "sr-fx-12", tier: 1, what: "re-weight an existing signer with only the fee available",
    signers: ["B"], target: min(1) + fee, plan: [tx("reweight", [reweight("B", 2)])], spec: [accepted] });
  push({ id: "sr-fx-14", tier: 1, what: "the fee is one stroop more than is available",
    signers: ["B"], target: min(1) + fee - 1n, plan: [tx("reweight", [reweight("B", 2)])], spec: [insufficient] });
  push({ id: "sr-fx-17", tier: 1, what: "a failed transaction keeps its fee, so the next one is rejected",
    signers: ["B"], target: min(1) + fee + 50n,
    plan: [tx("add-d", [add("D")]), tx("reweight", [reweight("B", 2)])], spec: [lowReserve, insufficient] });

  // ---- Tier 1: the reserve boundary at other sub-entry counts.
  for (const n of [0, 2, 5]) {
    push({ id: `sweep-n${n}-exact`, tier: 1, what: `add a signer at the exact boundary with ${n} sub-entries`,
      signers: names(n), target: min(n) + base + fee, plan: [tx("add-d", [add("D")])], spec: [accepted] });
    push({ id: `sweep-n${n}-short`, tier: 1, what: `the same, one stroop short, with ${n} sub-entries`,
      signers: names(n), target: min(n) + base + fee - 1n, plan: [tx("add-d", [add("D")])], spec: [lowReserve] });
  }

  // ---- Tier 1: fee bid against fee charged. The specification does not say, so
  // there is no `spec`: these are observations. A bid is the whole fee of the
  // transaction; with one operation, it is also the fee for that operation.
  for (const [bid, available] of [[101n, 100n], [101n, 101n], [1000n, 500n], [1000n, 999n], [1000n, 1000n], [1000n, 1001n]]) {
    push({ id: `fee-bid-${bid}-avail-${available}`, tier: 1,
      what: `a bid of ${bid} stroops with ${available} available (re-weighting needs no reserve)`,
      signers: ["B"], target: min(1) + available, plan: [tx("reweight", [reweight("B", 2)], bid)] });
  }

  // ---- Tier 1: a bid whose outcome depends on the fee the network charges (R13). Between
  // the lowest charge (100 stroops for each operation) and the whole bid the plan comes out
  // differently, so the library says `unknown`. Nothing is predicted: these record what the
  // network did, so that a reader can see which end of the range it took. The library's
  // result has never been run on a network before these cases.
  push({ id: "fee-bid-1000-undecided", tier: 1, observeOnly: true,
    what: "add a signer with a bid of 1000 and 500 stroops of room above the reserve: accepted if 100 is charged, failed if 1000 is",
    signers: ["B"], target: min(1) + base + 500n, plan: [tx("add-d", [add("D")], 1000n)] });
  push({ id: "fee-bid-1000-undecided-two-ops", tier: 1, observeOnly: true,
    what: "add two signers with a bid of 1000: the two ends fail at different operations (1 at the lowest charge, 0 at the whole bid)",
    signers: ["B"], target: min(1) + base + 500n, plan: [tx("add-d-e", [add("D"), add("E")], 1000n)] });

  // ---- Tier 1: a fee for three operations.
  for (const [available, expected] of [[299n, insufficient], [300n, accepted]]) {
    push({ id: `three-ops-avail-${available}`, tier: 1, what: `three operations, fee 300, ${available} available`,
      signers: ["B"], target: min(1) + available,
      plan: [tx("three", [reweight("B", 2), reweight("B", 3), reweight("B", 4)])], spec: [expected] });
  }

  // ---- Tier 1: other rules.
  push({ id: "own-key-add", tier: 1, what: "name the account's own key as a signer",
    signers: ["B"], target: min(1) + base + 10n * fee, plan: [tx("own", [add("A")])],
    spec: [{ outcome: "rejected", reason: "own_key_as_signer" }] });
  push({ id: "own-key-remove", tier: 1, what: "remove the account's own key (weight 0)",
    signers: ["B"], target: min(1) + base + 10n * fee, plan: [tx("own", [remove("A")])],
    spec: [{ outcome: "rejected", reason: "own_key_as_signer" }] });
  push({ id: "weight-0-non-signer", tier: 1, what: "weight 0 for a key that is not a signer changes nothing",
    signers: ["B"], target: min(1) + fee, plan: [tx("noop", [remove("Z")])], spec: [accepted] });
  push({ id: "rollback-3-ops", tier: 1, what: "the third operation fails, so the first two must not take effect",
    signers: ["B", "C"], target: min(2) + 3n * fee,
    plan: [tx("three", [remove("C"), add("D"), add("E")])], spec: [lowReserve] });
  push({ id: "fee-bid-below-minimum", tier: 1, observeOnly: true,
    what: "a bid of 99 stroops: the library says unknown, so only the network's answer is recorded",
    signers: ["B"], target: min(1) + 10n * fee, plan: [tx("low", [reweight("B", 2)], 99n)] });

  // ---- Tier 2: the signer limit.
  push({ id: "cap-21st-ample", tier: 2, what: "20 signers, a 21st with plenty of balance",
    signers: names(20), target: min(20) + base + 10n * fee, plan: [tx("add-d", [add("D")])],
    spec: [{ outcome: "failed", reason: "too_many_signers" }] });
  push({ id: "cap-21st-lowbal", tier: 2,
    what: "20 signers, a 21st with too little balance: which error comes first? (source reading only)",
    signers: names(20), target: min(20) + fee, plan: [tx("add-d", [add("D")])],
    spec: [{ outcome: "failed", reason: "too_many_signers" }] });
  push({ id: "cap-19-exact", tier: 2, what: "19 signers, the 20th at the exact reserve boundary",
    signers: names(19), target: min(19) + base + fee, plan: [tx("add-d", [add("D")])], spec: [accepted] });
  push({ id: "cap-19-short", tier: 2, what: "the same, one stroop short",
    signers: names(19), target: min(19) + base + fee - 1n, plan: [tx("add-d", [add("D")])], spec: [lowReserve] });
  push({ id: "cap-20-swap", tier: 2, what: "20 signers: remove one, then add one, in a single transaction",
    signers: names(20), target: min(20) + 2n * fee, plan: [tx("swap", [remove("S1"), add("D")])], spec: [accepted] });

  // ---- Tier 3: rules that were from the stellar-core source only. Each case's setup
  // builds the state with ordinary operations; `state` is what the account must look
  // like when read back, or the case is unusable. `setup.kind` says how.
  const add3 = (id, what, setup, state, target, expected) =>
    push({ id, tier: 3, what, signers: [], setup, state: { selling: 0n, sponsoring: 0, sponsored: 0, ...state },
      target, plan: [tx("add-d", [add("D")])], spec: [expected] });

  // The 1000 sub-entry limit, with 1000 or 999 data entries (a data entry is a sub-entry).
  add3("sub1000-rich", "1000 sub-entries, plenty of balance: the limit, not the reserve, stops a new signer",
    { kind: "data", count: 1000 }, { subentries: 1000 }, min(1000) + base + 10n * fee,
    { outcome: "failed", reason: "too_many_subentries" });
  add3("sub1000-low", "1000 sub-entries and less than a reserve available: which error comes first? (source reading only)",
    { kind: "data", count: 1000 }, { subentries: 1000 }, min(1000) + fee,
    { outcome: "failed", reason: "too_many_subentries" });
  add3("sub999-exact", "999 sub-entries, the 1000th at the exact reserve boundary",
    { kind: "data", count: 999 }, { subentries: 999 }, min(999) + base + fee, accepted);
  add3("sub999-short", "the same, one stroop short",
    { kind: "data", count: 999 }, { subentries: 999 }, min(999) + base + fee - 1n, lowReserve);

  // Both limits at once: 20 signers and 1000 sub-entries (980 data entries and the 20 signers).
  // A 21st signer hits the signer limit and the sub-entry limit together, and the network
  // reports one of them. Which one is from the stellar-core source only so far; the library
  // and SignerReach's specification say the signer limit comes first (R11).
  push({ id: "cap-both-limits", tier: 3,
    what: "20 signers and 1000 sub-entries at once, plenty of balance: which limit does the network report for a 21st signer? (source reading only)",
    signers: names(20), setup: { kind: "data", count: 980 },
    state: { subentries: 1000, selling: 0n, sponsoring: 0, sponsored: 0 },
    target: min(1000) + base + 10n * fee, plan: [tx("add-d", [add("D")])],
    spec: [{ outcome: "failed", reason: "too_many_signers" }] });

  // Selling liabilities: a trust line (1 sub-entry) and an offer to sell 0.1 XLM (1 sub-entry
  // and 1,000,000 stroops of selling liabilities) take that much of the available balance.
  const liabilities = 1_000_000n;
  add3("liab-exact", "selling liabilities of 1,000,000 stroops are taken out of the available balance: exactly enough",
    { kind: "liabilities", amount: liabilities }, { subentries: 2, selling: liabilities },
    min(2) + liabilities + base + fee, accepted);
  add3("liab-short", "the same, one stroop short",
    { kind: "liabilities", amount: liabilities }, { subentries: 2, selling: liabilities },
    min(2) + liabilities + base + fee - 1n, lowReserve);

  // Sponsorship: an account that sponsors one entry for another has a minimum balance one
  // reserve higher; the account whose entry is sponsored has one reserve lower.
  add3("spons-sponsor-exact", "an account that sponsors another's data entry: its minimum is one reserve higher, exactly enough",
    { kind: "sponsor" }, { subentries: 0, sponsoring: 1 }, min(0) + base + base + fee, accepted);
  add3("spons-sponsor-short", "the same, one stroop short",
    { kind: "sponsor" }, { subentries: 0, sponsoring: 1 }, min(0) + base + base + fee - 1n, lowReserve);
  add3("spons-sponsored-exact", "an account whose data entry is sponsored: its minimum is one reserve lower, exactly enough",
    { kind: "sponsored" }, { subentries: 1, sponsored: 1 }, min(1) - base + base + fee, accepted);
  add3("spons-sponsored-short", "the same, one stroop short",
    { kind: "sponsored" }, { subentries: 1, sponsored: 1 }, min(1) - base + base + fee - 1n, lowReserve);

  return cases;
}

/** Every key name a case uses, other than the account itself. */
export function keyNames(spec) {
  const used = new Set(spec.signers);
  for (const t of spec.plan) for (const op of t.ops) used.add(op.key);
  used.delete("A");
  return [...used];
}

/** What the account must look like when read back after setup. */
export function stateOf(spec) {
  return spec.state ?? { subentries: spec.signers.length, selling: 0n, sponsoring: 0, sponsored: 0 };
}

/** The stroops of fees the account under test itself pays during setup. */
export function setupFee(spec, fee = 100n) {
  if (spec.setup) {
    // A data setup also adds the case's signers, one operation each.
    const ops = { data: spec.setup.count + spec.signers.length, liabilities: 2, sponsor: 3, sponsored: 0 }[spec.setup.kind];
    return fee * BigInt(ops);
  }
  return fee * BigInt(spec.signers.length);
}
