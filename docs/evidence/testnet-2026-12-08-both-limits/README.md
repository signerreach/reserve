# The library against Stellar Testnet: both limits at once (2026-12-08)

One case, `cap-both-limits`: an account with 20 additional signers and 1000 sub-entries (20 signers and 980 data entries) tries to add a 21st signer, so the 20-signer limit and the 1000 sub-entry limit both apply. The README had listed which of the two the network reports as "source inspection only".

**The network reported `too_many_signers` (`op_too_many_signers`). The library and SignerReach's specification (R11) put the signer limit first, and the prediction, written before submission, matched.**

## What was run

- Time: 2026-12-08T10:00:00Z to 10:01:19Z.
- Network: Stellar Testnet, protocol **30** at the start and at the end, ledgers 6140070 to 6140086. Horizon `30.0.1-6f7cff3903be1df4fb980a12910a1313c5d7d8dd`, core `stellar-core 30.0.0 (0e49751aa9ddf892302cca02cea7f3f5d97df9f1)`. Base reserve 5,000,000 stroops and base fee 100 stroops, read at the start and checked by the tool.
- Tool: [`tools/testnet`](../../../tools/testnet/README.md) at commit `8742370048665f4dbe8e5afb9579682c09415923`, clean working tree (recorded in `results.json`), Node v24.16.0. Keys were generated in memory and are not printed or saved. The prediction was written to `predictions.jsonl` before the plan was submitted.
- Command: `node run.mjs --tier 3 --only cap-both-limits`.
- Files: `predictions.jsonl`, `results.json`.

## The case

The account was built with ordinary operations: 20 signers added in one transaction, then 980 data entries in ten transactions (a data entry is a sub-entry), for 1000 sub-entries in all. The tool read the account back and checked it was in exactly the promised state before predicting: balance 5,015,001,000 stroops (far more than the reserve needs, so the reserve is not what decides), 1000 sub-entries, 20 signers. The plan was one transaction adding a new signer, `D`.

| | Result |
|---|---|
| Library predicted | `failed`, `too_many_signers`, operation 0, fee 100 |
| Network did | `tx_failed`, operation result `op_too_many_signers`, in ledger 6140085; fee charged **100** |
| Account afterwards | balance fell by exactly 100 (5,015,001,000 to 5,015,000,900); 1000 sub-entries and 20 signers unchanged |
| Comparison | `match`; the case's expectation (SignerReach's specification) agrees with the network |

The fee in the ledger and the fall in the balance agree.

## What this shows

- With both limits applying to the same operation, the network reports the signer limit. The order the library and SignerReach's specification assumed (signer limit, then sub-entry limit, then reserve) holds for this case, so no rule changes.
- Together with the earlier records, the signer limit is now observed to come before the reserve (`cap-21st-lowbal`, 2026-11-27), the sub-entry limit before the reserve (`sub1000-low`, 2026-11-28), and the signer limit before the sub-entry limit (this run).

## What this does not show

- One case, one network state, one run. It does not show the order for any operation other than adding a signer.
- SignerReach's specification and its evidence index still list this order as from the source only. That is a separate repository and has not been changed.
- Base reserves other than 5,000,000 stroops, sponsorship of more than one entry, and a surge-priced ledger are still not observed.

## A note on this record

The runner names its output folder by date, so this run first wrote its files into `docs/evidence/testnet-2026-12-08`, where it overwrote the working-tree copy of the morning's record of the two undecided bids. Nothing had been lost: the earlier record was already committed. The files were moved here, and the earlier folder was restored byte for byte from git. The runner now refuses to start when the output folder already holds a record (`tools/testnet/evidence.mjs`).
