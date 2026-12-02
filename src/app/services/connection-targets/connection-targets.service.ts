import { Injectable } from '@angular/core'

import { InternalApiService } from '../requests/internal-api.service'
import { getDatabaseEngineProfile } from '../../config/database-engines.config'

export interface ConnectionTargetEntry {
  database: string
  schemas: string[]
}

export interface ConnectionTargetSource {
  database: string
  version: string
  host: string
  port: string | number | null
  user?: string
  password?: string
  serviceName?: string
  databasePath?: string
}

export interface ConnectionDefaultTarget {
  defaultDatabase?: string
  defaultSchema?: string
}

const PREFERRED_SCHEMAS = ['public', 'dbo']

@Injectable({
  providedIn: 'root'
})
export class ConnectionTargetsService {
  constructor(private IAPI: InternalApiService) { }

  supportsDefaultTarget(engine: string): boolean {
    return this.requiresDatabase(engine) || this.requiresSchema(engine)
  }

  requiresDatabase(engine: string): boolean {
    return Boolean(getDatabaseEngineProfile(engine).defaultDatabase)
  }

  requiresSchema(engine: string): boolean {
    return Boolean(getDatabaseEngineProfile(engine).defaultSchema)
  }

  async load(source: ConnectionTargetSource): Promise<ConnectionTargetEntry[]> {
    const baseUrl = `/api/${source.database}/${source.version}`
    const connectionKey = `targets-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

    try {
      const connectionResult: any = await this.IAPI.post(`${baseUrl}/connect`, {
        host: source.host,
        port: source.port,
        user: source.user,
        password: source.password,
        serviceName: source.serviceName,
        databasePath: source.databasePath,
        connectionKey
      })

      if (connectionResult?.success === false) {
        throw new Error(connectionResult.error || connectionResult.message)
      }

      const response: any = await this.IAPI.get(
        `${baseUrl}/list-databases-and-schemas?connectionKey=${encodeURIComponent(connectionKey)}`
      )

      if (response?.success === false) {
        throw new Error(response.error || response.message)
      }

      return (Array.isArray(response?.data) ? response.data : []).map((entry: any) => ({
        database: String(entry?.database ?? ''),
        schemas: Array.isArray(entry?.schemas) ? entry.schemas.map((schema: unknown) => String(schema)) : []
      }))
    } finally {
      void this.IAPI.post(`${baseUrl}/disconnect`, { connectionKey }).catch(() => undefined)
    }
  }

  schemasFor(engine: string, entries: ConnectionTargetEntry[], database: string): string[] {
    const entry = this.requiresDatabase(engine)
      ? entries.find((item) => item.database === database)
      : entries[0]

    return entry?.schemas ?? []
  }

  suggestDatabase(entries: ConnectionTargetEntry[], current = ''): string {
    if (current && entries.some((entry) => entry.database === current)) return current
    return entries.length === 1 ? entries[0].database : ''
  }

  suggestSchema(schemas: string[], current = ''): string {
    if (current && schemas.includes(current)) return current

    const preferred = schemas.find((schema) => PREFERRED_SCHEMAS.includes(schema.toLowerCase()))
    if (preferred) return preferred

    return schemas.length === 1 ? schemas[0] : ''
  }

  toDefaultTarget(engine: string, database: string, schema: string): ConnectionDefaultTarget {
    return {
      defaultDatabase: this.requiresDatabase(engine) ? database || undefined : undefined,
      defaultSchema: this.requiresSchema(engine) ? schema || undefined : undefined
    }
  }
}
