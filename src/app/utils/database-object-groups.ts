export type DatabaseObjectGroup =
  | 'tables'
  | 'views'
  | 'materializedViews'
  | 'procedures'
  | 'functions'
  | 'packages'
  | 'triggers'
  | 'sequences'
  | 'synonyms'
  | 'types'
  | 'events'
  | 'indexes'

export type GroupedDatabaseObjectRows = Record<DatabaseObjectGroup, any[]>

export const DATABASE_OBJECT_GROUPS: DatabaseObjectGroup[] = [
  'tables',
  'views',
  'materializedViews',
  'procedures',
  'functions',
  'packages',
  'triggers',
  'sequences',
  'synonyms',
  'types',
  'events',
  'indexes'
]

const GROUP_OBJECT_TYPES: Record<DatabaseObjectGroup, string[]> = {
  tables: ['table'],
  views: ['view'],
  materializedViews: ['materialized_view'],
  procedures: ['procedure'],
  functions: ['function'],
  packages: ['package'],
  triggers: ['trigger'],
  sequences: ['sequence'],
  synonyms: ['synonym'],
  types: ['type', 'domain'],
  events: ['event'],
  indexes: ['index']
}

const ENGINE_OBJECT_GROUPS: Record<string, DatabaseObjectGroup[]> = {
  hana: ['tables', 'views', 'procedures', 'functions', 'triggers', 'sequences', 'synonyms', 'indexes'],
  postgres: ['tables', 'views', 'materializedViews', 'procedures', 'functions', 'triggers', 'sequences', 'types', 'indexes'],
  mysql: ['tables', 'views', 'procedures', 'functions', 'triggers', 'events', 'indexes'],
  mariadb: ['tables', 'views', 'procedures', 'functions', 'triggers', 'events', 'sequences', 'indexes'],
  sqlserver: ['tables', 'views', 'procedures', 'functions', 'triggers', 'sequences', 'synonyms', 'types', 'indexes'],
  sqlite: ['tables', 'views', 'triggers', 'indexes'],
  oracle: ['tables', 'views', 'materializedViews', 'procedures', 'functions', 'packages', 'triggers', 'sequences', 'synonyms', 'types', 'indexes'],
  firebird: ['tables', 'views', 'procedures', 'functions', 'packages', 'triggers', 'sequences', 'types', 'indexes']
}

const DEFAULT_OBJECT_GROUPS: DatabaseObjectGroup[] = ['tables', 'views', 'procedures', 'indexes']

export function isDatabaseObjectGroup(value: unknown): value is DatabaseObjectGroup {
  return typeof value === 'string' && DATABASE_OBJECT_GROUPS.includes(value as DatabaseObjectGroup)
}

export function createEmptyDatabaseObjectGroups(): GroupedDatabaseObjectRows {
  return DATABASE_OBJECT_GROUPS.reduce((groups, group) => {
    groups[group] = []
    return groups
  }, {} as GroupedDatabaseObjectRows)
}

export function getDatabaseObjectGroup(objectType: unknown): DatabaseObjectGroup | null {
  const type = String(objectType || '').toLowerCase()
  return DATABASE_OBJECT_GROUPS.find((group) => GROUP_OBJECT_TYPES[group].includes(type)) ?? null
}

export function groupDatabaseObjectRows(rows: any[]): GroupedDatabaseObjectRows {
  const groups = createEmptyDatabaseObjectGroups()

  rows.forEach((row) => {
    const group = getDatabaseObjectGroup(row?.type ?? row?.TYPE)
    if (group) groups[group].push(row)
  })

  return groups
}

export function getEngineObjectGroups(sgbd: unknown, groups: Partial<GroupedDatabaseObjectRows> = {}): DatabaseObjectGroup[] {
  const supportedGroups = ENGINE_OBJECT_GROUPS[String(sgbd || '').toLowerCase()] ?? DEFAULT_OBJECT_GROUPS

  return DATABASE_OBJECT_GROUPS.filter((group) =>
    supportedGroups.includes(group) || Boolean(groups[group]?.length)
  )
}
