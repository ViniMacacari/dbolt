export type DatabaseLogoName = 'hana' | 'mysql' | 'oracle' | 'postgres' | 'sqlite' | 'sqlserver'

export const DATABASE_LOGO_BY_TYPE: Readonly<Record<string, DatabaseLogoName>> = {
  hana: 'hana',
  saphana: 'hana',
  mysql: 'mysql',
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
