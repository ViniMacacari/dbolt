import { Injectable } from '@angular/core'
import { InternalApiService } from '../requests/internal-api.service'
import { ConnectionsService, SavedConnection } from '../resolve-connections/connections.service'
import { AppSettingsService } from '../app-settings/app-settings.service'

interface EnsuredContextState {
  stateKey: string
  lastUsedAt: number
}

@Injectable({
  providedIn: 'root'
})
export class ConnectionContextService {
  private ensuredContexts = new Map<string, EnsuredContextState>()
  private ensureQueues = new Map<string, Promise<void>>()

  constructor(
    private IAPI: InternalApiService,
    private connectionsService: ConnectionsService,
    private appSettings: AppSettingsService
  ) { }

  createContext(schemaDb: any, forceNewKey: boolean = false): any {
    if (!schemaDb) return schemaDb

    return {
      ...schemaDb,
      connectionKey: forceNewKey
        ? this.createConnectionKey()
        : schemaDb.connectionKey || this.createConnectionKey()
    }
  }

  async ensureContext(schemaDb: any, forceReconnect: boolean = false): Promise<any> {
    let context = this.createContext(schemaDb)

    if (!context?.sgbd && !context?.connId && !context?.connectionId) {
      throw new Error('No database connection selected for this tab.')
    }

    const connection = await this.resolveSavedConnection(context)
    context = this.enrichContextWithConnection(context, connection)

    if (!context?.sgbd || !context?.version) {
      throw new Error('No database connection selected for this tab.')
    }

    const stateKey = [
      context.connectionKey,
      connection.id,
      connection.host,
      connection.port,
      connection.user,
      context.sgbd,
      context.version,
      context.database,
      context.schema
    ].join(':')

    return this.runExclusive(context.connectionKey, async () => {
      const ensuredContext = this.ensuredContexts.get(context.connectionKey)
      if (
        !forceReconnect &&
        ensuredContext?.stateKey === stateKey &&
        !this.isExpired(ensuredContext)
      ) {
        ensuredContext.lastUsedAt = Date.now()
        return context
      }

      await this.connectContext(context, connection)

      this.ensuredContexts.set(context.connectionKey, {
        stateKey,
        lastUsedAt: Date.now()
      })
      return context
    })
  }

  forgetContext(connectionKey?: string): void {
    if (!connectionKey) return

    this.ensuredContexts.delete(connectionKey)
  }

  isConnectionError(error: any): boolean {
    const errorText = [
      error?.message,
      error?.error,
      error?.code,
      error?.sqlState
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()

    return [
      'not connected',
      'no active connection',
      'connection down',
      'connection is closed',
      'connection closed',
      'connection terminated',
      'connection lost',
      'connection reset',
      'socket closed',
      'server closed the connection',
      'client has encountered a connection error',
      'protocol_connection_lost',
      'econnreset',
      'econnrefused',
      'econnaborted',
      'econnclosed',
      'enotopen',
      'esocket',
      'etimedout',
      'ehostunreach',
      'enetunreach',
      'enetdown',
      'enotfound',
      'epipe',
      'socket hang up',
      '-10807',
      '-10108'
    ].some((connectionError) => errorText.includes(connectionError))
  }

  toQueryString(schemaDb: any, additionalParams: Record<string, unknown> = {}): string {
    const params = new URLSearchParams()

    if (schemaDb?.connectionKey) {
      params.set('connectionKey', String(schemaDb.connectionKey))
    }

    Object.entries(additionalParams).forEach(([key, value]) => {
      if (value !== undefined && value !== null && String(value).trim()) {
        params.set(key, String(value))
      }
    })

    const queryString = params.toString()
    return queryString ? `?${queryString}` : ''
  }

  withoutRuntimeFields(schemaDb: any): any {
    if (!schemaDb) return schemaDb

    const { connectionKey, ...persistableSchemaDb } = schemaDb
    return persistableSchemaDb
  }

  private runExclusive<T>(connectionKey: string, task: () => Promise<T>): Promise<T> {
    const previous = this.ensureQueues.get(connectionKey) || Promise.resolve()
    const current = previous.then(task, task)
    const tail: Promise<void> = current
      .then(() => undefined, () => undefined)
      .then(() => {
        if (this.ensureQueues.get(connectionKey) === tail) {
          this.ensureQueues.delete(connectionKey)
        }
      })

    this.ensureQueues.set(connectionKey, tail)

    return current
  }

  private createConnectionKey(): string {
    return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  }

  private async connectContext(context: any, connection: SavedConnection): Promise<void> {
    await this.IAPI.post(`/api/${context.sgbd}/${context.version}/connect`, {
      host: connection.host,
      port: connection.port,
      user: connection.user,
      password: connection.password,
      serviceName: connection.serviceName,
      databasePath: connection.databasePath,
      connectionKey: context.connectionKey
    })

    if (context.database || context.schema) {
      await this.IAPI.post(`/api/${context.sgbd}/${context.version}/set-schema`, {
        database: context.database,
        schema: context.schema,
        connectionKey: context.connectionKey
      })
    }
  }

  private isExpired(state: EnsuredContextState): boolean {
    const expirationMinutes = this.appSettings.getConnectionExpirationMinutes()
    const expirationMs = expirationMinutes * 60 * 1000

    return Date.now() - state.lastUsedAt >= expirationMs
  }

  private async resolveSavedConnection(context: any): Promise<SavedConnection> {
    const connectionId = context.connId || context.connectionId
    if (connectionId) {
      return this.connectionsService.getConnectionById(connectionId)
    }

    const connections = await this.connectionsService.loadConnections()
    const matchedConnection = connections.find((connection) =>
      this.sameSavedConnection(connection, context)
    )

    if (!matchedConnection) {
      throw new Error('Selected connection was not found in saved connections.')
    }

    return matchedConnection
  }

  private sameSavedConnection(connection: SavedConnection, context: any): boolean {
    const sameDatabase = connection.database === context.sgbd
    const sameHost = !context.host || connection.host === context.host
    const samePort = !context.port || String(connection.port) === String(context.port)
    const sameName = !context.name || connection.name === context.name

    return sameDatabase && sameHost && samePort && sameName
  }

  private enrichContextWithConnection(context: any, connection: SavedConnection): any {
    return {
      ...context,
      connId: context.connId || context.connectionId || connection.id,
      name: context.name || connection.name,
      host: context.host || connection.host,
      port: context.port || connection.port,
      sgbd: context.sgbd || connection.database,
      version: context.version || connection.version
    }
  }
}
