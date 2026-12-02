import { ConnectionTargetsService } from './connection-targets.service'
import { InternalApiService } from '../requests/internal-api.service'

describe('ConnectionTargetsService', () => {
  let api: jasmine.SpyObj<InternalApiService>
  let service: ConnectionTargetsService

  const source = {
    database: 'Postgres',
    version: 'v9',
    host: 'localhost',
    port: 5432,
    user: 'app',
    password: 'secret'
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<InternalApiService>('InternalApiService', ['get', 'post'])
    api.post.and.resolveTo({ success: true } as any)
    service = new ConnectionTargetsService(api)
  })

  it('knows which engines use a default database, a default schema or neither', () => {
    expect(service.requiresDatabase('Postgres')).toBeTrue()
    expect(service.requiresSchema('Postgres')).toBeTrue()
    expect(service.requiresDatabase('Oracle')).toBeFalse()
    expect(service.requiresSchema('Oracle')).toBeTrue()
    expect(service.requiresSchema('MySQL')).toBeFalse()
    expect(service.supportsDefaultTarget('SQLite')).toBeFalse()
    expect(service.supportsDefaultTarget('Firebird')).toBeFalse()
  })

  it('loads targets through a temporary connection and closes it afterwards', async () => {
    api.get.and.resolveTo({ success: true, data: [{ database: 'sales', schemas: ['public', 'audit'] }] } as any)

    const entries = await service.load(source)

    expect(entries).toEqual([{ database: 'sales', schemas: ['public', 'audit'] }])
    const connectKey = (api.post.calls.argsFor(0)[1] as any).connectionKey
    expect(api.post.calls.argsFor(0)[0]).toBe('/api/Postgres/v9/connect')
    expect(api.post).toHaveBeenCalledWith('/api/Postgres/v9/disconnect', { connectionKey: connectKey })
  })

  it('closes the temporary connection even when listing fails', async () => {
    api.get.and.resolveTo({ success: false, error: 'permission denied' } as any)

    await expectAsync(service.load(source)).toBeRejectedWithError('permission denied')

    expect(api.post.calls.mostRecent().args[0]).toBe('/api/Postgres/v9/disconnect')
  })

  it('reads schemas from the selected database or from the only entry', () => {
    const entries = [
      { database: 'sales', schemas: ['public'] },
      { database: 'hr', schemas: ['people'] }
    ]

    expect(service.schemasFor('Postgres', entries, 'hr')).toEqual(['people'])
    expect(service.schemasFor('Oracle', [{ database: 'ORCL', schemas: ['APP'] }], '')).toEqual(['APP'])
  })

  it('suggests the current value, a common default schema or the only option', () => {
    expect(service.suggestSchema(['audit', 'public'])).toBe('public')
    expect(service.suggestSchema(['APP'])).toBe('APP')
    expect(service.suggestSchema(['a', 'b'], 'b')).toBe('b')
    expect(service.suggestSchema(['a', 'b'])).toBe('')
    expect(service.suggestDatabase([{ database: 'only', schemas: [] }])).toBe('only')
  })

  it('keeps only the parts of the default target the engine uses', () => {
    expect(service.toDefaultTarget('MySQL', 'sales', 'ignored')).toEqual({ defaultDatabase: 'sales', defaultSchema: undefined })
    expect(service.toDefaultTarget('Hana', 'ignored', 'APP')).toEqual({ defaultDatabase: undefined, defaultSchema: 'APP' })
  })
})
