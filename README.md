# reserve

**Experimental companion library to [SignerReach](https://github.com/signerreach/signerreach).
It is published to npm as an experimental `0.x` package so that it can be tried, and external
user demand has not yet been established. The project is being evaluated as a lightweight way
for TypeScript applications to check reserve and fee constraints before submitting supported
signer-change transactions.**

- [The problem](#the-problem)
- [What this project proposes](#what-this-project-proposes)
- [Scope and limitations](#scope-and-limitations)
- [Relationship to SignerReach](#relationship-to-signerreach)
- [Architecture](#architecture)
- [Install](#install)
- [Usage](#usage)
- [The rules, and how fees are modelled](#the-rules-and-how-fees-are-modelled)
- [What it does not do](#what-it-does-not-do)
- [Evidence and how much to trust it](#evidence-and-how-much-to-trust-it)
- [Known differences from the network](#known-differences-from-the-network)
- [Develop](#develop)
- [Status and licence](#status-and-licence)

## The problem

On Stellar, an account must keep a minimum balance that grows with every entry it holds:
signers, trust lines, offers and data entries each add one base reserve, and sponsorship
moves reserves between accounts. A transaction that adds a signer can therefore carry every
signature it needs and still fail, because the account cannot afford the extra reserve. The
network includes such a transaction in a ledger, fails it with `op_low_reserve`, and still
charges its fee.

This is not hypothetical. On Testnet on 2026-11-20, a plan that SignerReach's checker had
called safe failed this way at ledger 5831809 and paid its fee
([record](https://github.com/signerreach/signerreach/blob/main/docs/evidence/testnet-2026-11-20-reserve-gap/README.md)).

Whether a plan will be accepted depends on several figures that interact: the balance, the
minimum balance (sub-entries and sponsorship), selling liabilities, the fee, and the **order**
of the operations inside a transaction, since removing a signer before adding one can fit
where the reverse order does not. The arithmetic has confused people in public:
the Stellar documentation's sponsored-reserves formula was reported in 2026 to differ from
Stellar Core's by a selling-liabilities term
([stellar-docs#2771](https://github.com/stellar/stellar-docs/issues/2771), closed), and a
Freighter user reported 0 XLM available after adding 2 XLM to an account with no trust lines
or offers ([freighter#1879](https://github.com/stellar/freighter/issues/1879), closed). This
README does not claim more about those two reports than that they were made.

## What this project proposes

A small, dependency-free TypeScript function. Given an account's figures, read from one
ledger, and a plan of signer changes, it says for each transaction whether the network would
**accept** it, **reject** it before applying it without charging anything, or **include it and
fail it** while keeping the fee, together with the account that would result. It is meant to be
called before submitting, by wallets, bots and scripts that build signer changes.

That is a proposal, not an established need. No user has been identified, and whether the
check is worth having is what this project is being used to find out. What it can offer today
is a narrow model whose predictions have been compared with Testnet in 73 case runs (two
passes of 31 cases, one of 10, and a re-run of the one case that could not be used the first
time) and whose differences from the network are documented below.

## Scope and limitations

Reserve checks balance, fee, and reserve constraints for a limited set of Stellar
classic-account signer changes. It does not determine whether a transaction has sufficient
signatures, whether its signer configuration is safe, or whether the account will retain
administrative access. For authorization and signer-availability analysis, use SignerReach.
Neither tool guarantees that a transaction will succeed when eventually submitted. Account
state and network conditions can change after a check.

The model is narrow. It has been compared against Testnet observations, some of its rules
rest on the stellar-core source alone, and the two differences from the network that the
first Testnet runs found were changed in 0.1.1 and run on Testnet again on 2026-11-30, with
no difference found (a replication, not a blind test; see
[Evidence](#evidence-and-how-much-to-trust-it)). It
does not claim to reproduce the network's behaviour in general. Details are in
[Evidence](#evidence-and-how-much-to-trust-it) and
[Known differences](#known-differences-from-the-network).

**Supported:** one classic account's native balance; `SetOptions` signer changes (add a
signer, change a signer's weight, remove a signer with weight 0) in transactions of 1 to 100
operations, with an optional fee bid.

## Relationship to SignerReach

Reserve is a companion TypeScript library implementing the reserve-and-fee portion of the
SignerReach model. SignerReach focuses on authorization and future administrative access,
while Reserve focuses on account balance, fee, and reserve constraints. The two projects have
related but different responsibilities:

| | SignerReach | Reserve |
|---|---|---|
| Question | Will the account stay administrable after this plan, under the signers you say are available? | Can the account pay the fee and the reserve for this plan, in the order the network applies it? |
| Looks at | Signers, weights, thresholds, signatures, availability | Balance, minimum balance, selling liabilities, fee, order of operations |
| Language | Rust (a command-line tool) | TypeScript (a library) |
| Evidence | Its own Testnet and Mainnet records | Agreement with SignerReach's published binary, plus its own Testnet records |

They share rules R10 to R15 of
[SignerReach's specification](https://github.com/signerreach/signerreach/blob/main/docs/SPEC.md).
A change to one of those rules is made there first (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Architecture

Reserve is a set of pure functions. It makes no network request, holds no key, signs and
submits nothing, and does not change the objects it is given. Everything it needs is passed in.

```mermaid
flowchart LR
  H["Your code reads an account from Horizon, from one ledger"] --> A["Account: balance, liabilities, sub-entries, sponsorship, base reserve, signers"]
  P["Your plan: transactions of signer changes, with an optional fee bid"] --> C
  A --> C["checkPlan"]
  C --> R["Per transaction: accepted, failed, rejected or unknown, plus the account afterwards"]
  R --> D["Your code decides whether to submit"]
```

| File | Responsibility |
|---|---|
| `src/types.ts` | The data types: `Account`, `Transaction`, the four result types, `PlanResult`. |
| `src/account.ts` | The constants (1000 sub-entries, 20 signers, 100 stroops for each operation), `InputError`, `validateAccount`, `minimumBalance` and `available`. |
| `src/plan.ts` | `checkPlan`: evaluates a plan one transaction after another, in the order the network applies them. |
| `src/index.ts` | The public API. |

**What `checkPlan` does with each transaction.** It works on a copy of the account and, for
each transaction in turn:

1. If the fee is below 100 stroops for each operation, it returns `unknown` and stops.
2. If `available` is less than the whole fee bid, it returns `rejected` and charges nothing.
3. If an operation names the account's own key, it returns `rejected` and charges nothing:
   the network refuses it at submission.
4. Otherwise it charges the fee, then applies the operations in order on a working copy. An
   operation that cannot be applied makes the whole transaction `failed`: the fee stays
   charged and none of its operations take effect. If every operation applies, the
   transaction is `accepted` and its changes are kept.
5. The network may charge less than the bid, down to 100 stroops for each operation, so steps
   2 to 4 are worked out twice, once with the whole bid charged and once with only 100 for
   each operation charged. If the two differ, the result is `unknown` and evaluation stops.
6. The next transaction sees the balance and sub-entries the previous one left.

**Inputs are validated** and refused with an `InputError` if Stellar could not hold them:
negative amounts, liabilities above the balance, more than 1000 sub-entries or 20 signers, a
duplicated signer or the account's own key among the signers, a weight above 255, an empty
transaction, a fee outside 1 to 4294967295, or an amount that is not a `bigint`.

**How it is verified.** Each layer checks something the others do not:

| Layer | What it checks | Where |
|---|---|---|
| Rule tests | The rules, at their boundaries, with numbers worked out from the specification | `test/rules.test.ts` |
| Agreement vectors | That the library agrees with SignerReach's published binary, on 637 cases | `vectors/`, `test/vectors.test.ts` |
| Bug injection | That the tests would notice a wrong rule: 45 deliberate bugs, all caught | `scripts/mutation-check.mjs` |
| Testnet tool | That predictions match what the network does, with each prediction written before the plan is submitted | `tools/testnet/`, `docs/evidence/` |
| Package check | That the packed package installs and works: it is unpacked into a scratch project, used from JavaScript, loaded from CommonJS with `await import(...)` as this README says, and type-checked from TypeScript (including a call that must be refused), and it fails if source, tests or anything unreviewed would be published | `scripts/pack-check.mjs` |
| CI | The rule tests and agreement vectors on Node 22 and 24, the bug injection, the vectors regenerated from the published Linux binary, the package check on Node 22 and 24, and the Testnet tool's unit tests and dry run. The Testnet runs themselves are not run in CI | `.github/workflows/ci.yml` |

`tools/testnet/compare.mjs` contains a helper that builds an `Account` from a Horizon account
record. It is part of the Testnet tool, not of the library.

## Install

```
npm install @signerreach/reserve
```

It has no dependencies. It is written in TypeScript and shipped compiled, with its type
declarations, as an ES module (`"type": "module"`), and it needs Node 22 or newer. From
CommonJS, load it with `await import("@signerreach/reserve")`.

It is a `0.x` release: the API may change between releases. Version 0.1.1 changes two
results of 0.1.0 (see [Known differences](#known-differences-from-the-network)): an own-key
transaction is now `rejected` and not `failed`, and a transaction whose outcome depends on the
fee the network charges is now `unknown`. Read that section, and
[Scope and limitations](#scope-and-limitations), before relying on it.

## Usage

```ts
import { available, checkPlan, minimumBalance, type Account } from "@signerreach/reserve";

const account: Account = {
  accountId: "GA...OWNER",
  balance: 20_000_100n, // stroops
  sellingLiabilities: 0n,
  subentryCount: 1,
  numSponsoring: 0,
  numSponsored: 0,
  baseReserve: 5_000_000n,
  signers: ["GB...B"],
};

minimumBalance(account); // 15000000n
available(account);      //  5000100n

const result = checkPlan(account, [
  { id: "add-c", operations: [{ key: "GC...C", weight: 1 }] },
]);
result.allAccepted;      // true
result.account.available; // 0n: nothing is left to spend

// One stroop less: the network would include the transaction, fail it, and keep the fee.
const short = checkPlan({ ...account, balance: 20_000_099n }, [
  { id: "add-c", operations: [{ key: "GC...C", weight: 1 }] },
]);
short.transactions[0];   // { outcome: "failed", reason: "low_reserve", shortfall: 1n, feeCharged: 100n, ... }
```

A bid above 100 stroops for each operation can leave the answer open. Here the account can pay
a bid of 1000 for adding a signer only if the network charges less than the whole bid:

```ts
const open = checkPlan({ ...account, balance: 20_000_500n }, [
  { id: "add-c", fee: 1000n, operations: [{ key: "GC...C", weight: 1 }] },
]);
open.transactions[0]; // { outcome: "unknown", reason: "fee_charge_changes_outcome",
                      //   atLowestCharge: { outcome: "accepted" },
                      //   atWholeBid: { outcome: "failed", reason: "low_reserve", operationIndex: 0 }, ... }
open.complete;        // false
```

(`examples/basic.ts` is this program, importing from the source tree instead of the package;
run it from a clone with `node examples/basic.ts`.)

Every amount is a `bigint` number of stroops. There are no floats anywhere, and a `number`
where an amount is expected is refused.

## The rules, and how fees are modelled

These are rules R10 to R15 of the
[SignerReach specification](https://github.com/signerreach/signerreach/blob/main/docs/SPEC.md):

- `minimumBalance = (2 + subentries + sponsoring - sponsored) * baseReserve`
- `available = balance - minimumBalance - sellingLiabilities` (it can be negative)
- **Fee first (R13):** if `available` is less than the whole fee bid, the transaction is
  `rejected` (`tx_insufficient_balance`). Nothing is charged and nothing changes.
- **The account's own key (R15):** an operation that names it as a signer, to add, re-weight or
  remove it, is refused when the network validates the operation, at submission. It never
  enters a ledger, so no fee is charged. The result is `rejected` with the reason
  `own_key_as_signer`. This is checked after the fee has been found affordable.
- **Failed transactions keep the fee (R12):** if it passes that check and then fails in an
  operation, it is `failed`: the fee is charged and no operation takes effect.
- **Adding a signer (R11)** needs `available >= baseReserve`, checked after the 20-signer limit
  and the 1000-sub-entry limit.
- **Changing the weight of an existing signer needs no reserve (R10).** Weight 0 removes the
  signer and lowers the sub-entry count.
- **In order (R14):** operations apply one after another, so `[remove C, add D]` can fit where
  `[add D, remove C]` does not.

**Fee bid and fee charged are different things (R13).** A transaction states a fee *bid*. The
model does two things with it:

- *The check that the account can pay* is made against the whole **bid**. The Testnet runs
  observed this: a bid of 101 stroops with 100 available was rejected, and a bid of 1000
  stroops was rejected with 999 available and accepted with exactly 1000.
- *The amount charged* is somewhere from **100 stroops for each operation up to the whole
  bid**. In stellar-core the charge is the lower of the bid and the effective fee for each
  operation, and the effective fee starts at the ledger's base fee and is raised only by surge
  pricing. In the three accepted cases on Testnet whose bid was above the minimum (bids of 101
  and 1000), the network charged 100 stroops for each operation. **Surge pricing was never
  observed**, so no charge above 100 for each operation has been seen.

So each transaction is worked out twice, with the whole bid charged and with only 100 for each
operation charged, each against the balance that charge leaves. If both give the same outcome,
that is the result. If they differ, the result is `unknown` (`fee_charge_changes_outcome`),
evaluation stops, and the result says what each end gives. A plan is `allAccepted` only if it
works at every charge from the lowest to the whole bid. The balances in the result assume the
whole bid is charged. With no explicit fee, or a fee of exactly 100 for each operation, there
is one charge and nothing changes.

A fee bid of less than 100 stroops for each operation gives `unknown`: the network's minimum
fee is a setting that can change, so the library does not claim to know, and evaluation stops
at that transaction.

## What it does not do

- **Authorization.** It does not check signatures, thresholds or whether anyone holds a key.
  It assumes the plan is authorized. For that, use SignerReach.
- **Anything but signer changes.** Trust lines, offers, data entries, `createAccount`,
  claimable balances, liquidity pools, sponsorship operations, fee bumps and Soroban fees are
  not modelled. Each would need its own rule read from the stellar-core source, a Testnet run
  at the boundary and a test before it could be added. (Trust lines, offers, data entries and
  sponsorship appear in the Testnet records only as ways to put an account into a state before
  the signer change is tested.)
- **Validate addresses.** Keys are compared as plain strings.
- **Fetch an account.** You give it the numbers. Reading them from Horizon is your code's job,
  and the numbers must come from one ledger.
- **Say anything about the account now.** A balance can change between your check and the
  submission.

## Evidence and how much to trust it

Not every rule has the same level of evidence. This table says which is which.

| Rule or behaviour | Level of evidence |
|---|---|
| The reserve, fee and operation-order rules at their boundaries (R10 to R14) | **Observed on Testnet.** SignerReach ran seven cases on 2026-11-23 ([record](https://github.com/signerreach/signerreach/blob/main/docs/evidence/testnet-2026-11-23-reserve-boundaries/README.md)); this library ran 31 cases twice on 2026-11-27 ([run 1](docs/evidence/testnet-2026-11-27/README.md), [run 2](docs/evidence/testnet-2026-11-27-run-2/README.md)) |
| The 20-signer limit is checked before the reserve | **Observed on Testnet**, one case (`cap-21st-lowbal`), the same result in both runs |
| The 1000-sub-entry limit is checked before the reserve | **Observed on Testnet**, one case with less than a reserve available (`sub1000-low`, 2026-11-28). A second case with plenty of balance (`sub1000-rich`) was unusable the first time because of a fault in the tool, and matched when run again the same day ([re-run](docs/evidence/testnet-2026-11-28-tier3-rerun/README.md)). This was previously from the stellar-core source only |
| The 1000th sub-entry is allowed; selling liabilities reduce the available balance by their amount; sponsorship moves the minimum by one reserve each way | **Observed on Testnet**, one exact-and-one-short pair of cases for each of the first two, and two pairs for sponsorship, one for each direction ([tier 3](docs/evidence/testnet-2026-11-28-tier3/README.md)) |
| Which of the 20-signer limit and the 1000-sub-entry limit is checked first | **Observed on Testnet**, one case (`cap-both-limits`, 2026-12-08): with 20 signers and 1000 sub-entries at once, adding a 21st signer failed with `op_too_many_signers`, the signer limit first, as the library assumes ([run](docs/evidence/testnet-2026-12-08-both-limits/README.md)). One case, one network state |
| Base reserves other than 5,000,000 stroops; sponsorship of more than one entry or of entries other than data entries | **Source inspection only.** Not tested on any network |
| The charge is anywhere from 100 stroops for each operation to the whole bid (R13) | **Observed on Testnet only at the low end**: the network charged 100 for each operation in three cases (bids of 101 and 1000), the same in both runs. The upper end and everything between come from the stellar-core source. **Not observed:** a surge-priced ledger. The three cases matched again with the 0.1.1 predictions on 2026-11-30 ([run](docs/evidence/testnet-2026-11-30/README.md)). On 2026-12-08 two bids whose outcome depends on the charge, the cases where the library says `unknown`, were run: the network took the lowest end both times, down to the failing operation ([run](docs/evidence/testnet-2026-12-08/README.md)). Two cases on one network state do not confirm the logic in general |
| The account's own key as a signer is refused at submission and costs nothing (R15) | **Observed on Testnet**: two cases (adding and removing the key), the same two in both runs, which showed that 0.1.0 predicted the opposite. 0.1.1 was changed to match, so those two runs are not an independent check of the new prediction. The same two cases matched again on 2026-11-30 ([run](docs/evidence/testnet-2026-11-30/README.md)), which is a replication, not a blind test. The order of this check against the fee check is from the source only |

SignerReach's specification still lists some of the tier-3 rules as source-only; it has not
yet been updated to reflect these records.

The Testnet runs below were made with the predictions of 0.1.0. The 0.1.1 predictions for the
two differences were written after seeing those results.

**What the library's own Testnet runs showed.** One more run of 31 cases on 2026-11-30, with
the 0.1.1 predictions: **30 matched, none differed, 1 observation only, none unusable.** Before
that, two runs of 31 cases each on 2026-11-27 at
protocol 30: **25 matched, 5 differed, 1 was an observation only, none unusable, the same in
both.** One pass of 10 tier-3 cases on 2026-11-28: **9 matched, none differed, 1 unusable**; the
unusable case was run again the same day and **matched**.
In every run each prediction was written before the plan was submitted. In run 2 and in tier 3
the account's balance also confirmed the fee of every transaction; run 1 did not record it.
These are repetitions on one network state with no surge pricing, not confirmation across
conditions.

**What agreement with SignerReach means.** `vectors/oracle.json` holds 637 cases generated by
running the **published v0.1.3 binary**, and the library agrees with it on every result, fee,
available balance and code. These are two implementations of the same rules by the same
author. Agreement is a consistency check between them. **It is not independent verification
against the network.**

**What the bug injection means.** 45 deliberate bugs injected into the rules and into the input limits
were all caught (`node scripts/mutation-check.mjs`). Bugs outside those 45 may not be.

Known differences from the binary: for a fee below the minimum, the binary rejects the whole
input and evaluates nothing, while this library evaluates the earlier transactions and stops
at that one. After an undecided transaction the binary lists the later ones as not evaluated;
the library returns only the ones it evaluated. Shortfall amounts are checked by the
hand-written tests only, because the binary reports them in message text and not as a field.

## Known differences from the network

The Testnet runs of 2026-11-27 found two differences between 0.1.0 and the network, the same
in both runs. Under this project's contribution rule (see [CONTRIBUTING.md](CONTRIBUTING.md)),
a rule changes in SignerReach's specification, code and release first, and only then here, so
that the library keeps agreeing with the published binary. SignerReach v0.1.3 changed both
rules, and this library follows it from 0.1.1.

1. **An explicit fee bid was treated as the amount charged.** The network checks the bid but
   charged 100 stroops for each operation, not the bid (three cases, bids of 101 and 1000). 0.1.0
   therefore predicted a balance up to 900 stroops too low afterwards. **0.1.1:** the charge is
   a range from 100 for each operation to the whole bid, and a transaction whose outcome
   differs across the range is `unknown`. **A result can change:** a plan that bids above the
   minimum and works only if the network charges less than the bid was `failed` or `rejected`
   in 0.1.0 and is now `unknown`. A plan that works at every charge is still accepted, and one
   that fails even at the lowest charge is still not.
2. **The account's own key named as a signer was predicted to fail in a ledger and keep its
   fee.** The network refused it at submission (`op_bad_signer`), with no ledger record after
   twelve lookups and an unchanged balance, so no fee was charged, for adding and for removing
   the key, in both runs. **0.1.1:** it is `rejected` with the reason `own_key_as_signer` and
   no fee, so a later transaction sees the balance without a fee taken. The verdict is the same
   as before; the balance afterwards is not.

**What is still not known.** Both changes were run on Testnet on 2026-11-30 and matched
(30 of 31 cases, none differed, one observation), but the cases are the ones that found the
differences, so that is a replication and not a blind test. Two further cases on 2026-12-08, where
the library says `unknown`, ran on Testnet and the network took the lowest end of the fee range both
times ([run](docs/evidence/testnet-2026-12-08/README.md)); that is two observations on one network
state. The upper end of the fee range, and every charge between the two ends, rests on the stellar-core
source: no surge-priced ledger was observed. Whether the own-key check comes before or after
the fee check, and before or after the authorization of later operations, is also from the
source only; it changes which reason is reported, not whether the transaction is refused.

## Develop

Node 22.18 or newer (it runs TypeScript directly).

```
npm ci
npm run typecheck
npm test              # 54 rule tests + 637 agreement cases
npm run build
npm run pack:check    # packs it, installs it in a scratch project, uses it from JS and TS
node scripts/mutation-check.mjs
```

To regenerate or re-check the vectors, you need the published binary. See
[vectors/README.md](vectors/README.md).

[tools/testnet](tools/testnet/README.md) runs the library's predictions against Stellar
Testnet and records whether the network agrees. Its records so far:
[run 1](docs/evidence/testnet-2026-11-27/README.md) and, with a corrected tool,
[run 2](docs/evidence/testnet-2026-11-27-run-2/README.md), both tiers 1 and 2;
[tier 3](docs/evidence/testnet-2026-11-28-tier3/README.md); and the
[re-run of its one unusable case](docs/evidence/testnet-2026-11-28-tier3-rerun/README.md).

## Status and licence

Experimental. Version `0.1.1`, published to npm as `@signerreach/reserve`. Unaudited.
Apache-2.0. Not affiliated with the Stellar Development Foundation.
