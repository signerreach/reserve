## What changed and why

<!-- One purpose per pull request. Link the issue, for example "Closes #12". -->

## How you checked it

<!-- The commands you ran and what you saw. Say what you did not check. -->

## Checklist

- [ ] `npm run typecheck`, `npm test` and `node scripts/mutation-check.mjs` pass
- [ ] If the change affects what `checkPlan` says: it follows the SignerReach specification (see CONTRIBUTING.md), and the agreement vectors still pass against the published binary
- [ ] A new rule test comes with the injected bug that proves it (`scripts/mutation-check.mjs`)
- [ ] If you ran the Testnet tool: the prediction was written before the plan was submitted, the evidence folder is committed, and its README says only what was observed
- [ ] The counts in `README.md` (rule tests, injected bugs, cases) match the code
- [ ] No secret, key or signature appears in code, tests, fixtures or evidence
- [ ] No claim I cannot back (audited, adopted, approved, funded), and no synthetic test described as network evidence
- [ ] I understand and have run what I am submitting
