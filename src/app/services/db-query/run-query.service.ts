import { Injectable } from '@angular/core'
import { GetDbschemaService } from '../db-info/get-dbschema.service'
import { InternalApiService } from '../requests/internal-api.service'
import { ConnectionContextService } from '../connection-context/connection-context.service'
import { RepeatedStringDeduplicator } from '../../utils/query-result-memory'

@Injectable({
  providedIn: 'root'
})
export class RunQueryService {

  constructor(
    private dbSchemas: GetDbschemaService,
    private IAPI: InternalApiService,
    private connectionContext: ConnectionContextService
  ) { }

  queryLines: number | null = null
  queryColumns: string[] = []

  async runSQL(
    sql: string,
    lines: number | null = null,
    dbContext: any = null,
    signal?: AbortSignal
  ): Promise<any> {
    const selectedContext = dbContext || this.dbSchemas.getSelectedSchemaDB()
    const db = await this.connectionContext.ensureContext(selectedContext)

    try {
      return await this.executeSQL(db, sql, lines, signal)
    } catch (error: any) {
      if (signal?.aborted || !this.connectionContext.isConnectionError(error)) {
        throw error
      }

      this.connectionContext.forgetContext(db.connectionKey)
      const reconnectedDb = await this.connectionContext.ensureContext(db, true)
      return await this.executeSQL(reconnectedDb, sql, lines, signal)
    }
  }

  async runReadOnlySQL(
    sql: string,
    maxRows: number,
    dbContext: any = null,
    signal?: AbortSignal
  ): Promise<Array<Record<string, unknown>>> {
    const selectedContext = dbContext || this.dbSchemas.getSelectedSchemaDB()
    const db = await this.connectionContext.ensureContext(selectedContext)

    try {
      return await this.executeReadOnlySQL(db, sql, maxRows, signal)
    } catch (error: any) {
      if (signal?.aborted || !this.connectionContext.isConnectionError(error)) {
        throw error
      }

      this.connectionContext.forgetContext(db.connectionKey)
      const reconnectedDb = await this.connectionContext.ensureContext(db, true)
      return await this.executeReadOnlySQL(reconnectedDb, sql, maxRows, signal)
    }
  }

  private async executeSQL(
    db: any,
    sql: string,
    lines: number | null,
    signal?: AbortSignal
  ): Promise<any> {
    const url = `/api/${db.sgbd}/${db.version}/query`
    const body = {
      sql,
      maxLines: lines,
      connectionKey: db.connectionKey
    }
    const deduplicator = new RepeatedStringDeduplicator()
    const { meta, rows } = await this.IAPI.postRowStream<Record<string, any>>(url, body, {
      signal,
      onMeta: (receivedMeta) => {
        const expectedRows = Number(receivedMeta['rowCount'] ?? receivedMeta['result']?.length ?? 0)
        deduplicator.setExpectedRows(expectedRows)
      },
      transformRow: (row) => deduplicator.add(row)
    })
    const response: any = meta

    this.queryLines = response.totalRows
    this.queryColumns = response.columns || []

    if (response?.type === 'meta' || Array.isArray(response?.result)) {
      return rows
    } else if (response.success) {
      return [{
        Status: 'Success',
        Message: response.message || 'Command executed successfully.'
      }]
    } else {
      throw new Error('Invalid data response.')
    }
  }

  private async executeReadOnlySQL(
    db: any,
    sql: string,
    maxRows: number,
    signal?: AbortSignal
  ): Promise<Array<Record<string, unknown>>> {
    const request = {
      context: {
        connectionName: db.name,
        sgbd: db.sgbd,
        version: db.version,
        database: db.database,
        schema: db.schema,
        connectionKey: db.connectionKey
      },
      sql,
      maxRows
    }
    const response: any = signal
      ? await this.IAPI.postWithSignal('/api/ai-assistant/readonly/query', request, signal)
      : await this.IAPI.post('/api/ai-assistant/readonly/query', request)

    if (!response?.success || !Array.isArray(response?.data?.rows)) {
      throw new Error(response?.error || response?.message || 'Invalid read-only query response.')
    }

    return response.data.rows
  }

  getQueryLines(): number | null {
    return this.queryLines
  }

  getQueryColumns(): string[] {
    return this.queryColumns
  }
}
