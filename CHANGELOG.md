# Changelog

All versions are previews without an independent audit. Versions without a link were not
released as packages.

## v0.5.5 — 2026-12-28

- The mark of the application is redrawn: the nib has the same width as the letter.
- **Settings show where something needs attention.** The tab Dash Platform has the number of unpublished changes, and the status in the side bar leads to the block with the next step: a conflict, the missing identity or publishing.
- The grid behind the balance answers the mouse three times faster and moves at the full rate of the display.

## v0.5.4 — 2026-12-28

- **The balance chart can be zoomed.** Ctrl and the wheel zoom around the cursor, dragging moves the chart, a double click shows all of it. The buttons 24h, 7d, 30d and 1y work on a phone as well.
- A part of the history uses the full height, its highest and lowest balance are written beside it. A dot marks the present, a fading line means that the history goes on, and the bar below shows which part is visible.

## v0.5.3 — 2026-12-28

- The application and the viewer have a mark of their own, in the family of Patternity and EngiScrolls.
- On Linux the window belongs to its launcher, so the dock shows the icon.

## v0.5.2 — 2026-12-28

- **A receipt no longer disappears for a few minutes.** Coins that arrived and were spent before the next block were counted in the balance, but the receipt was missing from the history, the received total and the reports until that block. The same is fixed in the viewer.
- Remaining limit: when such coins are paid out completely, without change, a computer or link that saw neither of the two transactions shows both only after the block.

## v0.5.1 — 2026-12-27

- The AppImage starts without `libfuse2`, which new Linux systems do not install. The application itself did not change.

## v0.5.0 — 2026-12-27

- **Not compatible with earlier builds.** Local files, backups, records and links made before this version are not supported, also where they still open. Create a new treasury and move the funds to it: the recovery phrase of the old one still gives access to them.

- **Funding sources** replace DAO proposals: Dash DAO Proposal, External Grant, Donations, Investments, Client Payments, Internal Funding, Other. A project can have several, each has an address of its own and shows what it received.
- **New navigation:** Overview, Projects, Wallets, Transactions, Funding Sources, Reports, Settings. Addresses and contacts are under Wallets, Dash Platform is under Settings. The viewer has the same pages without Settings.
- Totals name grants, investments and client payments. The CSV of balances has three more columns at the end, and there is a report of funding sources.
- Fixed: after a payment the coins stayed in the balance of the sender until the next refresh. The balance and the history now change at once.
- Changed: a payment to the address of a DAO proposal counts as DAO funding also when the purpose of the address says something else.
- **Support Patternity** in Settings → About: a voluntary donation, paid as any other payment. The address is read from Dash Platform and verified. It works on testnet, there is no recipient on mainnet yet.
- Settings → Details is called About.
- Everything specific to Dash Core is behind one interface, so that other blockchains can be added. Dash is still the only one.
- **Contacts:** recipients with names, encrypted with a key that no link has. A warning for an address that only looks like a known one.
- The value in US dollars next to the balances, from CoinGecko. It can be turned off.
- A moving background that rests when the window is not active or motion is reduced in the system.
- **Sharing (trial, testnet only).** Settings → Sharing opens the treasury for reading in a browser or on a phone, at https://tv.patternity.dev: balances, projects, history and CSV, without the possibility to pay.
  - Private links of 22 characters, one for each person, closed one by one.
  - A public mode with one permanent link of 11 characters, off by default.
  - New projects appear in every link by themselves. The recovery phrase brings the links back.
  - The long self-contained link still works and needs no document on Platform.
- Chats and social networks show a preview picture for links of the viewer.
- The recipient of a payment can be picked from your projects and the reserve.
- A project can return the change of its payments to the same address, so a published address keeps showing the real balance. Off by default, needs the master password.
- Fixed after an audit: money of projects beyond the first 23 is found right after a recovery, texts too long for Platform are refused at once, a payment dropped by the network can be sent again, a closed link never looks open. The whole list is in `docs/SECURITY.md`.
- Fixed after a second review: money of accounts without a project is never spent as the reserve, change is not counted twice, a conversion that the network forgot can be continued, the recovery phrase finds more than 24 accounts, a failed disk does not look like a failed payment, links always carry the keys of all projects. The whole list is in `docs/SECURITY.md`.
- Fixed after a third review: payments that can not exist together are never added up, a discarded conversion can still be continued, closing public access does not wait for anything, a link is refused while it would hide money, a lock during an operation stops it before the signature. The report of funding sources can be saved again.
- Discarding a payment or a conversion asks first. Balances show what is available and what is pending or reserved.
- Changed: in a payment of several projects the change stays with a project that pays. Testnet is preselected for a new treasury.
- The link as a picture with a QR code: save it, copy it, or give it an own design in HTML and CSS.

## v0.4.1 — 2026-12-25

- A panel covers the sign-in screen while a treasury is opened, created or restored.
- Documentation: user guide, development guide, changelog, license file.

## v0.4.0 — 2026-12-25

- Optional PIN of 4 digits for the time of a session, with 3 attempts and a spending limit.
- The Lock button also forgets the access of the PIN.

## v0.3.4 — 2026-12-25

- The other side of a payment is shown on one line and is copied in one piece.

## v0.3.3 — 2026-12-25

- Transactions show who was paid and where a payment came from, also in the CSV report.

## [v0.3.2](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.3.2) — 2026-12-25

- Packages for macOS, Apple Silicon and Intel.
- Only the data that people copy can be selected in the window.

## [v0.3.1](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.3.1) — 2026-12-25

- The window fits scaled displays, the hint of the chart is not cut off.

## [v0.3.0](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.3.0) — 2026-12-25

- Dust from strangers is set aside.
- Packages for Windows and Linux.

## v0.2.0 — 2026-12-25

- New interface.

## v0.1.0 — 2026-12-25

- Wallet, projects, addresses, proposals, notes, encrypted records on Dash Platform,
  `.dash` names, backups and recovery.
