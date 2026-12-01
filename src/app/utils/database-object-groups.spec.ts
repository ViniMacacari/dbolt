import {
  createEmptyDatabaseObjectGroups,
  getDatabaseObjectGroup,
  getEngineObjectGroups,
  groupDatabaseObjectRows,
  isDatabaseObjectGroup
} from './database-object-groups'

describe('database object groups', () => {
  it('maps object types to their groups', () => {
    expect(getDatabaseObjectGroup('table')).toBe('tables')
    expect(getDatabaseObjectGroup('materialized_view')).toBe('materializedViews')
    expect(getDatabaseObjectGroup('FUNCTION')).toBe('functions')
    expect(getDatabaseObjectGroup('domain')).toBe('types')
    expect(getDatabaseObjectGroup('event')).toBe('events')
    expect(getDatabaseObjectGroup('package')).toBe('packages')
    expect(getDatabaseObjectGroup('unknown')).toBeNull()
  })

  it('groups rows by object type', () => {
    const groups = groupDatabaseObjectRows([
      { name: 'customers', type: 'table' },
      { name: 'active_customers', type: 'view' },
      { name: 'calculate_total', type: 'function' },
      { name: 'refresh_cache', type: 'procedure' },
      { name: 'customers_audit', type: 'trigger', table: 'customers' },
      { name: 'customer_seq', type: 'sequence' },
      { name: 'customer_alias', type: 'synonym' },
      { name: 'money_amount', type: 'domain' },
      { name: 'address_type', type: 'type' },
      { name: 'nightly_cleanup', type: 'event' },
      { name: 'customers_pk', type: 'index', table: 'customers' }
    ])

    expect(groups.tables.map((row) => row.name)).toEqual(['customers'])
    expect(groups.procedures.map((row) => row.name)).toEqual(['refresh_cache'])
    expect(groups.functions.map((row) => row.name)).toEqual(['calculate_total'])
    expect(groups.triggers.map((row) => row.name)).toEqual(['customers_audit'])
    expect(groups.sequences.map((row) => row.name)).toEqual(['customer_seq'])
    expect(groups.synonyms.map((row) => row.name)).toEqual(['customer_alias'])
    expect(groups.types.map((row) => row.name)).toEqual(['money_amount', 'address_type'])
    expect(groups.events.map((row) => row.name)).toEqual(['nightly_cleanup'])
    expect(groups.indexes.map((row) => row.name)).toEqual(['customers_pk'])
  })

  it('lists the groups supported by each engine', () => {
    expect(getEngineObjectGroups('SQLite')).toEqual(['tables', 'views', 'triggers', 'indexes'])
    expect(getEngineObjectGroups('MySQL')).toContain('events')
    expect(getEngineObjectGroups('Postgres')).toContain('materializedViews')
    expect(getEngineObjectGroups('SqlServer')).toContain('synonyms')
    expect(getEngineObjectGroups('Hana')).toContain('sequences')
    expect(getEngineObjectGroups('Oracle')).toContain('packages')
    expect(getEngineObjectGroups('Oracle')).not.toContain('events')
    expect(getEngineObjectGroups('MariaDB')).toContain('sequences')
    expect(getEngineObjectGroups('MariaDB')).toContain('events')
    expect(getEngineObjectGroups('MySQL')).not.toContain('sequences')
    expect(getEngineObjectGroups('Firebird')).toContain('packages')
    expect(getEngineObjectGroups('Firebird')).toContain('types')
    expect(getEngineObjectGroups('Firebird')).not.toContain('synonyms')
  })

  it('shows unsupported groups only when they have objects', () => {
    const groups = createEmptyDatabaseObjectGroups()
    groups.events = [{ name: 'nightly_cleanup', type: 'event' }]

    expect(getEngineObjectGroups('SQLite', groups)).toContain('events')
    expect(getEngineObjectGroups('SQLite', groups)).not.toContain('sequences')
  })

  it('validates group names', () => {
    expect(isDatabaseObjectGroup('triggers')).toBeTrue()
    expect(isDatabaseObjectGroup('packages')).toBeTrue()
    expect(isDatabaseObjectGroup('jobs')).toBeFalse()
  })
})
