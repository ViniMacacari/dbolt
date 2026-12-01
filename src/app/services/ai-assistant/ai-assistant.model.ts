export type AiChatRole = 'user' | 'assistant'
export type AiAssistantProvider = 'openai' | 'openai-oauth' | 'gemini' | 'anthropic' | 'openrouter'
export type AiAssistantApiKeyProvider = Exclude<AiAssistantProvider, 'openai-oauth'>

export interface AiAssistantLimits {
  maxApiCallsPerMessage: number
  maxDatabaseRequestsPerMessage: number
  maxDatabaseRequestsPerApiCall: number
  maxContextMessages: number
  maxToolResultChars: number
  maxToolTranscriptChars: number
}

export interface AiAssistantSettings {
  provider: AiAssistantProvider
  baseUrl: string
  model: string
  hasApiKey: boolean
  hasApiKeys?: Record<AiAssistantApiKeyProvider, boolean>
  openAiOAuthConnected: boolean
  openAiOAuthRecommendationDismissed: boolean
  maskedApiKey?: string
  limits: AiAssistantLimits
}

export interface AiAssistantSettingsUpdate {
  provider?: AiAssistantProvider
  baseUrl?: string
  model?: string
  apiKey?: string
  clearApiKey?: boolean
  apiKeys?: Partial<Record<AiAssistantApiKeyProvider, string>>
  clearApiKeys?: Partial<Record<AiAssistantApiKeyProvider, boolean>>
  openAiOAuthRecommendationDismissed?: boolean
  limits?: Partial<AiAssistantLimits>
}

export interface AiChatMessage {
  id: string
  role: AiChatRole
  content: string
  createdAt: string
  error?: boolean
  thinkingSeconds?: number
  reasoning?: string
}

export interface AiAssistantConversation {
  id: string
  title: string
  messages: AiChatMessage[]
  createdAt: string
  updatedAt: string
}

export interface AiAssistantConversationsState {
  activeConversationId: string
  conversations: AiAssistantConversation[]
}

export interface AiChatInputSubmit {
  message: string
  allowDatabaseContext: boolean
  includeCurrentSql: boolean
  autoApplyCurrentSql?: boolean
  useDatabaseKnowledge?: boolean
}

export interface AiAssistantApiMessage {
  role: AiChatRole
  content: string
}

export interface AiAssistantChatResponse {
  message: string
  model: string
}

export interface AiSqlEditorRequest {
  sql: string
  mode: 'new-tab' | 'replace-current'
  targetTab?: unknown
}

export interface OpenAiOAuthStatus {
  connected: boolean
  signingIn: boolean
  secureStorageAvailable: boolean
  error?: string
}

export interface OpenAiOAuthLoginStart {
  connected: boolean
  authorizationUrl?: string
}

export type AiAssistantProgressStage =
  | 'analyzing-request'
  | 'searching-database-objects'
  | 'reading-schema'
  | 'reading-table-structure'
  | 'running-readonly-query'
  | 'analyzing-database-results'
  | 'preparing-answer'

export type AiAssistantStreamEvent =
  | { type: 'progress', stage: AiAssistantProgressStage }
  | { type: 'thinking', delta: string }
  | { type: 'answer', delta: string }
  | { type: 'answer-reset' }
  | { type: 'result', data: AiAssistantChatResponse }
  | { type: 'error', message: string }

export interface AiAssistantStreamHandlers {
  onThinking?: (delta: string) => void
  onAnswer?: (delta: string) => void
  onAnswerReset?: () => void
}

export interface AiDatabaseObjectSummary {
  name: string
  type?: string
  table?: string
}

export interface AiReadonlyDatabaseContext {
  readonly: true
  connection: {
    name?: string
    sgbd?: string
    version?: string
    host?: string
    port?: string | number
    database?: string
    schema?: string
    user?: string
  }
  activeTab?: {
    name?: string
    type?: string
  }
  objectCounts: {
    tables: number
    views: number
    procedures: number
    indexes: number
  }
  objects: {
    tables: AiDatabaseObjectSummary[]
    views: AiDatabaseObjectSummary[]
    procedures: AiDatabaseObjectSummary[]
    indexes: AiDatabaseObjectSummary[]
  }
  truncated: boolean
}

export interface AiReadonlyDatabaseToolContext {
  connectionName?: string
  sgbd?: string
  version?: string
  database?: string
  schema?: string
  connectionKey?: string
}

export interface ApiResponse<T> {
  success: boolean
  data?: T
  message?: string
  error?: string
}
