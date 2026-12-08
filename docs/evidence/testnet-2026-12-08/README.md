# The library against Stellar Testnet: two bids whose outcome depends on the fee charged (2026-12-08)

Two cases where `checkPlan` returns `unknown` (`fee_charge_changes_outcome`, R13), run on Testnet. Until now that result had been covered by unit tests and by agreement with the SignerReach binary, but no case had run on a network.

**In both cases the network took the lowest end of the range: it charged 100 stroops for each operation, and the outcome was the one the library predicted for that end.** The prediction for the whole-bid end did not happen in either.

## What was run

- Time: 2026-12-08T09:45:26Z to 09:46:04Z.
- Network: Stellar Testnet, protocol **30** at the start and at the end, ledgers 6139895 to 6139903. Horizon `30.0.1-6f7cff3903be1df4fb980a12910a1313c5d7d8dd`, core `stellar-core 30.0.0 (0e49751aa9ddf892302cca02cea7f3f5d97df9f1)`. Base reserve 5,000,000 stroops and base fee 100 stroops, read at the start and checked by the tool.
- Tool: [`tools/testnet`](../../../tools/testnet/README.md) at commit `d7093e5d3f38377268cb774c0179b303896f818b`, clean working tree (recorded in `results.json`), Node v24.16.0. Keys were generated in memory and are not printed or saved. Each prediction was written to `predictions.jsonl` before its plan was submitted.
- Files: `predictions.jsonl`, `results.json`.
- Command: `node run.mjs --only fee-bid-1000-undecided,fee-bid-1000-undecided-two-ops`.

## The two cases

Both start from an account with one additional signer (1 sub-entry), balance 20,000,500 stroops (minimum balance 15,000,000), so 5,000,500 is available.

| Case | Plan | Library predicted | Network did | Ledger |
|---|---|---|---|---|
| `fee-bid-1000-undecided` | add one signer, bid 1000 | `unknown`: at the lowest charge (100) accepted; at the whole bid (1000) `low_reserve` at operation 0 | **accepted**, fee charged **100**; balance fell by 100 (20,000,500 to 20,000,400); sub-entries 1 to 2 | 6139899 |
| `fee-bid-1000-undecided-two-ops` | add two signers, bid 1000 | `unknown`: at the lowest charge (200) `low_reserve` at operation **1**; at the whole bid (1000) `low_reserve` at operation **0** | **failed** with `tx_failed`, operations `op_success`, `op_low_reserve`, so at operation **1**; fee charged **200**; balance fell by 200 (20,000,500 to 20,000,300); sub-entries unchanged | 6139902 |

In each case the fee recorded by the ledger and the fall in the account's balance agree.

## What this shows

- In these two cases, on this ledger state, the network behaved as the lowest end of the range predicts, down to the operation that failed in the second case (operation 1, which only the lowest end predicts).
- The library's `unknown` was not wrong: the two ends really do differ, and the network took one of them. It also shows what `unknown` costs: on a ledger that is not surge-priced, these two plans would have had a definite answer, and the library declines to give it.

## What this does not show

- **It does not confirm the `unknown` logic in general.** Two cases, one network state, one run. The result is a record of where the network landed, and the library made no claim about which end it would take.
- **A surge-priced ledger was never observed**, so the upper end of the range and everything between the ends are still from the stellar-core source only. The network may well charge more than 100 for each operation under surge pricing; nothing here says otherwise.
- The cases have no `spec` field: they are observations, and the tool records them as `observed`, not `match`.
