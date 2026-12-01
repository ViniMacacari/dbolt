export type DatabaseLogoName = 'firebird' | 'hana' | 'mariadb' | 'mysql' | 'oracle' | 'postgres' | 'sqlite' | 'sqlserver'

export const DATABASE_LOGO_BY_TYPE: Readonly<Record<string, DatabaseLogoName>> = {
  firebird: 'firebird',
  firebirdsql: 'firebird',
  hana: 'hana',
  saphana: 'hana',
  mysql: 'mysql',
  mariadb: 'mariadb',
  oracle: 'oracle',
  oracledatabase: 'oracle',
  postgres: 'postgres',
  postgresql: 'postgres',
  pg: 'postgres',
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  sqlserver: 'sqlserver',
  mssql: 'sqlserver',
  microsoftsqlserver: 'sqlserver'
}

export const DATABASE_LOGO_FALLBACK = 'icons/database.png'
