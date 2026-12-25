// Validates the schemas of the Data Contracts and compares them with the contracts of the registries.
// Read only, spends nothing.
//
// Usage: npm run contract:validate
import { DashPlatformSDK } from 'dash-platform-sdk'
import { CONTRACT_REGISTRY, SHARE_CONTRACT_REGISTRY } from '../src/shared/constants'
import shareSchema from '../src/shared/shareContract.json'
import treasurySchema from '../src/shared/treasuryContract.json'
import type { Network } from '../src/shared/types'
import { SdkPlatformSource, type ContractKind } from '../src/main/services/PlatformService'

// Any valid identifier, only the structure is checked
const OWNER = '11111111111111111111111111111111'
const contracts: Array<[ContractKind, object, Record<Network, string | null>]> = [['treasury', treasurySchema, CONTRACT_REGISTRY], ['share', shareSchema, SHARE_CONTRACT_REGISTRY]]

for (const [kind, schema, registry] of contracts) {
  new DashPlatformSDK({ network: 'testnet' }).dataContracts.create(OWNER, 1n, schema)
  console.log(`SUCCESS: ${kind}: the schema passes the validation of the protocol`)

  for (const [network, contractId] of Object.entries(registry) as Array<[Network, string | null]>) {
    if (contractId == null) {
      console.log(`WARN: ${kind}: ${network}: no contract in the registry`)
      continue
    }

    try {
      await new SdkPlatformSource(network).checkContract(contractId, kind)
      console.log(`SUCCESS: ${kind}: ${network}: ${contractId} has the same schema`)
    } catch (error) {
      console.log(`FAIL: ${kind}: ${network}: ${(error as Error).message}`)
      process.exitCode = 1
    }
  }
}

process.exit()
