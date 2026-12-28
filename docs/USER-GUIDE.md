# User guide

This document describes Patternity Treasury for the people who use it. It applies to
v0.5.4.

- [Install](#install)
- [Terms](#terms)
- [Create a treasury](#create-a-treasury)
- [Projects and addresses](#projects-and-addresses)
- [Receive and send](#receive-and-send)
- [Funding sources](#funding-sources)
- [Transactions and reports](#transactions-and-reports)
- [Publish records](#publish-records)
- [Names](#names)
- [PIN and lock](#pin-and-lock)
- [Before you use mainnet](#before-you-use-mainnet)

---

## Install

Download the file for your system from
[release v0.5.4](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.5.4)
and compare its SHA-256 with the line in `SHA256SUMS`.

**Windows.** `Get-FileHash <file>` in PowerShell prints the hash. The installer has no
publisher certificate, so SmartScreen warns: **More info**, then **Run anyway**.

**macOS.** `shasum -a 256 <file>` prints the hash. Take `arm64` for Apple Silicon,
`x64` for Intel. After the first refusal allow the application in **System Settings →
Privacy & Security → Open Anyway**.

**Linux.** `sha256sum <file>` prints the hash.

```bash
chmod +x patternity-treasury-0.5.4-x86_64.AppImage
./patternity-treasury-0.5.4-x86_64.AppImage
```

or `sudo apt install ./patternity-treasury-0.5.4-amd64.deb`.

---

## Terms

| Term | Meaning |
| --- | --- |
| Recovery phrase | 12 or 24 words. Whoever knows them owns the funds |
| Master password | Protects the files on this computer. It can not be recovered, but the phrase restores everything the phrase covers |
| Treasury reserve | Funds that belong to no project |
| Funding source | Where money of a project comes from: a proposal, a grant, a client |
| Record | A project, address label, funding source, contact or note |
| Identity | Owner of the published records on Dash Platform |
| Credits | Balance of an identity. Pays for publishing |

---

## Create a treasury

![Sign-in screen](images/sign-in.png)

1. Choose **Create a treasury** and prepare a sheet of paper.
2. Write down the phrase by hand. It is shown once. Do not photograph or send it.
3. Type the three words that are asked.
4. Enter a name, the network and a master password of at least 10 characters.

A BIP39 passphrase is optional. It is a part of the wallet, not a password: without it
the phrase opens a different, empty wallet and no error is shown.

To bring back an existing treasury choose **Restore from a phrase**, see
[Recovery and backups](RECOVERY.md).

---

## Projects and addresses

![Page of a project](images/project.png)

A project has its own account in the wallet. Coins sent to its addresses, and the
change of its payments, stay in that account. Renaming or archiving a project moves
no coins.

The change of a payment goes to a new address of the same project, so the balance of the
project stays right, while the address that paid may become empty. For a project with a
published address there is **⋯ → Return change to the same address…**: the change then
goes back to the address that paid, or to the one that paid most. This is less private,
so it is off by default and asks for the master password. The setting is published with
the project and comes back after a recovery.

**Wallets** shows the accounts with their balances, all addresses, and your contacts. An
address has a label and a purpose, for example **Donations**. An archived address stays valid
and is still watched.

The chart on **Overview** shows the whole history. Zoom it with Ctrl and the wheel or with the
buttons below it, drag it to move, double-click to see all of it. The dot is the present. The
whole history is drawn from zero, a part of it from its lowest balance, which is written beside it.

Next to the balance is its value in US dollars, at the price of CoinGecko. On testnet it only
shows how it would look, the coins have no value. **Settings → Security** turns it off.

---

## Receive and send

**Receive.** Press **Receive**, choose the project and copy the address or show the QR code.

**Send.** Press **Send**, enter the recipient and the amount, choose where to pay from,
then **Review**. To move coins inside the treasury, open the list at the right end of the
recipient field and pick a project or the reserve: its address is filled in, and created
first when there is none. With several addresses you can choose another one below.
Addresses of funding sources are not offered by default.

**Contacts.** Save a frequent recipient under **Wallets → Contacts**, or from the details of a
payment. The recipient field finds contacts by name. Contacts come back with the recovery phrase and are
not visible to the holders of a link. If an address only looks like one you know, a warning appears.

![Check of a payment](images/payment.png)

Compare the whole address with its source. After the confirmation a payment can not be
reversed.

- A payment that combines projects asks for a separate consent, because the projects
  become linked on the public chain.
- If the answer of the network is lost, the application repeats the same signed
  transaction. It never creates a second payment by itself.
- Coins can be spent after their transaction is in a block or locked by InstantSend.

---

## Funding sources

![Details of a funding source](images/funding.png)

A funding source tells where the money of a project comes from. A project can have several.

| Type | Use it for |
| --- | --- |
| Dash DAO Proposal | A proposal of the Dash network, with its hash and its page on Dash Central |
| External Grant | A foundation, a program |
| Donations | A campaign, a donation page |
| Investments | An investor |
| Client Payments | A client, a shop |
| Internal Funding | Money that other projects or the reserve move here |
| Other | Everything else |

Press **New source**. It gets a new receiving address of its own, or choose one that no other
source uses. Everything that arrives there counts as this funding, on the page, in the totals
and in the reports. Copy the address from the details of the source. Two sources can not have
the same address. If changes of two computers
still gave one address to two sources, their amounts are not shown until you choose a new
address for one of them. A category chosen in the
details of a transaction goes before the type of the source.

Install the same version on every computer of the organization. Builds before v0.5.0 are not
compatible with it.

---

## Transactions and reports

![Details of a transaction](images/transaction.png)

The details show the other side of the payment, the fee and the state. Add a category
and a note there. A payment from an exchange or a service shows its address, not the
person who paid.

**Reports** saves CSV files: balances, transactions, incoming payments, expenses, funding
sources, Dash DAO payments, projects and addresses, for the whole organization or one
project. **Export** in the list of transactions saves what the filters show. The files are not encrypted.

**Dust.** Coins below 0.0001 DASH from strangers are kept out of the balance and are
never spent. Change the limit in **Settings → Security**; 0 turns the filter off.

---

## Publish records

![Dash Platform in the settings](images/platform.png)

Records exist only on this computer until they are published. The lower left corner
shows their state.

1. In **Settings → Dash Platform** create an identity. This converts DASH to credits.
2. Press **Publish**. The window shows the approximate price.

After that the recovery phrase alone brings the records back. The content is encrypted
before it leaves the computer. The number of records, their approximate size and the
time of changes are public.

If two installations changed the same record, the application shows both versions and
you choose one.

On mainnet no Data Contract is registered in v0.5.4. Use
**Settings → Backups → Metadata backup** there.

---

## Names

A project can own `.dash` names: open the project, **Names → Register name**.

- A name points to a public identity of the project. It is not a payment address.
- A contested name (3 to 19 characters without the digits 2 to 9) costs 0.1 DASH more.
  Masternodes vote on who gets it, about two weeks on mainnet. The fee is not returned.

---

## Show the treasury to others

A trial, only on testnet. **Settings → Sharing** makes links that open the treasury in a browser or on a phone. Nobody can pay with a link.

- **Private link:** press **New link…**, give it the name of the reader, for example Auditor. Make one for each person, then each can be closed alone.
- **Public treasury:** one short link for everyone. It publishes the keys that read the treasury, and that can not be taken back. The application asks for the name of the treasury and the master password.
- **Self-contained link:** long, needs no document on Platform, can not be closed.

The reader sees everything except your contacts and settings. New projects appear in all links after the records are published. After a recovery from the phrase the links are in the list again.

**Closing** stops a link, but whoever opened it before may have kept a copy of the keys and can go on reading. See [Security](SECURITY.md#sharing-links).

The link is shown as a picture with a QR code. **Save picture…** writes a PNG, **Copy picture** puts it into the clipboard for a chat. **Design…** opens its HTML and CSS: change them, or paste your own. The application reads the code back from the finished picture and does not save one that can not be scanned.

## PIN and lock

The master password confirms every payment. A PIN of 4 digits can replace it for the
time of a session: **Settings → Security → PIN for payments**.

![Setting a PIN](images/pin.png)

| Rule | Value |
| --- | --- |
| Begins to work | after the master password was typed |
| Stops working | on lock, sleep, screen lock, closing, inactivity (10 minutes, adjustable) |
| Wrong attempts | 3, then only the master password works |
| Limit | 1 DASH in total by default on mainnet, none on testnet. The master password starts it again |
| Never accepted for | opening the treasury, metadata backups, changes of the password or the PIN |

A PIN stops a person at your computer. It does not stop malware: while the PIN works,
the key stays in the memory. See [Security](SECURITY.md).

---

## Support Patternity

The application is free. **Settings → About → Support Patternity** makes a voluntary donation: choose
where to pay from, enter the amount, compare the address and confirm as any other payment. The
address is read from Dash Platform and verified each time. When that is not possible, the window
tells why and sends nothing. It works on testnet, there is no recipient on mainnet yet.

---

## Before you use mainnet

1. Restore the treasury from paper on testnet or in a second profile, so you know the phrase works.
2. Keep the paper in a place that survives the loss of the computer.
3. Save a wallet backup and a metadata backup (**Settings → Backups**).
4. Send a small amount first, in both directions.
5. Read the limits in [Security](SECURITY.md). There was no independent audit.

---

End of document.
