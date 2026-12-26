# Sharing links

Read access to a treasury without a server of ours: the viewer is a static page, the
access documents are in Dash Platform.

## Links

| Link | After `#` | Opens with |
|---|---|---|
| Private | `p/` and 16 random bytes, 22 characters | an encrypted document |
| Public | `u/` and an id of 8 bytes, 11 characters | an open document |
| Self-contained | 700 characters and more, grows with projects | nothing more, the keys are inside |

Everything is base64url without padding. A self-contained link never has a `/`, so the
forms can not be mixed up, and links made before the short ones still work.

Chats show the same preview for every link (`src/viewer/preview.svg`, drawn by
`scripts/renderPreview.ts`). It can not hold the QR code of the link: the part after `#`
never reaches the server that a preview is made from.

## What a viewer sees

Overview, Projects, Wallets, Transactions, Funding Sources and Reports, all without
actions. Settings are not shown. Contacts are encrypted with a key that no link holds: the
viewer sees that such records exist and skips them.

## Why no document is ever updated

An access document holds only what never changes: the contract and the id of the treasury
and the key that reads its records. The public key of a project account is a field
(`accountKey`) of the encrypted project record, and that of the reserve of the treasury
record. A viewer reads the records anyway and derives the addresses from there.

- A new project reaches every link with the record that is published for it in any case.
- Ten links cost nothing more to maintain than one, and can not get out of step.
- The size of a document does not limit the number of projects.

The fields are added when the treasury is shared for the first time (one update for each
project, about 0.00005 DASH), never before.

## Data Contract

`src/shared/shareContract.json`, separate from the treasury contract. Testnet:
`5RotA633J3pP5bHZF5jccrA5v2Hc7syLaWpNT94Nv3s7`, mainnet: not registered.

| Document | Fields | Unique |
|---|---|---|
| `privateAccess` | `lookupId` 16, `payload`, `ownerNote` | `lookupId`; owner and `lookupId` |
| `publicAccess` | `publicId` 8, `treasuryId` 32, `salt` 16, `payload` | `publicId`; owner and `treasuryId` |

Without `payload` the link is closed. There are no `$createdAt` and `$updatedAt`. The first
byte of every payload is its version, new optional fields can be added to the contract.

## Cryptography

```
secret     16 random bytes, only in the link and in the note of the owner
lookupId   HKDF-SHA256(secret, salt "patternity-treasury-share/v1", info "lookup-id")[16]
key        HKDF-SHA256(secret, the same salt, info "document-key")[32]
body       version | treasury contract | treasury id | metadata key
payload    private: version | nonce 12 | tag 16 | AES-256-GCM(key, body)
           public:  body
publicId   SHA-256([domain, version, network, contract, owner, treasury id, salt])[8]
```

The authenticated context of a ciphertext names its purpose, the network, the contract, the
owner and the `lookupId`, so a payload does not open in another place.

**Authenticity of a public document.** The SDK verifies the proof of Platform, and with it
the owner of the document. The proof rests on quorum keys from an outside service, see
`docs/SECURITY.md`. The viewer recomputes `publicId` for this owner, then decrypts
the treasury record, which is bound to the same owner. A copy made by somebody else fails.

**Why a salt.** The owner and the treasury id are visible on Platform. Without a random salt
anyone could compute the id in advance and occupy it. After a collision a new salt gives
another id. Private links take a new secret.

**Why documents are emptied and not deleted.** A deletion frees the id. Someone who had the
private link could then put another treasury under it, and a public id could be searched for
by brute force. The emptied document keeps the place for its owner, and the public address
is the same when the mode is turned on again.

## Recovery

`ownerNote` holds the secret, the name and the date of the link, padded to 256 bytes and
encrypted with the NDK-1 key `share-management`. This key comes from the recovery phrase and
is not the metadata key: every viewer has that one, and would learn the other links.
After a restore the application lists the documents of its identity and opens the notes.
The design of the picture is kept only on the computer and in a wallet backup.

## Failures

A link is saved locally before it is published. Every operation first reads what Platform
has, then writes only the rest, so a lost answer creates no second document. Unfinished
changes are shown with **Try again**, and are finished by the next publishing too.

## Prices, measured on testnet

| Operation | Credits | DASH |
|---|---|---|
| Contract registration, once for everyone | 18,117,112,670 | 0.1812 |
| New private link | 44,624,500 to 62,730,549 | 0.0004 to 0.0006 |
| Public mode, the first time | 46,955,132 | 0.0005 |
| Turning it off, on again | 175,863, 5,460,041 | under 0.0001 |
| Public key added to a record | 4,697,703 to 5,481,867 | 0.00005 |
| New project with any number of links | 33,849,758 | 0.0003, only its own record |

## Checks

```sh
npx tsx scripts/e2eShare.ts <funded testnet phrase> <work dir> prepare
npx tsx scripts/e2eShare.ts <funded testnet phrase> <work dir> links
npx tsx scripts/e2eShare.ts <funded testnet phrase> <work dir> records
npx tsx scripts/e2eViewer.ts <screenshots> <work dir>/links.json
```

---

End of document.
