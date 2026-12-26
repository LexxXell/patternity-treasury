const PREFIX = 'account:'

/** Stands for the project of an account with money that no record describes. It is never a part of the reserve */
export const unassignedId = (accountIndex: number): string => `${PREFIX}${accountIndex}`

/** null for the reserve and for a real project */
export function unassignedAccount (projectId: string | null): number | null {
  const index = projectId?.startsWith(PREFIX) === true ? Number(projectId.slice(PREFIX.length)) : NaN

  return Number.isSafeInteger(index) && index > 0 ? index : null
}

/** What to call a project without a record */
export function unknownProject (projectId: string): string {
  const account = unassignedAccount(projectId)

  return account != null ? `Account ${account}, no project` : 'Unknown project'
}
