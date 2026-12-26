# Recovery and backups

## From the recovery phrase

1. Start the application, choose **Restore from a phrase**.
2. Enter the phrase, the BIP39 passphrase if you used one, the network and a new master password.
   A “-” before the first word skips the BIP39 checksum. The words are still checked
   against the word list, but a wrong order then opens another, empty wallet.
3. The search on Platform starts by itself. If it could not finish, **Finish the recovery**
   asks for the master password and repeats it.

The identity, contract, projects, addresses, funding sources, contacts and notes come from
Platform, the balances and history from the chain. Private and public links come back too.

What the phrase alone can not restore:

- changes that were never synchronized, the application shows their number;
- metadata, when the Data Contract is unknown to this version. Add the recovery descriptor or type the contract id;
- metadata, when nothing was published. Funds are still found by the scan of accounts (3 empty accounts, 20 empty addresses in a row) and shown as accounts without a project;
- funds of an identity registration interrupted between the Core transaction and Platform. Continue it on the same computer, or from a wallet backup;
- a vote for a contested name: registered names are found by themselves, a name still in the vote appears after **Register name → Check** in its project;
- a forgotten BIP39 passphrase. A wrong one opens another, empty wallet without an error.

A record on Platform that can not be read is reported on every page until it is read. Money of its
project is shown as an account of its own, not as the reserve.

A network error never counts as "nothing found": projects stay read-only until
Platform has answered or you decide to start with empty metadata.

## Backups (Settings → Backups)

| File | Contains | Opens with |
|---|---|---|
| Wallet backup | encrypted phrase and all local data | master password of that moment |
| Metadata backup | projects, addresses, funding sources, contacts, notes | the same recovery phrase |
| Recovery descriptor | public ids, no secrets | nothing, plain JSON |

Import of a metadata backup only adds absent records.

## Local files

`data/treasuries/<network>-<fingerprint>/` in the directory of the application:

- Linux: `~/.config/Patternity Treasury/`
- Windows: `%APPDATA%\Patternity Treasury\`
- macOS: `~/Library/Application Support/Patternity Treasury/`

Files:

- `vault.json`: encrypted phrase, passphrase and workspace key
- `workspace.enc`: encrypted cache, xpubs, records, unfinished payments
- `keyring.bin`: only with **View without a password**
- `local.json`: time of the last opening and the name on the sign-in screen, not encrypted

---

End of document.
