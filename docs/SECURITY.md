# Security

This document applies to v0.5.5. There was no independent audit.

## Report a vulnerability

Use the [private form](https://github.com/LexxXell/patternity-treasury/security/advisories/new) of
GitHub: only the owner of the repository sees the report. Do not open a public issue, and never
send a recovery phrase.

## Protection

- **Vault**: scrypt (N=2^17, r=8, p=1), AES-256-GCM, versioned. The phrase opens only with the master password.
- **Watch-only**: the workspace key opens names, xpubs, metadata keys and history. It can not sign payments or transitions.
- **Unlocked Platform**: one identity key is in memory, it can not transfer credits. Payments and top ups are confirmed each time, with the master password or the PIN.
- **PIN**, off by default: 4 digits instead of the master password. After the master password was typed, the seed stays in the memory of the main process until the lock, suspend, screen lock, inactivity or 3 wrong attempts. The PIN spends up to a limit (1 DASH, adjustable; none on testnet), and only the master password sets the PIN and its limit. The hash is inside of the encrypted workspace. The PIN stops a person at an open computer. It does not stop malware, which could read the seed from the memory for the whole session and not only during a payment.
- **Local files** are readable only by the user: mode 0600 on Linux and macOS, the access rules of the user profile on Windows.
- **Sign-in screen**: `local.json` keeps the time of the last opening and, only if you set it, a name of the treasury. It is not encrypted, because it is shown before the password.
- **Removal** deletes the local files of a closed treasury after its code is typed. The disk may keep traces of the encrypted files.
- **Dust filter**: a coin below 0.0001 DASH (adjustable) that came from a stranger is never chosen for a payment, an identity or a name, and is not in the balance. Otherwise spending it would link addresses and projects on the public chain. Own transfers and change are not affected. The limit is local, so it is the default again after a recovery from the phrase.
- **Change address**: a new one for every payment. A project can return the change to the address that paid, for a published address that should show its balance. This links its payments, shows the amounts, and leaves coins on an address with a known public key. It is off by default, and needs the master password and not the PIN to turn on. Another installation of the same treasury gets the setting with the records.
- **Contacts** are encrypted with a key of their own, derived from the recovery phrase. No link and no viewer has it, also in the public mode. The number of contacts and the time of their changes are visible, as for every record.
- **Similar addresses**: a recipient that begins and ends like an address you know, but is another one, gets a warning. This is how "address poisoning" works. The warning helps only when the real address is a contact, your own or in the history. Compare the whole address in any case.
- **Donations**: the application holds only a trusted identity, never an address. The address is accepted when this identity published it and it follows from the published key of its account. A change between the window and the payment is refused. See `docs/DONATIONS.md`.
- **Lock**: by button, after inactivity, on suspend and on screen lock.
- **Renderer**: sandbox, context isolation, no Node.js, no network (`connect-src 'none'`), no navigation, windows or permissions. Files are chosen by the main process, the renderer never names a path.
- **Payments**: inputs are compared with their previous transactions before signing. The signed bytes are saved before the broadcast, and an uncertain result repeats only these bytes.

## Audits by the author

These are self-reviews, not independent or professional audits.

### 2026-12-27, after a second review by another AI model

Codex reviewed commit `2fb7af1` and reported 16 findings, 8 of them high, most of them in the
corrections below. Again no theft, foreign recipient or double spending was shown. Each one was
checked in the code. The tests are in `tests/review.test.ts`, and all of them fail on the
reviewed code. “Fixed” means the described case; it is not a proof that no other exists.

| Found | State |
|---|---|
| Change was counted next to the coins of a payment that did not happen, or for two rival payments at once | only transactions that can exist together are counted; of unconfirmed rivals one, with a warning; tests |
| The reason “can not happen any more” stayed after the other transaction was gone | decided anew with every refresh, test |
| A spending that did not name its coin doubled the change without a warning | the change is left out with a warning, histories stored by earlier versions are read again, test |
| A coin listed by the source after its spending was counted and offered | left out, test |
| Confirmed change that the source lost was shown as zero | counted as not settled and not offered, test |
| A late retry with a lost answer was called unknown at once | the time counts from the retry, test |
| A payment that could not be saved left its note and a smaller limit of the PIN | both are given back, also for a conversion, tests |
| A conversion could be discarded because of a block that was not final, and its record was deleted | needs a chain lock or 100 confirmations, is checked again at that moment, the record stays and returns if the conversion happens; tests |
| A history above the end of the chain was accepted | refused, test |
| An unreadable record was forgotten when the next answer lacked it | kept until it is read, test |
| A label saved before the project of its account arrived tied the address to the reserve | the account decides; a payment prepared before has to be reviewed again; test |
| A link made while an account without a project held money showed less without a word | refused with the reason, later the Sharing page warns; test |
| Public access stayed open when another link could not be published | closing comes first, test |
| A donation accepted an older state in which the newest record was missing | refused while the application runs, test |
| A source that calls everything used kept the search running forever | limited, the warning stays; tests |
| A record was published without the project it belongs to | waits with the reason, test |
| The report of an address counted dust as income | fixed, test |
| The PIN worked after a lock that came while it was set up | fixed, test |

Found while fixing these:

| Found | State |
|---|---|
| Closing the treasury while the master password was being changed wrote a vault with a wiped key. The recovery phrase would still have opened everything that was published | fixed, test |
| A payment was signed although the treasury was locked while it waited | refused, test |
| The report of funding sources could not be saved in the desktop application | fixed, test |

### 2026-12-26, after a review by another AI model

Codex reviewed commit `923ebc6` and reported 26 findings, 6 of them high. It is a second look, not
a professional audit. No theft, foreign recipient or double spending was shown; the problems were
in accounting, recovery and unclear results. Each one was checked in the code. The tests are in
`tests/release.test.ts`, and all of them fail on the reviewed commit.

| Found | State |
|---|---|
| Money on accounts without a project record was spent as the reserve | such an account stands for itself, test |
| A failed write to the disk after the broadcast looked like a failed payment | a result of its own with the transaction id, test |
| Change spent by another computer, or of a replaced payment, was counted twice | outputs are compared with every known spending, test |
| A conversion to credits that the network forgot blocked its coins for good | the same bytes are sent again; released only when a block holds another transaction with its coins, test |
| An unreadable record was forgotten after the next publishing | reported until it is read, its account is not given to a new project, test |
| The phrase alone found only 24 accounts, without a warning | the search goes on while accounts are in use, test |
| Change could go to a chosen project that paid nothing | it stays with a project that pays, test |
| The window replaced a chosen reserve by the first project | fixed, test |
| Found addresses could be ticked, but not spent | fixed, test |
| A confirmed payment with change that was not indexed yet showed zero | fixed, test |
| A late retry was called unknown at once, reserved coins looked available | the time counts from the broadcast, the window offers what can be spent, test |
| An incomplete history stayed in the cache | read again, test |
| An output repeated in a later step of the scan, or above the end of the chain, was accepted | refused, test |
| An older state of Platform could bring back an archived donation address | refused while the application runs, test |
| The fee of a conversion did not count against the limit of the PIN | fixed, test |
| Records of a project in conflict were published | they wait, test |
| A link could miss a project from another computer, or not open during a conflict | keys are completed first, otherwise the link is not published, test |
| A metadata backup with more than 23 projects was refused by a new installation | fixed, test |
| One request named the addresses of several accounts | one account per request, test |
| A link closed on another computer could look open again | fixed, test |
| Dust next to a payment was in the income, the report of an address changed its meaning | fixed, tests |
| Mainnet was preselected | testnet is |
| Unlocking that ended after a lock could leave the seed or the signing key in memory (suspected) | confirmed and fixed, test |

### 2026-12-26, before the release with sharing

Every file of the main process, the viewer and the release build was read, and the window
where it touches money, links or passwords. Each problem below was first reproduced by a
test (`tests/audit.test.ts`), then fixed. None of them could send money to a wrong place or
reveal a key.

| Found | State |
|---|---|
| After a recovery the money of projects beyond the first 23 was missing without a warning until signing was unlocked | fixed, test |
| The same in another installation after somebody added such a project | warning, test |
| A long text, 2000 Cyrillic letters for example, was accepted but Platform can not store it. It then held back the publishing of all other changes | refused when it is saved, test |
| A payment with such a note failed after the signature | refused before it, test |
| A payment accepted by a node and dropped later kept its coins reserved, without a way to repeat it | shown as unknown after 15 minutes, can be resent, test |
| A closed link looked open again when a node was behind the network | fixed, test |
| A refresh during the funding of an identity could move the index of change addresses back | fixed, test |
| A data source that repeats a coin doubled the balance | refused, test |
| A malformed record could leave an empty window | checked and reported, test. The window now shows errors instead of closing its content |
| The release workflow used actions by a movable tag | pinned to commits |
| A power loss right after a payment could undo the last write of the file | the directory is flushed too |

Known and accepted:

- `npm audit`: 0 advisories in runtime packages. Those in the tools that build the packages stay: the fix of `tar` exists only in version 8, electron-builder requires version 7.
- A payment discarded by hand can still be confirmed if a node kept it and hid it from both sources. Discard only when you do not want to pay any more, otherwise resend.
- A link does not show the history of an account without a project that holds no money any more.
- An instant lock is believed when Dashscan reports it, only its presence is checked. Inputs are still compared with their transactions before signing.
- The first answer of Platform after a start can not be compared with a newer one, so an old donation address could be shown then. It is still an address of the same owner.

### 2026-12-25

| Found | State |
|---|---|
| Closing during an operation could write the workspace with a wiped key | fixed, test |
| A lost response to a registration led to a second attempt | fixed, test |
| Failed identity lookup had to differ from "not found" | fixed, test |
| Predictable temporary name could follow a symbolic link | fixed |
| Wallet backup could not be restored into an empty profile | fixed, test |
| Coins of a funding rejected by the network stayed reserved | fixed, test |
| `npm audit`: 0 advisories in runtime packages, 8 in build tools (1 high, `tar`) | accepted, the tools are not packaged |

## Sharing links

A trial, available only on testnet. How it works: `docs/SHARING.md`.

- **What a link gives:** reading of the whole treasury, every project, balance, funding source, note and address, also new ones. Contacts are not included. No link and no document holds a recovery phrase or a private key, so nobody can pay with them.
- **Closing is not revoking.** A closed link stops opening. Whoever opened it before may have kept the metadata key and the public keys, and reads also the records published later. The same is true for the public mode.
- **Private links are secrets.** The part after `#` is not sent to a server. The viewer removes it from the address bar and keeps it only in memory. It stays where it was sent: a chat, the clipboard, a saved picture, the history of a scanner. The history of the browser may keep it too, also on other devices when it is synchronized.
- **The host of the viewer has to be trusted.** Someone who replaces the page can read every private link opened there. The Content Security Policy allows connections to any https host, because the nodes of Dash Platform are plain addresses that change.
- **What everyone sees even with private links only:** that this identity has links, how many, how many were closed, and the blocks in which they changed. The names of the links and the treasury behind them stay encrypted. Dashscan sees the requested addresses and the IP address of the reader, a node of Platform sees which document was asked for.
- **Public keys and one leaked key:** projects use non-hardened BIP44 addresses below the account. The public key and chain code of an account together with the private key of a single address give all private keys of this account. The damage ends there: accounts are hardened, so other projects and the recovery phrase are safe. The application never shows or exports private keys of addresses.
- **Designs of the picture** are drawn as an image. Scripts do not run there and nothing is loaded from outside, so a design from somebody else can not send the link away. The finished picture is read back before it can be saved.
- **Metadata key rotation is not implemented.** It would republish every record with a new key, older versions could not read them, and the public keys that were shown stay known. After an unwanted disclosure move the funds to a treasury with a new phrase.

## Limits

- The phrase and passwords pass through the window while you type or read them. JavaScript strings can not be wiped reliably, so they may stay in memory or swap for a while.
- Malware running as your user can read the screen and the keyboard. No local wallet prevents it.
- The number and time of records, their size in steps of 64 bytes, and the identity are public. The identity was funded by a public transaction, so it can be linked to the treasury.
- A DPNS name is public together with the identity of its project. If the reserve pays for several names, the chain shows that they are related.
- **Proofs of Platform rest on the public keys of its quorums.** The SDK asks `platform-explorer.pshenmic.dev` for them, and `quorums.<network>.networks.dash.org` when it does not answer. Whoever controls this service and the answering node could forge or hide documents. They can not read or forge encrypted records without the metadata key, and can not sign payments. For a public treasury this key is public.
- CoinGecko is asked for the price of the coin every few minutes, by the application and by the viewer. The request holds no addresses and no amounts, but CoinGecko sees the IP address. **Settings → Security** turns it off in the application. A wrong price changes only the shown value, never a payment.
- Dashscan sees the addresses and the IP address, and can hide transactions. A request holds addresses of one account only, but the same IP address at the same time still suggests that the accounts belong together. It can not make the wallet sign wrong amounts.
- The master password does not protect against rollback of local files to an older copy.
- The packages have no publisher certificate. The macOS one has only an ad-hoc signature. Compare the files with `SHA256SUMS`.
- No support of hardware wallets or multisig.

---

End of document.
