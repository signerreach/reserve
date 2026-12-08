import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPlan } from "../../src/index.ts";
import { toLibraryPlan } from "./compare.mjs";
import { buildCases, keyNames, setupFee, stateOf } from "./cases.mjs";

const BASE = 5_000_000n;
const cases = buildCases(BASE, 100n);

// A stand-in public key for each name; the library treats keys as opaque strings.
const keyOf = (name) => (name === "A" ? "ACCOUNT" : `KEY-${name}`);

function syntheticAccount(spec) {
  const state = stateOf(spec);
  return {
    accountId: "ACCOUNT",
    balance: spec.target,
    sellingLiabilities: state.selling,
    subentryCount: state.subentries,
    numSponsoring: state.sponsoring,
    numSponsored: state.sponsored,
    baseReserve: BASE,
    signers: spec.signers.map(keyOf),
  };
}

describe("the case table", () => {
  it("has the cases of tiers 1, 2 and 3, with unique ids", () => {
    assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
    assert.equal(cases.filter((c) => c.tier === 1).length, 28);
    assert.equal(cases.filter((c) => c.tier === 2).length, 5);
    assert.equal(cases.filter((c) => c.tier === 3).length, 11);
  });

  it("can be set up: every target covers the minimum balance of its final state, and starting balances are valid", () => {
    for (const c of cases) {
      const s = stateOf(c);
      const minimum = BigInt(2 + s.subentries + s.sponsoring - s.sponsored) * BASE + s.selling;
      assert.ok(c.target >= minimum, `${c.id}: target ${c.target} is below its minimum balance ${minimum}`);
      assert.ok(c.target + setupFee(c) >= 10_000_000n, `${c.id}: createAccount needs at least 1 XLM`);
      assert.ok(c.signers.length <= 20, `${c.id}: more than 20 signers`);
      assert.ok(s.subentries >= c.signers.length, `${c.id}: fewer sub-entries than signers`);
    }
  });

  it("tier 3 setups say how they reach the state they promise", () => {
    for (const c of cases.filter((x) => x.tier === 3)) {
      const s = stateOf(c);
      const kind = c.setup.kind;
      // Data entries, plus the case's signers when it has any (each signer is a sub-entry).
      if (kind === "data") assert.equal(s.subentries, c.setup.count + c.signers.length, c.id);
      if (kind === "liabilities") {
        assert.equal(s.subentries, 2, c.id); // a trust line and an offer
        assert.equal(s.selling, c.setup.amount, c.id);
      }
      if (kind === "sponsor") assert.deepEqual([s.subentries, s.sponsoring, s.sponsored], [0, 1, 0], c.id);
      if (kind === "sponsored") assert.deepEqual([s.subentries, s.sponsoring, s.sponsored], [1, 0, 1], c.id);
    }
  });

  it("the sponsored account pays no setup fee, because the sponsor's transaction does", () => {
    assert.equal(setupFee(cases.find((c) => c.id === "spons-sponsored-exact")), 0n);
    assert.equal(setupFee(cases.find((c) => c.id === "spons-sponsor-exact")), 300n);
    assert.equal(setupFee(cases.find((c) => c.id === "liab-exact")), 200n);
    assert.equal(setupFee(cases.find((c) => c.id === "sub999-exact")), 99_900n);
  });

  it("every explicit bid divides evenly across its operations (the SDK takes a fee per operation)", () => {
    for (const c of cases) {
      for (const t of c.plan) {
        assert.ok(t.ops.length >= 1 && t.ops.length <= 100, `${c.id}/${t.id}: operation count`);
        if (t.bid !== undefined) assert.equal(t.bid % BigInt(t.ops.length), 0n, `${c.id}/${t.id}: bid`);
      }
    }
  });

  it("uses only names it can resolve", () => {
    for (const c of cases) {
      const known = new Set(["A", ...keyNames(c)]);
      for (const t of c.plan) for (const op of t.ops) assert.ok(known.has(op.key), `${c.id}: ${op.key}`);
    }
  });

  it("the library's prediction agrees with what the specification says, case by case", () => {
    for (const c of cases.filter((x) => x.spec)) {
      const result = checkPlan(syntheticAccount(c), toLibraryPlan(c, keyOf));
      assert.equal(result.transactions.length, c.spec.length, `${c.id}: transaction count`);
      c.spec.forEach((want, i) => {
        const got = result.transactions[i];
        assert.equal(got.outcome, want.outcome, `${c.id}[${i}]: outcome`);
        if (want.reason) assert.equal(got.reason, want.reason, `${c.id}[${i}]: reason`);
      });
    }
  });

  it("the observation cases have no specification expectation, so nothing is assumed", () => {
    const observed = cases.filter((c) => !c.spec);
    assert.deepEqual(
      observed.map((c) => c.id).sort(),
      [
        "fee-bid-1000-avail-1000",
        "fee-bid-1000-avail-1001",
        "fee-bid-1000-avail-500",
        "fee-bid-1000-avail-999",
        "fee-bid-101-avail-100",
        "fee-bid-101-avail-101",
        "fee-bid-1000-undecided",
        "fee-bid-1000-undecided-two-ops",
        "fee-bid-below-minimum",
      ].sort(),
    );
  });

  it("the below-minimum bid and the two undecided bids are the only cases where the library says unknown", () => {
    const unknownIds = ["fee-bid-below-minimum", "fee-bid-1000-undecided", "fee-bid-1000-undecided-two-ops"];
    for (const id of unknownIds) {
      const c = cases.find((x) => x.id === id);
      const result = checkPlan(syntheticAccount(c), toLibraryPlan(c, keyOf));
      assert.equal(result.transactions[0].outcome, "unknown", id);
      assert.equal(result.complete, false, id);
    }
    for (const other of cases.filter((x) => !unknownIds.includes(x.id))) {
      const r = checkPlan(syntheticAccount(other), toLibraryPlan(other, keyOf));
      assert.ok(r.complete, `${other.id} should be fully evaluated`);
    }
  });

  it("the undecided bids are unknown because the two ends of the fee range disagree (R13), and the two ends are the ones the issue names", () => {
    const one = cases.find((x) => x.id === "fee-bid-1000-undecided");
    const t1 = checkPlan(syntheticAccount(one), toLibraryPlan(one, keyOf)).transactions[0];
    assert.equal(t1.reason, "fee_charge_changes_outcome");
    assert.deepEqual(t1.atLowestCharge, { outcome: "accepted" });
    assert.deepEqual(t1.atWholeBid, { outcome: "failed", reason: "low_reserve", operationIndex: 0 });

    const two = cases.find((x) => x.id === "fee-bid-1000-undecided-two-ops");
    const t2 = checkPlan(syntheticAccount(two), toLibraryPlan(two, keyOf)).transactions[0];
    assert.equal(t2.reason, "fee_charge_changes_outcome");
    // The same reason at both ends, but not the same operation.
    assert.deepEqual(t2.atLowestCharge, { outcome: "failed", reason: "low_reserve", operationIndex: 1 });
    assert.deepEqual(t2.atWholeBid, { outcome: "failed", reason: "low_reserve", operationIndex: 0 });
  });

  it("cap-both-limits reaches 1000 sub-entries with 20 of them signers, so both limits apply to a 21st signer", () => {
    const c = cases.find((x) => x.id === "cap-both-limits");
    assert.equal(c.signers.length, 20);
    assert.equal(c.setup.count + c.signers.length, 1000);
    assert.equal(stateOf(c).subentries, 1000);
    // The account pays for the signers as well as the data entries while it is set up.
    assert.equal(setupFee(c), 100n * 1000n);
    // The library puts the signer limit first (R11), and the case's expectation says the same.
    const t = checkPlan(syntheticAccount(c), toLibraryPlan(c, keyOf)).transactions[0];
    assert.equal(t.outcome, "failed");
    assert.equal(t.reason, "too_many_signers");
    assert.deepEqual(c.spec, [{ outcome: "failed", reason: "too_many_signers" }]);
  });

  it("a data setup without signers costs what it did before", () => {
    const c = cases.find((x) => x.id === "sub1000-rich");
    assert.equal(c.signers.length, 0);
    assert.equal(setupFee(c), 100n * 1000n);
  });

  it("the undecided cases sit one reserve and 500 stroops above the minimum, so a bid of 1000 cannot be paid in full from the room above the reserve", () => {
    for (const id of ["fee-bid-1000-undecided", "fee-bid-1000-undecided-two-ops"]) {
      const c = cases.find((x) => x.id === id);
      assert.equal(c.target, 15_000_000n + BASE + 500n, id);
      assert.equal(c.plan[0].bid, 1000n, id);
    }
  });

  it("covers both sides of each boundary it names", () => {
    const outcomes = Object.fromEntries(
      cases.map((c) => [c.id, checkPlan(syntheticAccount(c), toLibraryPlan(c, keyOf)).transactions.map((t) => t.outcome)]),
    );
    assert.deepEqual(outcomes["sr-fx-10a"], ["accepted"]);
    assert.deepEqual(outcomes["sr-fx-10b"], ["failed"]);
    assert.deepEqual(outcomes["three-ops-avail-299"], ["rejected"]);
    assert.deepEqual(outcomes["three-ops-avail-300"], ["accepted"]);
    assert.deepEqual(outcomes["fee-bid-101-avail-100"], ["rejected"]);
    assert.deepEqual(outcomes["fee-bid-101-avail-101"], ["accepted"]);
    assert.deepEqual(outcomes["fee-bid-1000-avail-999"], ["rejected"]);
    assert.deepEqual(outcomes["fee-bid-1000-avail-1000"], ["accepted"]);
  });
});
