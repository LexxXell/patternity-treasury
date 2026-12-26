# Architecture

This document describes the version after v0.4.1, see `Unreleased` in the changelog.

![The window, the main process, the keys and the network](images/architecture.svg)

## Layers

```text
renderer (React, sandbox, no network)
   │  invoke(channel, input), one IPC channel
main/routes.ts        known channel + strict zod schema
main/controllers/     order of steps of every use case
main/services/        small primitives without knowledge of the use case
main/blockchains/     one adapter for each blockchain, today only Dash
main/TreasuryContext  services and the state of the open treasury
```

| Service | Responsibility |
|---|---|
| `KeyService` | BIP39 phrase and seed, the same for every blockchain |
| `NdkService` | NDK-1 descriptors and keys |
| `VaultService` | scrypt + AES-256-GCM of the phrase and the workspace key |
| `WorkspaceStore` | atomic files |
| `MetadataCipher` | payload of Platform documents, record ids |
| `LedgerService` | direction, amounts, fees, totals |
| `PlatformService` | identities, contract, documents |
| `SyncService` | merge, conflicts, order of publishing |
| `ExportService` | CSV |
| `DonationController` | finds and verifies the donation address of Patternity, then uses the ordinary payment |
| `PriceService` | price of the coin in US dollars from CoinGecko |

## Blockchains

`main/blockchains/BlockchainAdapter.ts` is everything the treasury asks of a blockchain:
account and address keys, a scan, a draft of a payment, the check of its inputs, the
signature, the broadcast. Projects, accounting, funding sources, storage and sharing use only
this interface (`context.chain`).

| Part of `main/blockchains/dash/` | Responsibility |
|---|---|
| `DashAdapter` | the interface for Dash Core |
| `DashKeyService` | BIP44, DIP-13, addresses |
| `CoreService` | address discovery and history |
| `TransactionService` | coin selection, building, check of inputs, signing |

Dash Platform is not a part of the interface. It keeps the records of the organization
whatever its money is held in, so its controllers use the Dash adapter directly
(`context.dash`): identities are funded with DASH and signed with DIP-13 keys.

There is no registry of adapters and no choice of a blockchain, because there is one. A second
one needs, besides its adapter:

- **Local file.** The workspace holds one snapshot, one list of xpubs and one list of unfinished
  payments, all of Dash. They become a map by blockchain, `parseWorkspace` migrates old files.
- **Records.** An address record has no blockchain, which means Dash. Others add a field.
- **Totals.** Balances are sums of one asset (`view.asset`, `view.wallets`). Several assets
  can be added up only in a currency, with a price for each.
- **History.** `LedgerService` reads inputs and outputs. A blockchain with account balances
  needs to present its transfers in this form, or a ledger of its own.
- **Sharing.** Links carry public keys of Dash accounts. Others need a new optional field in
  the project record.
- **Fingerprint.** A treasury is recognized by its phrase and the network of Dash. This stays.

## Funding sources

A funding source belongs to a project or to the reserve and has one of the types in
`src/shared/funding.ts`. It is stored as a record of the kind `proposal`, the name used by
versions up to v0.4.1, with one optional field more: `type`.

- A record without `type` is a Dash DAO proposal. Nothing is rewritten or published again.
- `proposalHash` stays in every record. The window shows it only for the type `dao`.
- An older version reads all records and shows every source as a proposal. If it changes one,
  the type is lost and the source is a DAO proposal again.
- A type that this version does not know is shown as Other.

The kind of an incoming payment is, in this order: the category chosen by the user, the
type of the source at the receiving address, the purpose of this address, Other. Every source
has an address of its own: a new one is created with it, a taken one is refused. Records of
earlier versions and changes merged from two installations can still share an address. Then the
payments can not be told apart, sources of different types give Other, and no amounts are shown.

An internal source counts transfers from other accounts of the treasury. They are never a part
of the received total.

## Derivation

| Purpose | Path |
|---|---|
| Treasury reserve | `m/44'/5'/0'/change/index` |
| Project N | `m/44'/5'/N'/change/index`, N from 1 |
| Identity keys | `m/9'/5'/5'/0'/0'/identity'/key'` |
| Identity registration, top up | `m/9'/5'/5'/1'/index`, `m/9'/5'/5'/2'/index` |
| Identity of a project (DPNS) | the same path, identity index = account of the project |
| Metadata, record index, backup | NDK-1, see below |

A payment sends its change to a new address of the change branch. A project with
`changeToSource` in its record sends it back to the address with the largest share of
the inputs. In a payment of several projects the change goes to the first chosen project
that pays, never to one whose coins are not used.

The reserve is account 0 only. Money on another account without a project record, for example
after a recovery without records, is shown as “Account N, no project” and chosen separately.

Testnet uses coin type 1. A project owns a whole BIP44 account, so its change
never leaves it and renaming touches no key. Public keys of the next accounts are
prepared while the phrase is available, therefore new projects and addresses need
no password.

NDK-1 descriptors: subject `app:patternity-treasury`, type `hkdf-sha256`, profile
`dash:mainnet` or `dash:testnet`, purpose `metadata-encryption`, `record-index`,
`backup-encryption`, `share-management` or `contact-encryption`. **They are frozen**: a changed byte makes published metadata
unreadable. A test pins them.

## Data Contract

`src/shared/treasuryContract.json`, two document types:

- `treasury`: `schemaVersion`, `treasuryId`, `payload`. One per owner and id.
- `record`: `treasuryId`, `recordId`, `payload`. One per owner, treasury and id.

The type of a record (project, address, proposal, note, contact) is inside of the payload.
Any organization can use the same contract, the owner of a document is its identity.

Payload: `version (1) | key generation (1) | nonce (12) | tag (16) | ciphertext`,
AES-256-GCM, padded to 64 bytes. Version 1 opens with the metadata key, which every link has.
Version 2 holds contacts and opens with the key `contact-encryption`, which no link has.
v0.4.1 reports a contact as a document that could not be read and works on with the rest. The authenticated context is the network,
contract, owner, treasury, document type and record id, so a payload can not be
moved to another place.

Record ids are `HMAC(record index key, name)` for projects, addresses and notes.
Two installations that issue the same index meet at the unique index of the
contract, and the user sees a conflict instead of a silent double use.

**Finding a contract**: the registry in `src/shared/constants.ts`, then the
recovery descriptor, then an id typed by the user. The schema is compared before use.

| Network | Contract |
|---|---|
| testnet | `9K8UFDaARiFn61Fn4mdy8LhJdTvqvWBMcESXJgbvLCv` |
| mainnet | not registered |

Registration: Settings → Dash Platform → Register, or `npm run contract:register`. Afterwards
add the id to the registry and release a version, otherwise the recovery needs the
descriptor.

Links that open a treasury for reading have a contract of their own, see `docs/SHARING.md`.

## Synchronization

1. Load every document of the treasury and merge it.
2. Publish changed records, one state transition each, parents first. What belongs to a
   project or an address in conflict waits for the decision.
3. Stop at the first error. What was published is remembered.

Because of step 1 a transition whose response was lost is recognized by its
content and not repeated. If both sides changed, the user chooses a version.
Nothing is published without a click.

## DPNS names

Every project may own names. They belong to an identity of the project, not to the
identity of the treasury, so a name does not point at the encrypted metadata.
Its index is the account of the project, therefore the phrase finds it again.

`NameController` checks the network before every paid step: name, identity, credits,
preorder, registration. A repeated call continues where the last one stopped. The
preorder is separate from the SDK function because the network accepts only one per
owner and name in an hour.

A name of 3 to 19 characters without the digits 2 to 9 is contested: 0.1 DASH more
and a vote of the masternodes. The application shows the vote, it does not vote.
A name resolves to an identity, not to a payment address.

## Fees, measured on testnet, protocol 15

| Operation | DASH |
|---|---|
| Identity registration | 0.0015 |
| Contract registration | 0.1611 |
| New record, 222 to 478 bytes | 0.0003 to 0.0004 |
| Ordinary name | 0.0006, and 0.0015 once for the identity of the project |
| Contested name | 0.101 |
| Changed record | about 0.00003 |

Credits are read right after a write and may lag by one operation, so single
numbers are approximate. The estimate in the application is deliberately the price
of creation. The network charges the real price.

## Core data

Dashscan, queried by lists of addresses, each list from one account. An xpub never leaves the
main process, except in the records of a shared treasury, see [Sharing](SHARING.md).
Payments are broadcast through DAPI. Dashscan shows them some seconds later, not always for both
sides at once. Until then the balance and the history are its last state plus the payments signed
here that the network accepted (`LedgerService.withOwn`), and it is asked every 10 seconds. A
payment that does not appear in 15 minutes after the last broadcast becomes unknown and its coins
return to the balance, but stay reserved until it is resent or discarded. Only
transactions that can exist together are counted: of several that spend one coin the most certain
stays (in a block, then locked, then shown by the source), and nothing is counted whose parent
does not exist. No coin that one of them has spent is counted or offered. A confirmed history deeper than 100 blocks is
not requested again.

---

End of document.
