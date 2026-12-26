import type { CoinSource } from '../../shared/api'
import { CONTEST_FEE_CREDITS, isContested, isValidLabel, normalizeLabel } from '../../shared/dpns'
import { CREDITS_PER_DUFF } from '../../shared/money'
import type { NameCheck, NameRequest, ProjectData } from '../../shared/types'
import { DPNS_CONTRACT_ID, IDENTITY_FEE_CREDITS, MIN_LOCK, NAME_FEE_CREDITS } from '../constants'
import type { NameState } from '../services/PlatformService'
import type { Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'
import type { PlatformController } from './PlatformController'

/** DPNS names. Every project owns its names with an identity of its own */
export class NameController {
  constructor (private readonly context: TreasuryContext, private readonly platform: PlatformController) {}

  /** Free of charge: availability and the price */
  check = async (projectId: string, label: string): Promise<NameCheck> => {
    const session = this.context.requireSession()
    const { workspace } = session
    this.project(workspace, projectId)
    this.assertLabel(label)
    const source = this.context.platformSource(workspace.network)
    const identityId = workspace.projectIdentities[projectId]?.identityId ?? null
    const [state, credits] = await Promise.all([
      source.nameState(label),
      identityId != null ? source.balance(identityId) : null
    ])

    // After a recovery the application does not know yet what was asked for
    const requested = identityId != null && this.isRequested(state, identityId)

    if (requested) {
      this.remember(workspace, projectId, label)
      await this.update(session, projectId)
    }

    return {
      label,
      normalized: normalizeLabel(label),
      contested: isContested(label),
      problem: requested ? 'The project already takes part in the vote for this name' : this.problem(state, identityId),
      contenders: state.contest?.finished == null ? state.contest?.contenders.length ?? 0 : 0,
      funding: this.funding(label, credits)
    }
  }

  /**
   * Identity, credits, preorder, name. Every step looks at the network first, so
   * a repeated call continues an interrupted registration and pays nothing twice.
   */
  register = async (input: { projectId: string, label: string, password: string, source: CoinSource }): Promise<string> => await this.context.exclusive('spend', async () => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const { projectId, label, password } = input
    const { accountIndex } = this.project(workspace, projectId)
    const source = this.context.platformSource(workspace.network)
    this.assertLabel(label)

    if (workspace.identity?.index === accountIndex) {
      throw new Error('The identity index of this project is taken by the identity of the treasury')
    }

    await this.platform.findProjectIdentities(session, password, [projectId])
    const state = await source.nameState(label)
    const problem = this.problem(state, workspace.projectIdentities[projectId]?.identityId ?? null)

    if (problem != null) {
      throw new Error(problem)
    }

    const known = workspace.projectIdentities[projectId]

    if (known != null && this.isRequested(state, known.identityId)) {
      this.remember(workspace, projectId, label)
      await this.update(session, projectId)

      return `${label}.dash is requested, the masternodes vote now`
    }

    const unfinished = workspace.assetLocks.find(lock => lock.projectId === projectId && lock.status !== 'done' && lock.status !== 'discarded')

    if (unfinished != null) {
      await this.platform.runLock(session, unfinished, password)
    }

    const identity = workspace.projectIdentities[projectId]
    const amount = this.funding(label, identity != null ? await source.balance(identity.identityId) : null)

    if (amount > 0n) {
      this.platform.assertLockable(workspace, amount)
      const kind = identity == null ? 'register' : 'topUp'
      const index = identity == null ? accountIndex : workspace.assetLocks.filter(lock => lock.kind === 'topUp').length
      const lock = await this.platform.createLock(session, { password, amount, source: input.source }, kind, index, identity?.identityId ?? null, projectId)
      await this.platform.runLock(session, lock, password)
    }

    const { identityId } = workspace.projectIdentities[projectId]

    // On the disk before the first paid step, so the page offers to continue
    this.remember(workspace, projectId, label)
    await this.context.persist(session)

    const signer = await this.context.withSeed(session, password, async seed =>
      await this.context.platform.findSigner(source, identityId, keyIndex => this.context.dash.keys.identityKey(seed, workspace.network, accountIndex, keyIndex), workspace.network))

    try {
      let nonce = await source.contractNonce(identityId, DPNS_CONTRACT_ID)

      if (!await source.hasPreorder(label, identityId)) {
        await source.createPreorder(label, identityId, ++nonce, signer)
      }

      await source.createName(label, identityId, ++nonce, signer)
    } finally {
      signer.privateKey.fill(0)
    }

    await this.update(session, projectId)

    const owned = workspace.projectIdentities[projectId].names.some(name => normalizeLabel(name) === normalizeLabel(label))

    return owned ? `${label}.dash is registered` : `${label}.dash is requested, the masternodes vote now`
  })

  /** Names, votes and credits of the project. Needs no password */
  refresh = async (projectId: string): Promise<void> => {
    const session = this.context.requireSession()

    if (session.workspace.projectIdentities[projectId] != null) {
      await this.update(session, projectId)
    }
  }

  private remember (workspace: Workspace, projectId: string, label: string): void {
    const { requests } = workspace.projectIdentities[projectId]

    if (!requests.some(request => normalizeLabel(request.label) === normalizeLabel(label))) {
      requests.push({ label, status: 'registering', votes: 0, contenders: 0, lockVotes: 0 })
    }
  }

  private async update (session: Session, projectId: string): Promise<void> {
    const { workspace } = session
    const { identityId } = workspace.projectIdentities[projectId]
    const requested = workspace.projectIdentities[projectId].requests
    const source = this.context.platformSource(workspace.network)
    const [names, credits, states] = await Promise.all([
      source.namesOf(identityId),
      source.balance(identityId),
      Promise.all(requested.map(async request => await source.nameState(request.label)))
    ])
    const owned = new Set(names.map(normalizeLabel))
    const requests = requested
      .map((request, position) => this.requestStatus(request, states[position], identityId))
      .filter(request => !owned.has(normalizeLabel(request.label)))

    workspace.projectIdentities[projectId] = { identityId, names, credits, requests, checkedAt: Date.now() }
    await this.context.persist(session)
  }

  private requestStatus (request: NameRequest, { ownerId, contest }: NameState, identityId: string): NameRequest {
    const mine = contest?.contenders.find(contender => contender.identityId === identityId)
    const counts = { votes: mine?.votes ?? 0, contenders: contest?.contenders.length ?? 0, lockVotes: contest?.lockVotes ?? 0 }

    if (contest?.finished === 'Locked') {
      return { ...request, ...counts, status: 'locked' }
    }

    if ((ownerId != null && ownerId !== identityId) || (contest?.finished === 'WonByIdentity' && contest.winnerId !== identityId)) {
      return { ...request, ...counts, status: 'lost' }
    }

    return { ...request, ...counts, status: mine != null ? 'voting' : request.status }
  }

  private problem ({ ownerId, tombstoned, contest }: NameState, identityId: string | null): string | null {
    if (ownerId != null) {
      return ownerId === identityId ? 'The project already owns this name' : 'The name belongs to somebody else'
    }

    if (tombstoned) {
      return 'The name was given up forever, nobody can register it'
    }

    return contest?.finished === 'Locked' ? 'The masternodes voted to lock this name' : null
  }

  private isRequested ({ contest }: NameState, identityId: string): boolean {
    return contest != null && contest.finished == null && contest.contenders.some(contender => contender.identityId === identityId)
  }

  /** Duffs to lock, 0 when the credits of the identity are enough */
  private funding (label: string, credits: bigint | null): bigint {
    const needed = NAME_FEE_CREDITS + (isContested(label) ? CONTEST_FEE_CREDITS : 0n) + (credits == null ? IDENTITY_FEE_CREDITS : 0n)
    const missing = needed - (credits ?? 0n)

    if (missing <= 0n) {
      return 0n
    }

    const duffs = (missing + CREDITS_PER_DUFF - 1n) / CREDITS_PER_DUFF

    return duffs > MIN_LOCK ? duffs : MIN_LOCK
  }

  private assertLabel (label: string): void {
    if (!isValidLabel(label)) {
      throw new Error('A name has 3 to 63 letters, digits or hyphens, and no hyphen at the ends')
    }
  }

  private project (workspace: Workspace, projectId: string): ProjectData {
    const project = this.context.record(workspace, 'project', projectId)

    if (project == null) {
      throw new Error('Project not found')
    }

    return project.data
  }
}
