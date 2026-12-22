import { describe, expect, it } from 'vitest'
import { createSnapshots } from '../snapshot.js'
import { createMemorySnapshotStore } from './memory.js'
import { testSnapshotStore } from './store-contract.js'

describe('createMemorySnapshotStore', () => {
  testSnapshotStore(createMemorySnapshotStore)

  it('a caller cannot change a stored snapshot through the values it derived or read', async () => {
    const snapshots = createSnapshots({ store: createMemorySnapshotStore() })
    const derived = { posts: ['a'] }
    const refreshed = await snapshots.refresh('home', async () => derived)
    derived.posts.push('derived')
    refreshed.value.posts.push('refreshed')
    const read = await snapshots.read<typeof derived>('home')
    read?.value.posts.push('read')
    await expect(snapshots.read('home')).resolves.toMatchObject({ value: { posts: ['a'] } })
  })

  it('does not share snapshots between stores', async () => {
    await createMemorySnapshotStore().keep([{ name: 'home', at: 1, value: '1' }])
    await expect(createMemorySnapshotStore().read(['home'])).resolves.toEqual([])
  })
})
