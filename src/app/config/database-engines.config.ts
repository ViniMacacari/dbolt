export type DatabaseEngineKind = 'server' | 'file'
export type DatabaseFileKind = 'sqlite' | 'firebird'

export interface DatabaseEngineProfile {
  label: string
  kind: DatabaseEngineKind
  defaultPort: number | null
  descriptionKey: string
  fileKind?: DatabaseFileKind
  requiresServiceName?: boolean
  requiresDatabasePath?: boolean
  defaultDatabase?: boolean
  defaultSchema?: boolean
}

export const DATABASE_ENGINE_PROFILES: Readonly<Record<string, DatabaseEngineProfile>> = {
  Postgres: {
    label: 'PostgreSQL',
    kind: 'server',
    defaultPort: 5432,
    descriptionKey: 'connection.engine.postgres',
    defaultDatabase: true,
    defaultSchema: true
  },
  MySQL: { label: 'MySQL', kind: 'server', defaultPort: 3306, descriptionKey: 'connection.engine.mysql', defaultDatabase: true },
  SqlServer: {
    label: 'SQL Server',
    kind: 'server',
    defaultPort: 1433,
    descriptionKey: 'connection.engine.sqlserver',
    defaultDatabase: true,
    defaultSchema: true
  },
  Oracle: {
    label: 'Oracle',
    kind: 'server',
    defaultPort: 1521,
    descriptionKey: 'connection.engine.oracle',
    requiresServiceName: true,
    defaultSchema: true
  },
  MariaDB: { label: 'MariaDB', kind: 'server', defaultPort: 3306, descriptionKey: 'connection.engine.mariadb', defaultDatabase: true },
  Hana: { label: 'SAP HANA', kind: 'server', defaultPort: 30015, descriptionKey: 'connection.engine.hana', defaultSchema: true },
  Firebird: {
    label: 'Firebird',
    kind: 'server',
    defaultPort: 3050,
    descriptionKey: 'connection.engine.firebird',
    fileKind: 'firebird',
    requiresDatabasePath: true
  },
  SQLite: { label: 'SQLite', kind: 'file', defaultPort: null, descriptionKey: 'connection.engine.sqlite', fileKind: 'sqlite' }
}

export const DATABASE_ENGINE_ORDER: readonly string[] = [
  'Postgres',
  'MySQL',
  'SqlServer',
  'Oracle',
  'MariaDB',
  'Hana',
  'Firebird',
  'SQLite'
]

export const DEFAULT_DATABASE_ENGINE_PROFILE: DatabaseEngineProfile = {
  label: '',
  kind: 'server',
  defaultPort: null,
  descriptionKey: 'connection.engine.generic'
}

export function getDatabaseEngineProfile(name: string): DatabaseEngineProfile {
  const profile = DATABASE_ENGINE_PROFILES[name]
  return profile ?? { ...DEFAULT_DATABASE_ENGINE_PROFILE, label: name }
}

export function sortDatabaseEngines<T extends { name: string }>(engines: T[]): T[] {
  const position = (name: string) => {
    const index = DATABASE_ENGINE_ORDER.indexOf(name)
    return index === -1 ? DATABASE_ENGINE_ORDER.length : index
  }

  return [...engines].sort((left, right) => position(left.name) - position(right.name) || left.name.localeCompare(right.name))
}
