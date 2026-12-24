import { describe, expect, test } from 'vitest'
import { isContested, isValidLabel, normalizeLabel } from '../src/shared/dpns'
import { createApp, PASSWORD, registeredApp, restore, type FakeChain } from './fakes'

const RESERVE = { projectIds: [null], addressIds: [] }

async function mining<T> (chain: FakeChain, work: Promise<T>): Promise<T> {
  const timer = setInterval(() => chain.mine(), 10)

  return await work.finally(() => clearInterval(timer))
}

async function setup () {
  const all = await registeredApp()
  const projectId = await all.app.metadata.createProject({ name: 'Ebiks', description: '', website: '' })
  const register = async (label: string) => {
    await all.app.core.refresh()

    return await mining(all.chain, all.app.names.register({ projectId, label, password: PASSWORD, source: RESERVE }))
  }

  return { ...all, projectId, register }
}

describe('DPNS names', () => {
  test('rules of the network', () => {
    expect(normalizeLabel('PatternityIOL')).toBe('pattern1ty101')
    expect(['patternity', 'engiscrolls', 'dashabc', 'ebiks', 'a-b'].every(isContested)).toBe(true)
    expect(['ebiks2027', 'a-very-long-project-name'].some(isContested)).toBe(false)
    expect(['ab', '-abc', 'abc-', 'a b c', 'ab.c', 'a'.repeat(64)].some(isValidLabel)).toBe(false)
  })

  test('a name is owned by an identity of the project, not of the treasury', async () => {
    const { app, platform, projectId, register } = await setup()
    expect(await app.names.check(projectId, 'ebiks2027')).toMatchObject({ contested: false, problem: null, funding: 1_000_000n })
    expect(await register('ebiks2027')).toBe('ebiks2027.dash is registered')
    const [{ dpns }] = app.view.projects
    expect(dpns).toMatchObject({ names: ['ebiks2027'], requests: [] })
    expect(dpns?.identityId).not.toBe(app.view.platform.identityId)
    expect(platform.registrations).toBe(2)

    // The second name uses the same identity and its credits
    expect((await app.names.check(projectId, 'ebiks2028')).funding).toBe(0n)
    await register('ebiks2028')
    expect(platform.registrations).toBe(2)
    expect((await app.names.check(projectId, 'EBIKS2028')).problem).toMatch(/already owns/)
  })

  test('a contested name waits for the vote', async () => {
    const { app, platform, projectId, register } = await setup()
    expect(await app.names.check(projectId, 'ebiks')).toMatchObject({ contested: true, normalized: 'eb1ks', funding: 10_500_000n })
    expect(await register('ebiks')).toMatch(/masternodes vote/)
    const identityId = app.view.projects[0].dpns?.identityId as string
    expect(app.view.projects[0].dpns?.requests).toMatchObject([{ label: 'ebiks', status: 'voting', contenders: 1 }])

    // Asking again joins nothing and pays nothing
    const credits = platform.identities.get(identityId)?.credits
    await register('ebiks')
    expect(platform.identities.get(identityId)?.credits).toBe(credits)
    expect(platform.contests.get('eb1ks')?.contenders).toHaveLength(1)

    // A recovered wallet finds the vote again as soon as the name is checked
    app.workspace.projectIdentities[projectId].requests = []
    expect((await app.names.check(projectId, 'ebiks')).problem).toMatch(/already takes part/)
    expect(app.view.projects[0].dpns?.requests).toMatchObject([{ label: 'ebiks', status: 'voting' }])

    platform.names.set('eb1ks', { label: 'ebiks', ownerId: identityId })
    await app.names.refresh(projectId)
    expect(app.view.projects[0].dpns).toMatchObject({ names: ['ebiks'], requests: [] })
  })

  test('shows a lost and a locked name', async () => {
    const { app, platform, projectId, register } = await setup()
    await register('ebiks')
    const contest = platform.contests.get('eb1ks') as NonNullable<ReturnType<typeof platform.contests.get>>
    Object.assign(contest, { finished: 'WonByIdentity', winnerId: 'other' })
    await app.names.refresh(projectId)
    expect(app.view.projects[0].dpns?.requests[0].status).toBe('lost')
    Object.assign(contest, { finished: 'Locked', winnerId: null })
    await app.names.refresh(projectId)
    expect(app.view.projects[0].dpns?.requests[0].status).toBe('locked')
    await expect(register('ebiks')).rejects.toThrow(/lock/)
  })

  test('an occupied name costs nothing', async () => {
    const { chain, platform, register } = await setup()
    platform.names.set('eb1ks2027', { label: 'ebiks2027', ownerId: 'other' })
    platform.tombstones.add('eb1ks2028')
    const { length } = chain.broadcasts
    await expect(register('ebiks2027')).rejects.toThrow(/somebody else/)
    await expect(register('ebiks2028')).rejects.toThrow(/given up/)
    expect(chain.broadcasts).toHaveLength(length)
    expect(platform.registrations).toBe(1)
  })

  test('continues after a lost response without a second identity or preorder', async () => {
    const { app, platform, register } = await setup()
    platform.loseResponses = true
    await expect(register('ebiks2027')).rejects.toThrow(/response was lost/)
    expect(app.view.projects[0].dpns?.requests[0].status).toBe('registering')
    platform.loseResponses = false
    expect(await register('ebiks2027')).toMatch(/is registered/)
    expect(platform.registrations).toBe(2)
    expect(platform.preorders.size).toBe(1)
  })

  test('continues the funding of the project', async () => {
    const { app, chain, platform, projectId } = await setup()
    await app.core.refresh()
    const input = { projectId, label: 'ebiks2027', password: PASSWORD, source: RESERVE }
    await expect(app.names.register(input)).rejects.toThrow(/funds are safe/)
    const { length } = chain.broadcasts
    chain.mine()
    expect(await app.names.register(input)).toMatch(/is registered/)
    expect(chain.broadcasts).toHaveLength(length)
    expect(platform.registrations).toBe(2)
    expect(app.view.platform.identityId).not.toBe(app.view.projects[0].dpns?.identityId)
  })

  test('the phrase restores the names', async () => {
    const { app, chain, platform, register } = await setup()
    await register('ebiks2027')
    await app.platform.synchronize()
    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    expect(restored.view.platform.identityId).toBe(app.view.platform.identityId)
    expect(restored.view.projects[0].dpns).toMatchObject({ identityId: app.view.projects[0].dpns?.identityId, names: ['ebiks2027'] })
  })
})
