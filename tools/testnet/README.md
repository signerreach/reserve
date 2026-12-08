# Testnet run

A development tool, not part of the library. It runs the library's predictions
against Stellar **Testnet** and records whether the network agrees. It has its own
`package.json` so that the library itself keeps no runtime dependencies. It is not run
in CI.

## What it does

For each case in `cases.mjs`:

1. A funder account (Friendbot) creates a fresh account with an exact balance.
2. Setup transactions add the signers the case needs.
3. The account is read back from Horizon. If it is not in the exact state the case
   needs, the case is **unusable** and does not count.
4. The library's `Account` is built **from that Horizon read**, the way a user's code
   would build it, and the library predicts the plan.
5. The prediction is appended to `predictions.jsonl` **before anything is submitted**.
6. The plan is submitted one transaction at a time.
7. For each transaction it records whether it was accepted, failed in a ledger (and
   paid its fee), or was rejected at submission, with the result codes, the ledger,
   the hash and `fee_charged`; then reads the account again.
8. It compares, field by field: the outcome, the reason, the failing operation, the fee
   charged, and the balance, sub-entry count and signers afterwards.

A disagreement is recorded as a disagreement. Nothing is edited to match.

Some cases have a `spec` field: what SignerReach's specification says, typed by hand and
not read from the library. Cases without it (the fee-bid cases) are observations: the
specification does not say, so both answers are simply recorded.

## Run it

```
npm ci
npm test                       # unit tests, no network
node run.mjs --dry-run         # the library's predictions for every case, no network
node run.mjs --tier 1,2        # the real run (Testnet only)
node run.mjs --only sr-fx-10b  # one case
```

The real run refuses to start if the working tree is not clean (so the evidence can
cite a commit), if the server is not Testnet, if the base fee is not 100 stroops, if the
base reserve is not 5,000,000 stroops, or if the protocol is not 30. It uses Friendbot
once, waits between submissions, stops after three unusable cases in a row, and checks
its output for anything shaped like a secret key before saving it.

Keys are generated in memory for each case and are never printed or saved. Only public
addresses, hashes and ledger numbers appear in the output.

## What the cases cover, and do not

Tiers 1 and 2: the seven cases SignerReach recorded on 2026-11-23 as a baseline; the
reserve boundary at other sub-entry counts; fee bids above the minimum (an
observation), including two bids whose outcome depends on the fee charged, for which the
library says `unknown` and the run only records what the network did; three operations; the account's own key as a signer; weight 0 for a key
that is not a signer; a rollback across three operations; and the 20-signer limit.

Tier 3 (run with `--tier 3`): rules that were from the stellar-core source only. The
1000 sub-entry limit, with 1000 and 999 data entries (building them takes ten
transactions of 100 operations and about 500 Testnet lumens for each account); both the
20-signer limit and the 1000 sub-entry limit at once (`cap-both-limits`: 20 signers and 980
data entries, then a 21st signer, to see which limit the network reports); selling
liabilities, from a trust line to a throwaway issuer's asset and an offer to sell 0.1
lumens that cannot match anything; and sponsorship, for the sponsoring account and for
the sponsored one. The read-back check is strict about every figure a case promises
(balance, sub-entries, selling liabilities, number sponsoring, number sponsored).

Not covered at all: Mainnet, any base reserve other than 5,000,000 stroops, surge
pricing, protocols other than 30, a signer added inside a sponsorship sandwich, and
every operation other than a signer change.

Testnet is reset from time to time, so the files a run writes are the record. The
network may not be able to show the transactions later.
