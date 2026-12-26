# Release readiness

State of 2026-12-27, for the version after v0.4.1.

## Feature freeze

Donations are the last feature of this cycle. Until the release only these changes are
accepted: corrections, security, tests, documentation, packaging. New blockchains, tokens and
other features wait for the next cycle.

## Blockers

| What | For testnet | For mainnet with real funds |
| --- | --- | --- |
| Professional review. Two reviews by another AI model are done, see [Security](SECURITY.md#audits-by-the-author) | recommended | **blocks** |
| Packages for Windows, macOS and Linux built and started by the release workflow | **blocks** | **blocks** |
| Data Contracts of records and of links on mainnet | no | **blocks** publishing, recovery of records, links and donations |
| A test with a small real payment | no | **blocks** |

## Unfinished on purpose

| What | State |
| --- | --- |
| Donations | work on testnet, no recipient is configured on mainnet. See [Donations](DONATIONS.md) |
| Sharing | a trial, testnet only |
| Other blockchains | the interface exists, only Dash is implemented. See [Architecture](ARCHITECTURE.md#blockchains) |

## Compatibility

| Case | Result |
| --- | --- |
| Local files of earlier versions | open, checked with a profile made before the change |
| Recovery from the phrase | derivation paths and encryption keys are pinned by tests, repeated on testnet |
| Proposals of earlier versions | shown as Dash DAO sources, not published again |
| v0.4.1 with records of this version | reads them. Shows every source as a proposal, loses its type when it edits one, reports contacts as documents that could not be read |
| Links made earlier | open in the new viewer |

## Known limitations

- Balances are of one asset. Several need prices and a migration of the local file.
- Proposals of earlier versions that share an address show no amounts until one gets its own.
- A payment dropped by the network comes back to the balance after 15 minutes, its coins stay reserved until it is resent or discarded.
- Two unconfirmed transactions with the same coins: one is counted until a block decides, with a warning.
- No linter is set up. The checks are strict TypeScript, without unused code, and the tests.
- `npm audit` reports advisories in tools that build the packages, none in runtime packages.
- No publisher certificates, hardware wallets or multisignature.
- The rest is in [Security](SECURITY.md#limits).

---

End of document.
