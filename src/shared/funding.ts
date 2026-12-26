/** Where the money of a project comes from */
export const FUNDING_TYPES = {
  dao: 'Dash DAO Proposal',
  grant: 'External Grant',
  donation: 'Donations',
  investment: 'Investments',
  client: 'Client Payments',
  internal: 'Internal Funding',
  other: 'Other'
} as const

export type FundingType = keyof typeof FUNDING_TYPES

/** A record without a type was written as a proposal by a version that knew nothing else. A type of a later version is shown as other */
export function fundingType (stored: string | undefined): FundingType {
  return stored === undefined ? 'dao' : Object.hasOwn(FUNDING_TYPES, stored) ? stored as FundingType : 'other'
}

/** The purpose of an address tells the type of what arrives there */
export const PURPOSE_FUNDING = new Map<string, FundingType>([
  ['Donations', 'donation'], ['DAO Proposal', 'dao'], ['Grant', 'grant'], ['Investment', 'investment'], ['Client Payments', 'client']
])

/** The other way round, for an address made for a source */
export const purposeOf = (type: FundingType): string => [...PURPOSE_FUNDING].find(([, funding]) => funding === type)?.[0] ?? 'Other'

/** The same for the category of a transaction, which the user chose for it */
export const CATEGORY_FUNDING = new Map<string, FundingType>([
  ['Donation', 'donation'], ['DAO funding', 'dao'], ['Grant', 'grant'], ['Investment', 'investment'], ['Client payment', 'client']
])
