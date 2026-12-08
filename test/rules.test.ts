import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  InputError,
  available,
  checkPlan,
  minimumBalance,
  validateAccount,
  type Account,
  type Transaction,
} from "../src/index.ts";

// The numbers below are the reserve and fee fixtures of docs/SPEC.md section 10
// in the SignerReach repository: account A with one additional signer B,
// subentry_count 1, no sponsorship, base reserve 5,000,000, so minBalance is
// 15,000,000. Keys are plain labels because this library treats keys as opaque.

function account(overrides: Partial<Account> = {}): Account {
  return {
    accountId: "A",
    balance: 20_000_100n,
    sellingLiabilities: 0n,
    subentryCount: 1,
    numSponsoring: 0,
    numSponsored: 0,
    baseReserve: 5_000_000n,
    signers: ["B"],
    ...overrides,
  };
}

const addD: Transaction = { id: "add-d", operations: [{ key: "D", weight: 1 }] };

describe("the formulas", () => {
  it("minimum balance is (2 + subentries + sponsoring - sponsored) * base reserve", () => {
    assert.equal(minimumBalance(account()), 15_000_000n);
    // 2 + 3 + 2 - 1 = 6 reserved entries.
    assert.equal(
      minimumBalance(account({ subentryCount: 3, numSponsoring: 2, numSponsored: 1 })),
      30_000_000n,
    );
  });

  it("available is balance - minimum balance - selling liabilities, and can be negative", () => {
    assert.equal(available(account()), 5_000_100n);
    assert.equal(available(account({ sellingLiabilities: 1n })), 5_000_099n);
    assert.equal(available(account({ balance: 14_999_999n })), -1n);
  });
});

describe("adding a signer (R11)", () => {
  it("FX-10a: exactly enough is accepted, and leaves nothing available", () => {
    const r = checkPlan(account(), [addD]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.equal(r.account.balance, 20_000_000n);
    assert.equal(r.account.subentryCount, 2);
    assert.equal(r.account.available, 0n);
    assert.deepEqual(r.account.signers, ["B", "D"]);
    assert.equal(r.allAccepted, true);
  });

  it("FX-10b: one stroop short fails, keeps the fee, and changes nothing else", () => {
    const r = checkPlan(account({ balance: 20_000_099n }), [addD]);
    const t = r.transactions[0];
    assert.equal(t?.outcome, "failed");
    assert.ok(t?.outcome === "failed");
    assert.equal(t.reason, "low_reserve");
    assert.equal(t.shortfall, 1n);
    assert.equal(t.feeCharged, 100n);
    assert.equal(r.account.balance, 19_999_999n);
    assert.equal(r.account.subentryCount, 1);
    assert.deepEqual(r.account.signers, ["B"]);
    assert.equal(r.allAccepted, false);
  });

  it("FX-13: selling liabilities take the reserve", () => {
    const r = checkPlan(account({ sellingLiabilities: 1n }), [addD]);
    assert.equal(r.transactions[0]?.outcome, "failed");
  });

  it("FX-16: at 1000 sub-entries a new signer cannot be added, however rich the account", () => {
    const r = checkPlan(
      account({ balance: 99_999_999_999n, subentryCount: 1000 }),
      [addD],
    );
    const t = r.transactions[0];
    assert.ok(t?.outcome === "failed");
    assert.equal(t.reason, "too_many_subentries");
  });

  it("an account at 20 additional signers cannot add another", () => {
    const signers = Array.from({ length: 20 }, (_, i) => `S${i}`);
    const r = checkPlan(
      account({ balance: 99_999_999_999n, subentryCount: 20, signers }),
      [addD],
    );
    const t = r.transactions[0];
    assert.ok(t?.outcome === "failed");
    assert.equal(t.reason, "too_many_signers");
  });

});

describe("the account's own key (R15)", () => {
  it("is refused at submission, even to remove it, and costs nothing", () => {
    for (const weight of [0, 1]) {
      const r = checkPlan(account(), [{ operations: [{ key: "A", weight }] }]);
      const t = r.transactions[0];
      assert.ok(t?.outcome === "rejected");
      assert.equal(t.reason, "own_key_as_signer");
      assert.equal(t.operationIndex, 0);
      assert.equal(t.feeCharged, 0n);
      assert.equal(r.account.balance, 20_000_100n);
      assert.equal(r.allAccepted, false);
    }
  });

  it("FX-18: the next transaction sees the balance without a fee taken", () => {
    // At 15,000,100 the account can pay one fee of 100 and no more. If the own-key
    // transaction had kept its fee, the second would be rejected.
    const r = checkPlan(account({ balance: 15_000_100n }), [
      { id: "own-key", operations: [{ key: "A", weight: 1 }] },
      { id: "reweight", operations: [{ key: "B", weight: 2 }] },
    ]);
    assert.equal(r.transactions[0]?.outcome, "rejected");
    assert.equal(r.transactions[1]?.outcome, "accepted");
    assert.equal(r.transactions[1]?.availableBefore, 100n);
    assert.equal(r.account.balance, 15_000_000n);
  });

  it("is refused wherever it stands in the transaction, before any operation is tried", () => {
    // Operation 0 would fail for want of a reserve, but the transaction never gets that far.
    const r = checkPlan(account({ balance: 20_000_199n }), [
      { fee: 200n, operations: [{ key: "D", weight: 1 }, { key: "A", weight: 0 }] },
    ]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "rejected");
    assert.equal(t.reason, "own_key_as_signer");
    assert.equal(t.operationIndex, 1);
    assert.equal(r.account.balance, 20_000_199n);
  });

  it("is checked after the fee: an unaffordable bid is reported as the fee, not the key", () => {
    const r = checkPlan(account({ balance: 15_000_099n }), [{ operations: [{ key: "A", weight: 1 }] }]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "rejected");
    assert.equal(t.reason, "insufficient_balance");
    assert.equal(t.shortfall, 1n);
  });
});

describe("changing or removing a signer (R10)", () => {
  it("FX-12: re-weighting an existing signer needs no reserve, only the fee", () => {
    const r = checkPlan(account({ balance: 15_000_100n }), [
      { operations: [{ key: "B", weight: 2 }] },
    ]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.equal(r.account.subentryCount, 1);
    assert.equal(r.account.available, 0n);
  });

  it("weight 0 removes a signer and lowers the sub-entry count", () => {
    const r = checkPlan(account(), [{ operations: [{ key: "B", weight: 0 }] }]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.equal(r.account.subentryCount, 0);
    assert.deepEqual(r.account.signers, []);
  });

  it("weight 0 for a key that is not a signer changes nothing but the fee", () => {
    const r = checkPlan(account(), [{ operations: [{ key: "Z", weight: 0 }] }]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.equal(r.account.subentryCount, 1);
    assert.equal(r.account.balance, 20_000_000n);
  });
});

describe("the fee (R12, R13)", () => {
  it("FX-14: a fee the available balance cannot pay is rejected, and nothing is charged", () => {
    const r = checkPlan(account({ balance: 15_000_099n }), [
      { operations: [{ key: "B", weight: 2 }] },
    ]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "rejected");
    assert.equal(t.shortfall, 1n);
    assert.equal(t.feeCharged, 0n);
    assert.equal(r.account.balance, 15_000_099n);
  });

  it("FX-17: a failed transaction keeps its fee, so the next one can be rejected", () => {
    const r = checkPlan(account({ balance: 15_000_150n }), [
      addD,
      { id: "reweight", operations: [{ key: "B", weight: 2 }] },
    ]);
    assert.equal(r.transactions[0]?.outcome, "failed");
    assert.equal(r.transactions[1]?.outcome, "rejected");
    assert.equal(r.transactions[1]?.availableBefore, 50n);
    assert.equal(r.account.balance, 15_000_050n);
  });

  it("an explicit fee is used as given, and an assumed one is labelled as such", () => {
    const given = checkPlan(account(), [{ fee: 250n, operations: [{ key: "B", weight: 2 }] }]);
    assert.equal(given.transactions[0]?.fee, 250n);
    assert.equal(given.transactions[0]?.feeAssumed, false);
    const assumed = checkPlan(account(), [{ operations: [{ key: "B", weight: 2 }] }]);
    assert.equal(assumed.transactions[0]?.fee, 100n);
    assert.equal(assumed.transactions[0]?.feeAssumed, true);
  });

  it("the default fee is 100 stroops for each operation", () => {
    const r = checkPlan(account(), [
      { operations: [{ key: "B", weight: 2 }, { key: "B", weight: 3 }, { key: "B", weight: 4 }] },
    ]);
    assert.equal(r.transactions[0]?.fee, 300n);
  });

  it("a fee below 100 stroops for each operation is unknown, and evaluation stops", () => {
    const r = checkPlan(account(), [
      { fee: 99n, operations: [{ key: "B", weight: 2 }] },
      addD,
    ]);
    assert.equal(r.transactions.length, 1);
    assert.equal(r.transactions[0]?.outcome, "unknown");
    assert.equal(r.complete, false);
    assert.equal(r.allAccepted, false);
    assert.equal(r.account.balance, 20_000_100n);
  });
});

describe("the fee is a range (R13)", () => {
  const reweight = (fee?: bigint, key = "B", weight = 2): Transaction => ({
    ...(fee === undefined ? {} : { fee }),
    operations: [{ key, weight }],
  });

  it("FX-19: a bid that decides whether the next transaction can pay is undecided", () => {
    // 15,000,250 leaves 250 available. The first bid is 200: the whole bid leaves 50 and
    // the lowest charge (100) leaves 150. The second transaction pays 100, which 150 can
    // cover and 50 cannot.
    const r = checkPlan(account({ balance: 15_000_250n }), [
      { id: "bid-200", fee: 200n, operations: [{ key: "B", weight: 2 }] },
      { id: "next", operations: [{ key: "B", weight: 3 }] },
    ]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    const t = r.transactions[1];
    assert.ok(t?.outcome === "unknown" && t.reason === "fee_charge_changes_outcome");
    assert.deepEqual(t.atWholeBid, { outcome: "rejected", reason: "insufficient_balance" });
    assert.deepEqual(t.atLowestCharge, { outcome: "accepted" });
    assert.equal(t.availableBefore, 50n);
    assert.equal(r.complete, false);
    assert.equal(r.allAccepted, false);
    // The balance shown is the one with the whole bid charged.
    assert.equal(r.account.balance, 15_000_050n);
  });

  it("the same plan is decided when both ends agree", () => {
    for (const balance of [15_000_300n, 15_000_150n]) {
      // 300: accepted at both ends (whole bid leaves 100, lowest leaves 200).
      // 150: tx 1 is itself rejected at both ends (150 < 200) and nothing is charged.
      const r = checkPlan(account({ balance }), [
        { fee: 200n, operations: [{ key: "B", weight: 2 }] },
        { operations: [{ key: "B", weight: 3 }] },
      ]);
      assert.equal(r.complete, true);
      assert.ok(r.transactions.every((t) => t.outcome !== "unknown"));
    }
  });

  it("FX-20: adding a signer with a high bid is affordable at the lowest charge but not the whole bid", () => {
    const r = checkPlan(account({ balance: 20_000_500n }), [{ fee: 1000n, operations: [{ key: "D", weight: 1 }] }]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "unknown" && t.reason === "fee_charge_changes_outcome");
    assert.deepEqual(t.atLowestCharge, { outcome: "accepted" });
    assert.deepEqual(t.atWholeBid, { outcome: "failed", reason: "low_reserve", operationIndex: 0 });
  });

  it("the boundaries of that bid to the stroop", () => {
    const outcome = (balance: bigint) => {
      const r = checkPlan(account({ balance }), [{ fee: 1000n, operations: [{ key: "D", weight: 1 }] }]);
      const t = r.transactions[0];
      return t?.outcome === "unknown" && t.reason === "fee_charge_changes_outcome"
        ? `unknown:${t.atLowestCharge.outcome}/${t.atWholeBid.outcome}`
        : t?.outcome;
    };
    // Below the lowest charge plus a reserve it fails at both ends; between that
    // and the whole bid plus a reserve the two ends differ; from there it is accepted.
    assert.equal(outcome(20_000_099n), "failed");
    assert.equal(outcome(20_000_100n), "unknown:accepted/failed");
    assert.equal(outcome(20_000_999n), "unknown:accepted/failed");
    assert.equal(outcome(20_001_000n), "accepted");
    // A bid of 1000 is not affordable at 15,000,999 at either end.
    assert.equal(checkPlan(account({ balance: 15_000_999n }), [reweight(1000n)]).transactions[0]?.outcome, "rejected");
  });

  it("FX-21: at the exact balance the whole bid is covered and the result is decided", () => {
    const r = checkPlan(account({ balance: 20_001_000n }), [{ fee: 1000n, operations: [{ key: "D", weight: 1 }] }]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.equal(r.account.available, 0n);
  });

  it("a bid at the minimum, or no fee, has one charge and is unchanged", () => {
    for (const fee of [undefined, 100n]) {
      const r = checkPlan(account({ balance: 20_000_100n }), [{ ...(fee === undefined ? {} : { fee }), operations: [{ key: "D", weight: 1 }] }]);
      assert.equal(r.transactions[0]?.outcome, "accepted");
    }
    const two = checkPlan(account({ balance: 20_000_200n }), [
      { fee: 200n, operations: [{ key: "D", weight: 1 }, { key: "B", weight: 0 }] },
    ]);
    assert.equal(two.transactions[0]?.outcome, "accepted");
  });

  it("the lowest charge is 100 for each operation, not 100 for the transaction", () => {
    // Two operations, so the lowest charge is 200 and a bid of 300 spans 200 to 300.
    // Adding D first needs a full reserve to be left after the fee.
    const outcome = (balance: bigint) => {
      const r = checkPlan(account({ balance }), [
        { fee: 300n, operations: [{ key: "D", weight: 1 }, { key: "B", weight: 0 }] },
      ]);
      const t = r.transactions[0];
      return t?.outcome === "unknown" ? "unknown" : t?.outcome;
    };
    assert.equal(outcome(20_000_199n), "failed"); // short at 200 as well as at 300
    assert.equal(outcome(20_000_200n), "unknown"); // enough only if 200 is charged
    assert.equal(outcome(20_000_299n), "unknown");
    assert.equal(outcome(20_000_300n), "accepted"); // enough even if 300 is charged
  });

  it("two ends that fail at different operations are undecided, even for the same reason", () => {
    // Adding D then E at 20,000,500 with a bid of 1000 (lowest charge 200): at the whole
    // bid D already lacks a reserve (operation 0); at the lowest charge D fits and E
    // does not (operation 1). Both are op_low_reserve, but not the same failure.
    const r = checkPlan(account({ balance: 20_000_500n }), [
      { fee: 1000n, operations: [{ key: "D", weight: 1 }, { key: "E", weight: 1 }] },
    ]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "unknown" && t.reason === "fee_charge_changes_outcome");
    assert.deepEqual(t.atWholeBid, { outcome: "failed", reason: "low_reserve", operationIndex: 0 });
    assert.deepEqual(t.atLowestCharge, { outcome: "failed", reason: "low_reserve", operationIndex: 1 });
  });

  it("later transactions are not evaluated after an undecided one", () => {
    const r = checkPlan(account({ balance: 15_000_250n }), [
      { fee: 200n, operations: [{ key: "B", weight: 2 }] },
      { operations: [{ key: "B", weight: 3 }] },
      { operations: [{ key: "B", weight: 4 }] },
    ]);
    assert.equal(r.transactions.length, 2);
    assert.equal(r.complete, false);
  });

  it("an own-key transaction is the same at every charge, so a high bid does not make it undecided", () => {
    const r = checkPlan(account({ balance: 15_001_000n }), [
      { fee: 1000n, operations: [{ key: "A", weight: 1 }] },
    ]);
    assert.equal(r.transactions[0]?.outcome, "rejected");
    assert.equal(r.complete, true);
  });
});

describe("order of operations (R14)", () => {
  const swap = (order: "remove-first" | "add-first"): Transaction => ({
    fee: 200n,
    operations:
      order === "remove-first"
        ? [{ key: "C", weight: 0 }, { key: "D", weight: 1 }]
        : [{ key: "D", weight: 1 }, { key: "C", weight: 0 }],
  });
  const full = account({ balance: 20_000_200n, subentryCount: 2, signers: ["B", "C"] });

  it("FX-11a: remove then add fits at the boundary", () => {
    const r = checkPlan(full, [swap("remove-first")]);
    assert.equal(r.transactions[0]?.outcome, "accepted");
    assert.deepEqual(r.account.signers, ["B", "D"]);
    assert.equal(r.account.available, 0n);
  });

  it("FX-11b: add then remove fails at the same balance, and the removal does not rescue it", () => {
    const r = checkPlan(full, [swap("add-first")]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "failed");
    assert.equal(t.reason, "low_reserve");
    assert.equal(t.operationIndex, 0);
    assert.deepEqual(r.account.signers, ["B", "C"]);
  });

  it("a failure in a later operation undoes the earlier ones in the same transaction", () => {
    // 300 available pays the 300 fee. Removing C frees a reserve, adding D uses
    // it, and adding E has nothing left: the third operation fails, so the
    // removal and the first addition are undone and only the fee is lost.
    const r = checkPlan({ ...full, balance: 20_000_300n }, [
      { fee: 300n, operations: [{ key: "C", weight: 0 }, { key: "D", weight: 1 }, { key: "E", weight: 1 }] },
    ]);
    const t = r.transactions[0];
    assert.ok(t?.outcome === "failed");
    assert.equal(t.reason, "low_reserve");
    assert.equal(t.operationIndex, 2);
    assert.deepEqual(r.account.signers, ["B", "C"]);
    assert.equal(r.account.subentryCount, 2);
    assert.equal(r.account.balance, 20_000_000n);
  });
});

describe("refusing input Stellar could not hold", () => {
  const refused = (a: Partial<Account>) => () => checkPlan(account(a), [addD]);

  it("refuses negative amounts, liabilities above the balance and a zero base reserve", () => {
    assert.throws(refused({ balance: -1n }), InputError);
    assert.throws(refused({ sellingLiabilities: 20_000_101n }), InputError);
    assert.throws(refused({ baseReserve: 0n }), InputError);
  });

  it("refuses more than 1000 sub-entries and fewer sub-entries than signers", () => {
    assert.throws(refused({ subentryCount: 1001 }), InputError);
    assert.throws(refused({ subentryCount: 0, signers: ["B"] }), InputError);
  });

  it("refuses sponsorship counts that leave a negative number of entries", () => {
    assert.throws(refused({ subentryCount: 0, signers: [], numSponsored: 3 }), InputError);
  });

  it("refuses an amount that is not a bigint, so a float can never sneak in", () => {
    assert.throws(refused({ balance: 20_000_100 as unknown as bigint }), InputError);
  });

  it("refuses a weight above 255, a fractional weight and an empty transaction", () => {
    assert.throws(() => checkPlan(account(), [{ operations: [{ key: "D", weight: 256 }] }]), InputError);
    assert.throws(() => checkPlan(account(), [{ operations: [{ key: "D", weight: 1.5 }] }]), InputError);
    assert.throws(() => checkPlan(account(), [{ operations: [] }]), InputError);
  });

  it("refuses a fee outside 1 to 4294967295", () => {
    assert.throws(() => checkPlan(account(), [{ fee: 0n, operations: [{ key: "D", weight: 1 }] }]), InputError);
    assert.throws(
      () => checkPlan(account(), [{ fee: 4294967296n, operations: [{ key: "D", weight: 1 }] }]),
      InputError,
    );
  });

  it("does not change the account it was given", () => {
    const a = account();
    const before = JSON.stringify(a, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    checkPlan(a, [addD]);
    assert.equal(JSON.stringify(a, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), before);
  });
});

describe("limits on one transaction, at their exact edges", () => {
  // A rich account, so that the balance never decides the result.
  const rich = account({ balance: 99_999_999_999n });
  const ops = (n: number) => Array.from({ length: n }, () => ({ key: "B", weight: 2 }));

  it("100 operations is the most a transaction can hold, and its assumed fee is 10,000", () => {
    const t = checkPlan(rich, [{ operations: ops(100) }]).transactions[0];
    assert.equal(t?.outcome, "accepted");
    assert.equal(t?.fee, 10_000n);
  });

  it("101 operations is refused", () => {
    assert.throws(() => checkPlan(rich, [{ operations: ops(101) }]), InputError);
  });

  it("the largest legal fee, 4294967295 stroops, is accepted and used as given", () => {
    const t = checkPlan(rich, [{ fee: 4294967295n, operations: ops(1) }]).transactions[0];
    assert.equal(t?.outcome, "accepted");
    assert.equal(t?.fee, 4294967295n);
  });

  it("one stroop above the largest legal fee is refused", () => {
    assert.throws(() => checkPlan(rich, [{ fee: 4294967296n, operations: ops(1) }]), InputError);
  });

  it("the smallest legal fee, 1 stroop, is not an error: it is below the minimum, so unknown", () => {
    const t = checkPlan(rich, [{ fee: 1n, operations: ops(1) }]).transactions[0];
    assert.ok(t?.outcome === "unknown");
    assert.equal(t.reason, "fee_below_assumed_minimum");
  });

  it("100 operations at a fee of 100 is below the minimum of 10,000, so unknown and not an error", () => {
    const t = checkPlan(rich, [{ fee: 100n, operations: ops(100) }]).transactions[0];
    assert.ok(t?.outcome === "unknown");
    assert.equal(t.reason, "fee_below_assumed_minimum");
  });
});

describe("account limits, at their exact edges", () => {
  const MAX = 2n ** 63n - 1n;
  const signers = (n: number) => Array.from({ length: n }, (_, i) => `S${i}`);
  const accepts = (overrides: Partial<Account>) => assert.doesNotThrow(() => validateAccount(account(overrides)));
  const refuses = (overrides: Partial<Account>, message: RegExp) =>
    assert.throws(() => validateAccount(account(overrides)), (e: unknown) => e instanceof InputError && message.test(e.message));

  it("the largest amount Stellar can hold is accepted, one more is refused", () => {
    accepts({ balance: MAX });
    refuses({ balance: MAX + 1n }, /signed 64-bit/);
    accepts({ baseReserve: MAX });
    refuses({ baseReserve: MAX + 1n }, /signed 64-bit/);
  });

  it("selling liabilities equal to the balance are accepted, one more is refused", () => {
    accepts({ sellingLiabilities: 20_000_100n });
    refuses({ sellingLiabilities: 20_000_101n }, /selling liabilities/);
  });

  it("a base reserve of 1 stroop is accepted, 0 is refused", () => {
    accepts({ baseReserve: 1n });
    refuses({ baseReserve: 0n }, /base reserve/);
  });

  it("1000 sub-entries is accepted, 1001 is refused", () => {
    accepts({ subentryCount: 1000 });
    refuses({ subentryCount: 1001 }, /above 1000/);
  });

  it("20 additional signers is accepted, 21 is refused", () => {
    accepts({ signers: signers(20), subentryCount: 20 });
    refuses({ signers: signers(21), subentryCount: 21 }, /at most 20/);
  });

  it("a sub-entry count equal to the number of signers is accepted, one fewer is refused", () => {
    accepts({ signers: ["B"], subentryCount: 1 });
    refuses({ signers: ["B"], subentryCount: 0 }, /below the number of additional signers/);
  });

  it("sponsorship that leaves exactly 0 reserved entries is accepted, -1 is refused", () => {
    accepts({ subentryCount: 0, signers: [], numSponsored: 2 });
    refuses({ subentryCount: 0, signers: [], numSponsored: 3 }, /negative number of reserved entries/);
  });

  it("a count is a whole number up to 4294967295: that is accepted, 4294967296, -1 and 1.5 are refused", () => {
    accepts({ numSponsoring: 4294967295 });
    refuses({ numSponsoring: 4294967296 }, /numSponsoring must be a whole number/);
    refuses({ numSponsoring: -1 }, /numSponsoring must be a whole number/);
    refuses({ numSponsoring: 1.5 }, /numSponsoring must be a whole number/);
  });

  it("the account's own key, a repeated signer and an empty key are refused as signers", () => {
    refuses({ signers: ["A"], subentryCount: 1 }, /own key/);
    refuses({ signers: ["B", "B"], subentryCount: 2 }, /listed twice/);
    refuses({ signers: [""], subentryCount: 1 }, /non-empty string/);
    refuses({ accountId: "" }, /accountId/);
  });
});
