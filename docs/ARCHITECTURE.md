# Architecture

This document describes v0.4.1.

![The window, the main process, the keys and the network](images/architecture.svg)

## Layers

```text
renderer (React, sandbox, no network)
   │  invoke(channel, input), one IPC channel
main/routes.ts        known channel + strict zod schema
main/controllers/     order of steps of every use case
main/services/        small primitives without knowledge of the use case
main/TreasuryContext  services and the state of the open treasury
```

| Service | Responsibility |
|---|---|
| `KeyService` | BIP39, BIP44, DIP-13, addresses |
| `NdkService` | NDK-1 descriptors and keys |
| `VaultService` | scrypt + AES-256-GCM of the phrase and the workspace key |
| `WorkspaceStore` | atomic files |
| `MetadataCipher` | payload of Platform documents, record ids |
| `CoreService` | address discovery and history |
| `LedgerService` | direction, amounts, fees, totals |
| `TransactionService` | coin selection, building, check of inputs, signing |
| `PlatformService` | identities, contract, documents |
| `SyncService` | merge, conflicts, order of publishing |
| `ExportService` | CSV |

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
the inputs. In a payment of several projects the first one decides and gets the change.

Testnet uses coin type 1. A project owns a whole BIP44 account, so its change
never leaves it and renaming touches no key. Public keys of the next accounts are
prepared while the phrase is available, therefore new projects and addresses need
no password.

NDK-1 descriptors: subject `app:patternity-treasury`, type `hkdf-sha256`, profile
`dash:mainnet` or `dash:testnet`, purpose `metadata-encryption`, `record-index`,
`backup-encryption` or `share-management`. **They are frozen**: a changed byte makes published metadata
unreadable. A test pins them.

## Data Contract

`src/shared/treasuryContract.json`, two document types:

- `treasury`: `schemaVersion`, `treasuryId`, `payload`. One per owner and id.
- `record`: `treasuryId`, `recordId`, `payload`. One per owner, treasury and id.

The type of a record (project, address, proposal, note) is inside of the payload.
Any organization can use the same contract, the owner of a document is its identity.

Payload: `version (1) | key generation (1) | nonce (12) | tag (16) | ciphertext`,
AES-256-GCM, padded to 64 bytes. The authenticated context is the network,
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

Registration: Platform page → Register, or `npm run contract:register`. Afterwards
add the id to the registry and release a version, otherwise the recovery needs the
descriptor.

Links that open a treasury for reading have a contract of their own, see `docs/SHARING.md`.

## Synchronization

1. Load every document of the treasury and merge it.
2. Publish changed records, one state transition each, parents first.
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

Dashscan, queried by single addresses. An xpub never leaves the main process.
Payments are broadcast through DAPI. A confirmed history deeper than 100 blocks is
not requested again.

---

End of document.
