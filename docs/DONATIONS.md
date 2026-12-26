# Donations to Patternity

**Settings → About → Support Patternity** sends a voluntary donation. The application is free
and works the same without it. There are no subscriptions, service fees or automatic payments.
Only the fees of the Dash network and of Dash Platform are unavoidable.

## State

| Network | Recipient |
| --- | --- |
| testnet | The reserve of the treasury “Patternity (testnet)”. Its coins have no value |
| mainnet | **Not configured.** The window says so and nothing can be sent. It will be another treasury with another recovery phrase |

## Where the address comes from

No payment address is a part of the application. It holds only whom to trust:
`DONATION_REGISTRY` in `src/shared/constants.ts`, one entry for each network.

| Field | Meaning |
| --- | --- |
| `identityId` | Dash Platform identity of Patternity |
| `treasuryId` | Treasury of this identity, 64 hexadecimal characters |
| `projectId` | Project that receives the donations, `null` is the reserve |

Every time the window is opened, and again before the payment is prepared:

1. The public access document of the treasury is loaded. The SDK verifies the proof of Platform,
   the application compares the owner and the treasury, and that its id belongs to this owner.
2. The records of the same owner are decrypted with the key of this public document.
3. The newest address that is not archived and has the purpose **Donations** is taken, only
   from the configured project.
4. The address has to follow from the published public key of its account.

If any step fails, donations are off and the reason is shown. If the address has changed since
the window was opened, or Platform returns an older or less complete state than before, the payment is refused,
never redirected. After the review the prepared
transaction is fixed.

## Which wallets are offered

The accepted assets are compared with the wallets on this computer, by network, blockchain
and token contract, never by the symbol. Nothing about the wallets leaves the computer. A
wallet that can only be viewed is not offered. Today both sides have only DASH.

The payment itself is an ordinary one: the same selection of coins, dust filter, check of the
inputs, master password or PIN with its limit, and history. It gets the category **Donation**
and pays from one project or the reserve, never from several together.

## Configuration, for Patternity

1. Create the treasury in Patternity Treasury on the wanted network and publish its records.
2. Add an address with the purpose **Donations** to the reserve or to one project. Publish.
3. Turn on **Settings → Sharing → Public treasury**. This makes the whole treasury readable for
   everyone, so use a treasury that may be public.
4. Take the identity from **Settings → Dash Platform** and the treasury id from
   **Settings → About**.
5. Put them into `DONATION_REGISTRY` and release a version.

To replace the address, archive the old one, add a new one and publish. No release is needed.

Mainnet needs both Data Contracts there first. They are not registered.

## Limits

- Whoever controls the configured identity decides where donations go.
- The proof rests on quorum keys from an outside service, see [Security](SECURITY.md#limits).
- While donations are read, nodes of Platform see the IP address and that the public records
  of Patternity were asked for.

---

End of document.
