// Validates the schema of the Data Contract and compares it with the contracts of the registry.
// Read only, spends nothing.
//
// Usage: npm run contract:validate
import { DashPlatformSDK } from 'dash-platform-sdk'
import { CONTRACT_REGISTRY } from '../src/shared/constants'
import schema from '../src/shared/treasuryContract.json'
import type { Network } from '../src/shared/types'
import { SdkPlatformSource } from '../src/main/services/PlatformService'

// Any valid identifier, only the structure is checked
const OWNER = '11111111111111111111111111111111'

new DashPlatformSDK({ network: 'testnet' }).dataContracts.create(OWNER, 1n, schema)
console.log('SUCCESS: the schema passes the validation of the protocol')

for (const [network, contractId] of Object.entries(CONTRACT_REGISTRY) as Array<[Network, string | null]>) {
  if (contractId == null) {
    console.log(`WARN: ${network}: no contract in the registry`)
    continue
  }

  try {
    await new SdkPlatformSource(network).checkContract(contractId)
    console.log(`SUCCESS: ${network}: ${contractId} has the same schema`)
  } catch (error) {
    console.log(`FAIL: ${network}: ${(error as Error).message}`)
    process.exitCode = 1
  }
}

process.exit()
