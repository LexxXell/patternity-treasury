# Security

This document applies to v0.4.1. There was no independent audit.

## Report a vulnerability

Write privately to the owner of the repository. Do not open a public issue, and never send a
recovery phrase.

## Protection

- **Vault**: scrypt (N=2^17, r=8, p=1), AES-256-GCM, versioned. The phrase opens only with the master password.
- **Watch-only**: the workspace key opens names, xpubs, metadata keys and history. It can not sign payments or transitions.
- **Unlocked Platform**: one identity key is in memory, it can not transfer credits. Payments and top ups are confirmed each time, with the master password or the PIN.
- **PIN**, off by default: 4 digits instead of the master password. After the master password was typed, the seed stays in the memory of the main process until the lock, suspend, screen lock, inactivity or 3 wrong attempts. The PIN spends up to a limit (1 DASH, adjustable; none on testnet), and only the master password sets the PIN and its limit. The hash is inside of the encrypted workspace. The PIN stops a person at an open computer. It does not stop malware, which could read the seed from the memory for the whole session and not only during a payment.
- **Local files** are readable only by the user: mode 0600 on Linux and macOS, the access rules of the user profile on Windows.
- **Sign-in screen**: `local.json` keeps the time of the last opening and, only if you set it, a name of the treasury. It is not encrypted, because it is shown before the password.
- **Removal** deletes the local files of a closed treasury after its code is typed. The disk may keep traces of the encrypted files.
- **Dust filter**: a coin below 0.0001 DASH (adjustable) that came from a stranger is never chosen for a payment, an identity or a name, and is not in the balance. Otherwise spending it would link addresses and projects on the public chain. Own transfers and change are not affected. The limit is local, so it is the default again after a recovery from the phrase.
- **Lock**: by button, after inactivity, on suspend and on screen lock.
- **Renderer**: sandbox, context isolation, no Node.js, no network (`connect-src 'none'`), no navigation, windows or permissions. Files are chosen by the main process, the renderer never names a path.
- **Payments**: inputs are compared with their previous transactions before signing. The signed bytes are saved before the broadcast, and an uncertain result repeats only these bytes.

## Audit by the author, 2026-12-25

This is a self-review, not an independent or professional audit.

| Found | State |
|---|---|
| Closing during an operation could write the workspace with a wiped key | fixed, test |
| A lost response to a registration led to a second attempt | fixed, test |
| Failed identity lookup had to differ from "not found" | fixed, test |
| Predictable temporary name could follow a symbolic link | fixed |
| Wallet backup could not be restored into an empty profile | fixed, test |
| Coins of a funding rejected by the network stayed reserved | fixed, test |
| `npm audit`: 0 advisories in runtime packages, 8 in build tools (1 high, `tar`) | accepted, the tools are not packaged |

## Limits

- The phrase and passwords pass through the window while you type or read them. JavaScript strings can not be wiped reliably, so they may stay in memory or swap for a while.
- Malware running as your user can read the screen and the keyboard. No local wallet prevents it.
- The number and time of records, their size in steps of 64 bytes, and the identity are public. The identity was funded by a public transaction, so it can be linked to the treasury.
- A DPNS name is public together with the identity of its project. If the reserve pays for several names, the chain shows that they are related.
- Dashscan sees the addresses and the IP address, and can hide transactions. It can not make the wallet sign wrong amounts.
- The master password does not protect against rollback of local files to an older copy.
- The packages have no publisher certificate. The macOS one has only an ad-hoc signature. Compare the files with `SHA256SUMS`.
- No support of hardware wallets or multisig.

---

End of document.

## View link

A trial, available only on testnet. The link opens the treasury in the static viewer (`src/viewer`).

- **What it holds:** the key that decrypts the published records, the identifiers of the identity, contract and treasury, and the public keys of the accounts. No recovery phrase, no private key: a payment can not be made from it.
- **What it reveals:** every project, balance, note and address, including new ones. There is no way to revoke it, because the same key encrypts the old and the new records.
- **Who gets it:** the access is behind `#`, a part of the address that a browser does not send to a server. The viewer removes it from the address bar and keeps it only in memory. The link itself still stays where it was sent: in a chat, in the clipboard, in the history of a scanner.
- **What has to be trusted:** the host of the viewer. Someone who replaces the page can read every link that is opened there. The Content Security Policy allows connections to any https host, because the nodes of Dash Platform are plain addresses that change.
- **What others see:** Dashscan sees the addresses that are requested, like from the application, and the IP address of the reader.
- **A known property of BIP32:** the public keys of an account together with one private key of its addresses give all private keys of that account. The application never exports the private keys of single addresses.
