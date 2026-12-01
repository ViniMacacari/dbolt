import { CommonModule } from '@angular/common'
import { Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, SimpleChanges } from '@angular/core'
import {
  AppSettingsService,
  AppTheme,
  SqlFormatterCommaStyle,
  SqlHighlightColorKey,
  SqlHighlightColors,
  SqlHighlightMode,
  TableAutocompleteMatchMode
} from '../../../services/app-settings/app-settings.service'
import { ConnectionsService, SavedConnection } from '../../../services/resolve-connections/connections.service'
import { InternalApiService } from '../../../services/requests/internal-api.service'
import { InputListComponent } from '../input-list/input-list.component'
import { ButtonComponent } from '../button/button.component'
import { LoadingComponent } from '../../modal/loading/loading.component'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { AppLanguage } from '../../../services/language/language.model'
import { AiAssistantSettingsService } from '../../../services/ai-assistant/ai-assistant-settings.service'
import { AppThemeService } from '../../../services/theme/app-theme.service'
import {
  AiAssistantApiKeyProvider,
  AiAssistantLimits,
  AiAssistantProvider,
  AiAssistantSettings
} from '../../../services/ai-assistant/ai-assistant.model'
import { OpenAiOAuthSessionService } from '../../../services/ai-assistant/openai-oauth-session.service'
import {
  ANTHROPIC_MODEL_OPTIONS,
  formatAiModelLabel,
  GEMINI_MODEL_OPTIONS,
  OPENAI_MODEL_OPTIONS
} from '../../../services/ai-assistant/ai-assistant-model-catalog'
import { expandCollapse, fadeIn, fadeInOut, slideInOut } from '../../../animations/dbolt-animations'

type SettingsTab = 'query' | 'connections' | 'autocomplete' | 'highlight' | 'appearance' | 'language' | 'ai'

const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1/chat/completions'
const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_AI_LIMITS: AiAssistantLimits = {
  maxApiCallsPerMessage: 4,
  maxDatabaseRequestsPerMessage: 4,
  maxDatabaseRequestsPerApiCall: 2,
  maxContextMessages: 10,
  maxToolResultChars: 9000,
  maxToolTranscriptChars: 18000
}

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, InputListComponent, ButtonComponent],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  animations: [expandCollapse, fadeIn, fadeInOut, slideInOut]
})
export class SettingsComponent implements OnInit, OnChanges, OnDestroy {
  @Input() initialTab: SettingsTab | null = null
  @Output() aiSettingsSaved = new EventEmitter<AiAssistantSettings>()
  activeTab: SettingsTab = 'query'
  defaultQueryRows: number
  connectionExpirationMinutes: number
  sqlSyntaxValidationEnabled: boolean
  tableAutocompleteEnabled: boolean
  tableAutocompleteMatchMode: TableAutocompleteMatchMode
  columnAutocompleteEnabled: boolean
  autoQuoteCapitalizedColumns: boolean
  sqlFormatterIndentSize: number
  sqlFormatterUppercaseKeywords: boolean
  sqlFormatterCommaStyle: SqlFormatterCommaStyle
  sqlFormatterBlankLineBetweenStatements: boolean
  sqlFormatterIndentCreateBody: boolean
  sqlChangeHighlightsEnabled: boolean
  sqlHighlightMode: SqlHighlightMode
  sqlHighlightColors: SqlHighlightColors
  appLanguage: AppLanguage
  appTheme: AppTheme
  readonly appLanguageOptions: { value: AppLanguage, label: string }[]
  appThemeOptions: { value: AppTheme, label: string }[]
  savedMessage: string = ''
  expirationSavedMessage: string = ''
  syntaxValidationSavedMessage: string = ''
  formatterSavedMessage: string = ''
  highlightSavedMessage: string = ''
  sqlChangeHighlightsSavedMessage: string = ''
  languageSavedMessage: string = ''
  themeSavedMessage: string = ''
  tableAutocompleteSavedMessage: string = ''
  tableMatchModeSavedMessage: string = ''
  columnAutocompleteSavedMessage: string = ''
  autoQuoteCapitalizedColumnsSavedMessage: string = ''
  connectionMessage: string = ''
  connectionError: string = ''
  connections: SavedConnection[] = []
  connectionOptions: { id: number, label: string }[] = []
  selectedConnection: SavedConnection | null = null
  targetOptionsLoaded: boolean = false
  schemaOptions: any[] = []
  defaultDatabaseList: { name: string }[] = []
  defaultSchemaList: { name: string }[] = []
  selectedDefaultDatabase: string = ''
  selectedDefaultSchema: string = ''
  aiSettings: AiAssistantSettings | null = null
  aiSettingsLoading: boolean = false
  aiSettingsSaving: boolean = false
  aiRemovingApiKey: AiAssistantApiKeyProvider | null = null
  aiSettingsMessage: string = ''
  aiSettingsError: string = ''
  aiProvider: AiAssistantProvider = 'openai'
  aiModel: string = 'gpt-5.4-mini'
  aiBaseUrl: string = DEFAULT_AI_BASE_URL
  aiCustomEndpointEnabled: boolean = false
  aiOpenAiOAuthConnected: boolean = false
  aiOpenAiOAuthSigningIn: boolean = false
  aiOpenAiOAuthLoadingModels: boolean = false
  aiOpenAiOAuthModels: { label: string, value: string }[] = []
  aiApiKeys: Record<AiAssistantApiKeyProvider, string> = {
    openai: '',
    gemini: '',
    anthropic: '',
    openrouter: ''
  }
  aiLimits: AiAssistantLimits = { ...DEFAULT_AI_LIMITS }
  readonly aiProviderOptions: { label: string, value: AiAssistantProvider }[] = [
    { label: 'OpenAI', value: 'openai' },
    { label: 'OpenAI OAuth', value: 'openai-oauth' },
    { label: 'Gemini', value: 'gemini' },
    { label: 'Claude', value: 'anthropic' },
    { label: 'OpenRouter', value: 'openrouter' }
  ]
  readonly aiApiKeyFields: { provider: AiAssistantApiKeyProvider, label: string }[] = [
    { provider: 'openai', label: 'OpenAI' },
    { provider: 'gemini', label: 'Gemini' },
    { provider: 'anthropic', label: 'Claude' },
    { provider: 'openrouter', label: 'OpenRouter' }
  ]
  readonly openAiModelOptions = OPENAI_MODEL_OPTIONS
  readonly geminiModelOptions = GEMINI_MODEL_OPTIONS
  readonly anthropicModelOptions = ANTHROPIC_MODEL_OPTIONS
  private readonly autoSaveTasks = new Map<string, {
    timeout: number
    action: () => void | Promise<void>
  }>()
  private aiSettingsRevision: number = 0
  private aiSaveInProgress: boolean = false
  private aiSavePending: boolean = false
  private connectionSaveInProgress: boolean = false
  private connectionSavePending: boolean = false

  constructor(
    private settings: AppSettingsService,
    private connectionsService: ConnectionsService,
    private IAPI: InternalApiService,
    private language: AppLanguageService,
    private aiSettingsService: AiAssistantSettingsService,
    private openAiOAuth: OpenAiOAuthSessionService,
    private theme: AppThemeService
  ) {
    this.defaultQueryRows = this.settings.getDefaultQueryRows()
    this.connectionExpirationMinutes = this.settings.getConnectionExpirationMinutes()
    this.sqlSyntaxValidationEnabled = this.settings.isSqlSyntaxValidationEnabled()
    this.tableAutocompleteEnabled = this.settings.isTableAutocompleteEnabled()
    this.tableAutocompleteMatchMode = this.settings.getTableAutocompleteMatchMode()
    this.columnAutocompleteEnabled = this.settings.isColumnAutocompleteEnabled()
    this.autoQuoteCapitalizedColumns = this.settings.shouldAutoQuoteCapitalizedColumns()
    this.sqlFormatterIndentSize = this.settings.getSqlFormatterIndentSize()
    this.sqlFormatterUppercaseKeywords = this.settings.shouldUppercaseSqlFormatterKeywords()
    this.sqlFormatterCommaStyle = this.settings.getSqlFormatterCommaStyle()
    this.sqlFormatterBlankLineBetweenStatements = this.settings.shouldAddBlankLineBetweenSqlStatements()
    this.sqlFormatterIndentCreateBody = this.settings.shouldIndentSqlCreateBody()
    this.sqlChangeHighlightsEnabled = this.settings.shouldShowSqlChangeHighlights()
    this.sqlHighlightMode = this.settings.getSqlHighlightMode()
    this.sqlHighlightColors = this.settings.getSqlHighlightColors()
    this.appLanguage = this.settings.getAppLanguage()
    this.appTheme = this.theme.getTheme()
    this.appLanguageOptions = this.language.languageOptions
    this.appThemeOptions = this.buildAppThemeOptions()
  }

  async ngOnInit(): Promise<void> {
    this.applyInitialTab()
    await Promise.all([
      this.loadConnections(),
      this.loadAiSettings()
    ])
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['initialTab']) {
      this.applyInitialTab()
    }
  }

  ngOnDestroy(): void {
    const pendingTasks = Array.from(this.autoSaveTasks.values())
    this.autoSaveTasks.clear()

    pendingTasks.forEach((task) => {
      window.clearTimeout(task.timeout)
      void Promise.resolve(task.action())
    })
  }

  selectTab(tab: SettingsTab): void {
    this.activeTab = tab
  }

  get sqlFormatterCommaStyleOptions(): { value: SqlFormatterCommaStyle, label: string }[] {
    return [
      { value: 'trailing', label: this.t('settings.formatter.commaStyle.trailing') },
      { value: 'leading', label: this.t('settings.formatter.commaStyle.leading') }
    ]
  }

  get tableAutocompleteMatchModeOptions(): { value: TableAutocompleteMatchMode, label: string }[] {
    return [
      { value: 'contains', label: this.t('settings.autocomplete.matchMode.contains') },
      { value: 'fuzzy', label: this.t('settings.autocomplete.matchMode.fuzzy') }
    ]
  }

  get sqlHighlightOptions(): { value: SqlHighlightMode, label: string }[] {
    return [
      { value: 'dbolt-dark', label: this.t('settings.highlight.option.dboltDark') },
      { value: 'dbolt-high-contrast', label: this.t('settings.highlight.option.dboltHighContrast') },
      { value: 'classic-sql', label: this.t('settings.highlight.option.classicSql') },
      { value: 'vibrant', label: this.t('settings.highlight.option.vibrant') },
      { value: 'custom', label: this.t('settings.highlight.option.custom') }
    ]
  }

  get sqlHighlightColorFields(): { key: SqlHighlightColorKey, label: string }[] {
    return [
      { key: 'keyword', label: this.t('settings.highlight.color.keyword') },
      { key: 'function', label: this.t('settings.highlight.color.function') },
      { key: 'identifier', label: this.t('settings.highlight.color.identifier') },
      { key: 'string', label: this.t('settings.highlight.color.string') },
      { key: 'number', label: this.t('settings.highlight.color.number') },
      { key: 'comment', label: this.t('settings.highlight.color.comment') },
      { key: 'operator', label: this.t('settings.highlight.color.operator') },
      { key: 'type', label: this.t('settings.highlight.color.type') },
      { key: 'variable', label: this.t('settings.highlight.color.variable') },
      { key: 'delimiter', label: this.t('settings.highlight.color.delimiter') }
    ]
  }

  get settingsTitle(): string {
    if (this.activeTab === 'ai') return this.t('settings.ai.title')
    if (this.activeTab === 'language') return this.t('settings.language.title')
    if (this.activeTab === 'appearance') return this.t('settings.appearance.title')
    if (this.activeTab === 'connections') return this.t('settings.connections.title')
    if (this.activeTab === 'autocomplete') return this.t('settings.autocomplete.title')
    if (this.activeTab === 'highlight') return this.t('settings.highlight.title')

    return this.t('settings.query.title')
  }

  get aiModelOptions(): { [key: string]: string | number }[] {
    const options = this.modelOptionsForAiProvider(this.aiProvider)

    if (!this.aiModel || options.some((option) => option.value === this.aiModel)) {
      return options
    }

    return [
      { label: `${this.aiModel} (${this.t('aiAssistant.currentModel')})`, value: this.aiModel },
      ...options
    ]
  }

  onAppLanguageSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.appLanguage = this.settings.appLanguageOptions
      .some((option) => option.value === item['value'])
      ? item['value'] as AppLanguage
      : this.settings.getAppLanguage()
    this.languageSavedMessage = ''
    this.saveLanguageSettings()
  }

  saveLanguageSettings(): void {
    this.appLanguage = this.language.setLanguage(this.appLanguage)
    this.appThemeOptions = this.buildAppThemeOptions()
    this.languageSavedMessage = this.t('settings.language.saved')
  }

  onAppThemeSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.appTheme = this.settings.normalizeAppTheme(item['value'])
    this.themeSavedMessage = ''
    this.saveThemeSettings()
  }

  saveThemeSettings(): void {
    this.appTheme = this.theme.setTheme(this.appTheme)
    this.themeSavedMessage = this.t('generic.saved')
  }

  onAiProviderSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    const provider = this.normalizeAiProvider(item?.['value'])
    if (provider === this.aiProvider) return

    this.aiProvider = provider
    this.aiModel = this.defaultModelForAiProvider(provider)
    this.aiSettingsMessage = ''
    this.aiSettingsError = ''

    if (provider === 'openai') {
      this.aiBaseUrl = this.aiBaseUrl || DEFAULT_AI_BASE_URL
      this.aiCustomEndpointEnabled = this.aiBaseUrl !== DEFAULT_AI_BASE_URL
    } else if (provider === 'openrouter') {
      this.aiBaseUrl = DEFAULT_OPENROUTER_BASE_URL
      this.aiCustomEndpointEnabled = false
    } else {
      this.aiCustomEndpointEnabled = false
    }

    if (provider === 'openai-oauth' && this.aiOpenAiOAuthConnected) {
      void this.loadOpenAiOAuthModels().then(() => this.requestAiAutoSave(0))
      return
    }

    this.requestAiAutoSave(0)
  }

  onAiModelSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    const value = item?.['value']
    this.aiModel = typeof value === 'string' ? value : this.defaultModelForAiProvider(this.aiProvider)
    this.aiSettingsMessage = ''
    this.requestAiAutoSave(0)
  }

  onAiModelInput(event: Event): void {
    this.aiModel = (event.target as HTMLInputElement).value
    this.aiSettingsMessage = ''
    this.requestAiAutoSave()
  }

  onAiCustomEndpointChanged(event: Event): void {
    this.aiCustomEndpointEnabled = (event.target as HTMLInputElement).checked
    this.aiSettingsMessage = ''

    if (!this.aiCustomEndpointEnabled) {
      this.aiBaseUrl = DEFAULT_AI_BASE_URL
    }

    this.requestAiAutoSave(0)
  }

  onAiBaseUrlInput(event: Event): void {
    this.aiBaseUrl = (event.target as HTMLInputElement).value
    this.aiSettingsMessage = ''
    this.requestAiAutoSave()
  }

  onAiApiKeyInput(provider: AiAssistantApiKeyProvider, event: Event): void {
    this.aiApiKeys = {
      ...this.aiApiKeys,
      [provider]: (event.target as HTMLInputElement).value
    }
    this.aiSettingsMessage = ''
    this.requestAiAutoSave(700)
  }

  onAiLimitInput(key: keyof AiAssistantLimits, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value)
    this.aiLimits = {
      ...this.aiLimits,
      [key]: this.normalizeAiLimit(key, value)
    }
    this.aiSettingsMessage = ''
    this.requestAiAutoSave()
  }

  getAiApiKeyPlaceholder(provider: AiAssistantApiKeyProvider): string {
    return this.hasAiApiKeyForProvider(provider)
      ? this.t('settings.ai.apiKeys.configured')
      : this.t('settings.ai.apiKeys.placeholder')
  }

  hasAiApiKeyForProvider(provider: AiAssistantApiKeyProvider): boolean {
    return Boolean(this.aiSettings?.hasApiKeys?.[provider])
  }

  async saveAiSettings(): Promise<void> {
    this.cancelAutoSave('ai')
    if (this.aiSettingsLoading) return
    if (this.aiSaveInProgress) {
      this.aiSavePending = true
      return
    }

    do {
      this.aiSavePending = false
      this.aiSaveInProgress = true
      this.aiSettingsSaving = true
      this.aiSettingsMessage = ''
      this.aiSettingsError = ''
      const revision = this.aiSettingsRevision
      const apiKeys: Partial<Record<AiAssistantApiKeyProvider, string>> = {}

      this.aiApiKeyFields.forEach((field) => {
        const apiKey = this.aiApiKeys[field.provider].trim()
        if (apiKey) {
          apiKeys[field.provider] = apiKey
        }
      })

      try {
        const settings = await this.aiSettingsService.saveSettings({
          provider: this.aiProvider,
          model: this.aiModel.trim(),
          baseUrl: this.aiProviderNeedsBaseUrl(this.aiProvider) ? this.aiBaseUrl.trim() : undefined,
          apiKeys,
          limits: this.sanitizeAiLimits(this.aiLimits)
        })

        if (revision === this.aiSettingsRevision) {
          this.applyAiSettings(settings)
          this.aiSettingsMessage = this.t('generic.saved')
        } else {
          this.aiSettings = settings
        }
        this.aiSettingsSaved.emit(settings)
      } catch (error: unknown) {
        if (revision === this.aiSettingsRevision) {
          this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.saveFailed'))
        }
      } finally {
        this.aiSaveInProgress = false
        this.aiSettingsSaving = false
      }
    } while (this.aiSavePending)
  }

  async removeAiApiKey(provider: AiAssistantApiKeyProvider): Promise<void> {
    if (this.aiSettingsSaving || this.aiSettingsLoading || this.aiRemovingApiKey) return

    this.aiRemovingApiKey = provider
    this.aiSettingsMessage = ''
    this.aiSettingsError = ''

    try {
      const settings = await this.aiSettingsService.saveSettings({
        clearApiKeys: { [provider]: true }
      })

      this.applyAiSettings(settings)
      this.aiSettingsSaved.emit(settings)
      this.aiSettingsMessage = this.t('settings.ai.apiKeys.removed')
    } catch (error: unknown) {
      this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.saveFailed'))
    } finally {
      this.aiRemovingApiKey = null
    }
  }

  async connectOpenAiOAuth(): Promise<void> {
    if (this.aiOpenAiOAuthSigningIn) return

    this.aiOpenAiOAuthSigningIn = true
    this.aiSettingsError = ''
    this.aiSettingsMessage = ''

    try {
      const status = await this.openAiOAuth.signIn((nextStatus) => {
        this.aiOpenAiOAuthConnected = nextStatus.connected
        this.aiOpenAiOAuthSigningIn = nextStatus.signingIn || !nextStatus.connected
      })
      this.aiOpenAiOAuthConnected = status.connected
      this.patchOpenAiOAuthConnectionStatus(status.connected)
      if (this.aiSettings) this.aiSettingsSaved.emit(this.aiSettings)
      await this.loadOpenAiOAuthModels()
      this.aiSettingsMessage = this.t('settings.ai.oauth.connected')
    } catch (error: unknown) {
      this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.oauth.loginFailed'))
    } finally {
      this.aiOpenAiOAuthSigningIn = false
    }
  }

  async disconnectOpenAiOAuth(): Promise<void> {
    if (this.aiOpenAiOAuthSigningIn) return

    this.aiOpenAiOAuthSigningIn = true
    this.aiSettingsError = ''
    this.aiSettingsMessage = ''

    try {
      const status = await this.openAiOAuth.disconnect()
      this.aiOpenAiOAuthConnected = status.connected
      this.aiOpenAiOAuthModels = []
      this.patchOpenAiOAuthConnectionStatus(false)
      if (this.aiSettings) this.aiSettingsSaved.emit(this.aiSettings)
      this.aiSettingsMessage = this.t('settings.ai.oauth.disconnected')
    } catch (error: unknown) {
      this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.oauth.logoutFailed'))
    } finally {
      this.aiOpenAiOAuthSigningIn = false
    }
  }

  get isCustomSqlHighlight(): boolean {
    return this.sqlHighlightMode === 'custom'
  }

  get requiresDefaultDatabase(): boolean {
    return ['MySQL', 'MariaDB', 'Postgres', 'SqlServer'].includes(this.selectedConnection?.database || '')
  }

  get requiresDefaultSchema(): boolean {
    return ['Hana', 'Postgres', 'SqlServer', 'Oracle'].includes(this.selectedConnection?.database || '')
  }

  get currentDefaultTarget(): string {
    if (!this.selectedConnection?.defaultDatabase && !this.selectedConnection?.defaultSchema) {
      return this.t('settings.connections.noDefaultTarget')
    }

    return [
      this.selectedConnection.defaultDatabase,
      this.selectedConnection.defaultSchema
    ].filter(Boolean).join(' / ')
  }

  onDefaultRowsInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value)
    if (!Number.isFinite(value)) return

    this.defaultQueryRows = Math.max(1, Math.floor(value))
    this.savedMessage = ''
    this.scheduleAutoSave('default-rows', () => this.saveDefaultRows())
  }

  saveDefaultRows(): void {
    this.cancelAutoSave('default-rows')
    const settings = this.settings.setDefaultQueryRows(this.defaultQueryRows)
    this.defaultQueryRows = settings.defaultQueryRows
    this.savedMessage = this.t('generic.saved')
  }

  onConnectionExpirationInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value)
    if (!Number.isFinite(value)) return

    this.connectionExpirationMinutes = Math.max(1, Math.floor(value))
    this.expirationSavedMessage = ''
    this.scheduleAutoSave('connection-expiration', () => this.saveConnectionExpiration())
  }

  saveConnectionExpiration(): void {
    this.cancelAutoSave('connection-expiration')
    const settings = this.settings.setConnectionExpirationMinutes(this.connectionExpirationMinutes)
    this.connectionExpirationMinutes = settings.connectionExpirationMinutes
    this.expirationSavedMessage = this.t('generic.saved')
  }

  onSqlSyntaxValidationChange(event: Event): void {
    this.sqlSyntaxValidationEnabled = (event.target as HTMLInputElement).checked
    this.syntaxValidationSavedMessage = ''
    this.saveSqlSyntaxValidationSettings()
  }

  saveSqlSyntaxValidationSettings(): void {
    const settings = this.settings.setSqlSyntaxValidationEnabled(this.sqlSyntaxValidationEnabled)
    this.sqlSyntaxValidationEnabled = settings.sqlSyntaxValidationEnabled
    this.syntaxValidationSavedMessage = this.t('generic.saved')
  }

  onSqlFormatterIndentInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value)
    if (!Number.isFinite(value)) return

    this.sqlFormatterIndentSize = Math.min(Math.max(1, Math.floor(value)), 8)
    this.formatterSavedMessage = ''
    this.scheduleAutoSave('sql-formatter', () => this.saveSqlFormatterSettings())
  }

  onSqlFormatterUppercaseChange(event: Event): void {
    this.sqlFormatterUppercaseKeywords = (event.target as HTMLInputElement).checked
    this.formatterSavedMessage = ''
    this.saveSqlFormatterSettings()
  }

  onSqlFormatterCommaStyleSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.sqlFormatterCommaStyle = this.settings.normalizeSqlFormatterCommaStyle(item['value'])
    this.formatterSavedMessage = ''
    this.saveSqlFormatterSettings()
  }

  onSqlFormatterBlankLineChange(event: Event): void {
    this.sqlFormatterBlankLineBetweenStatements = (event.target as HTMLInputElement).checked
    this.formatterSavedMessage = ''
    this.saveSqlFormatterSettings()
  }

  onSqlFormatterIndentCreateBodyChange(event: Event): void {
    this.sqlFormatterIndentCreateBody = (event.target as HTMLInputElement).checked
    this.formatterSavedMessage = ''
    this.saveSqlFormatterSettings()
  }

  saveSqlFormatterSettings(): void {
    this.cancelAutoSave('sql-formatter')
    const settings = this.settings.setSqlFormatterSettings(
      this.sqlFormatterIndentSize,
      this.sqlFormatterUppercaseKeywords,
      this.sqlFormatterCommaStyle,
      this.sqlFormatterBlankLineBetweenStatements,
      this.sqlFormatterIndentCreateBody
    )
    this.sqlFormatterIndentSize = settings.sqlFormatterIndentSize
    this.sqlFormatterUppercaseKeywords = settings.sqlFormatterUppercaseKeywords
    this.sqlFormatterCommaStyle = settings.sqlFormatterCommaStyle
    this.sqlFormatterBlankLineBetweenStatements = settings.sqlFormatterBlankLineBetweenStatements
    this.sqlFormatterIndentCreateBody = settings.sqlFormatterIndentCreateBody
    this.formatterSavedMessage = this.t('generic.saved')
  }

  onSqlHighlightColorInput(key: SqlHighlightColorKey, event: Event): void {
    this.sqlHighlightColors = {
      ...this.sqlHighlightColors,
      [key]: (event.target as HTMLInputElement).value
    }
    this.sqlHighlightMode = 'custom'
    this.highlightSavedMessage = ''
    this.scheduleAutoSave('sql-highlight', () => this.saveSqlHighlightSettings())
  }

  onSqlHighlightModeSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.sqlHighlightMode = this.settings.normalizeSqlHighlightMode(item['value'])

    if (this.sqlHighlightMode !== 'custom') {
      this.sqlHighlightColors = this.settings.getSqlHighlightPresetColors(this.sqlHighlightMode)
    }

    this.highlightSavedMessage = ''
    this.saveSqlHighlightSettings()
  }

  saveSqlHighlightSettings(): void {
    this.cancelAutoSave('sql-highlight')
    const settings = this.sqlHighlightMode === 'custom'
      ? this.settings.setSqlHighlightColors(this.sqlHighlightColors)
      : this.settings.setSqlHighlightMode(this.sqlHighlightMode)

    this.sqlHighlightMode = settings.sqlHighlightMode
    this.sqlHighlightColors = settings.sqlHighlightColors
    this.highlightSavedMessage = this.t('generic.saved')
  }

  onSqlChangeHighlightsChange(event: Event): void {
    this.sqlChangeHighlightsEnabled = (event.target as HTMLInputElement).checked
    this.sqlChangeHighlightsSavedMessage = ''
    this.saveSqlChangeHighlightsSettings()
  }

  saveSqlChangeHighlightsSettings(): void {
    const settings = this.settings.setSqlChangeHighlightsEnabled(this.sqlChangeHighlightsEnabled)
    this.sqlChangeHighlightsEnabled = settings.sqlChangeHighlightsEnabled
    this.sqlChangeHighlightsSavedMessage = this.t('generic.saved')
  }

  onTableAutocompleteChange(event: Event): void {
    this.tableAutocompleteEnabled = (event.target as HTMLInputElement).checked
    this.tableAutocompleteSavedMessage = ''
    this.saveTableAutocompleteSettings()
  }

  onTableAutocompleteMatchModeSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.tableAutocompleteMatchMode = this.settings.normalizeTableAutocompleteMatchMode(item['value'])
    this.tableMatchModeSavedMessage = ''
    this.saveTableMatchModeSettings()
  }

  onColumnAutocompleteChange(event: Event): void {
    this.columnAutocompleteEnabled = (event.target as HTMLInputElement).checked
    this.columnAutocompleteSavedMessage = ''
    this.saveColumnAutocompleteSettings()
  }

  onAutoQuoteCapitalizedColumnsChange(event: Event): void {
    this.autoQuoteCapitalizedColumns = (event.target as HTMLInputElement).checked
    this.autoQuoteCapitalizedColumnsSavedMessage = ''
    this.saveAutoQuoteCapitalizedColumnsSettings()
  }

  saveTableAutocompleteSettings(): void {
    const settings = this.settings.setTableAutocompleteEnabled(this.tableAutocompleteEnabled)
    this.tableAutocompleteEnabled = settings.tableAutocompleteEnabled
    this.tableAutocompleteSavedMessage = this.t('generic.saved')
  }

  saveTableMatchModeSettings(): void {
    const settings = this.settings.setTableAutocompleteMatchMode(this.tableAutocompleteMatchMode)
    this.tableAutocompleteMatchMode = settings.tableAutocompleteMatchMode
    this.tableMatchModeSavedMessage = this.t('generic.saved')
  }

  saveColumnAutocompleteSettings(): void {
    const settings = this.settings.setColumnAutocompleteEnabled(this.columnAutocompleteEnabled)
    this.columnAutocompleteEnabled = settings.columnAutocompleteEnabled
    this.columnAutocompleteSavedMessage = this.t('generic.saved')
  }

  saveAutoQuoteCapitalizedColumnsSettings(): void {
    const settings = this.settings.setAutoQuoteCapitalizedColumns(this.autoQuoteCapitalizedColumns)
    this.autoQuoteCapitalizedColumns = settings.autoQuoteCapitalizedColumns
    this.autoQuoteCapitalizedColumnsSavedMessage = this.t('generic.saved')
  }

  onConnectionSelected(item: { [key: string]: string | number } | null): void {
    this.cancelAutoSave('connection-target')
    this.connectionMessage = ''
    this.connectionError = ''
    this.targetOptionsLoaded = false
    this.schemaOptions = []
    this.defaultDatabaseList = []
    this.defaultSchemaList = []

    if (!item) {
      this.selectedConnection = null
      this.selectedDefaultDatabase = ''
      this.selectedDefaultSchema = ''
      return
    }

    this.selectedConnection = this.connections.find((connection) => connection.id === Number(item['id'])) || null
    this.selectedDefaultDatabase = this.selectedConnection?.defaultDatabase || ''
    this.selectedDefaultSchema = this.selectedConnection?.defaultSchema || ''
  }

  async loadConnectionTargets(): Promise<void> {
    if (!this.selectedConnection) return

    LoadingComponent.show(this.t('settings.connections.loadingTargets'))
    this.connectionMessage = ''
    this.connectionError = ''

    try {
      const connectionKey = `settings-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      const connectionResult: any = await this.IAPI.post(
        `/api/${this.selectedConnection.database}/${this.selectedConnection.version}/connect`,
        {
          host: this.selectedConnection.host,
          port: this.selectedConnection.port,
          user: this.selectedConnection.user,
          password: this.selectedConnection.password,
          serviceName: this.selectedConnection.serviceName,
          databasePath: this.selectedConnection.databasePath,
          connectionKey
        }
      )

      if (connectionResult?.success === false) {
        throw new Error(connectionResult.error || connectionResult.message || this.t('settings.connections.connectionFailed'))
      }

      const response: any = await this.IAPI.get(
        `/api/${this.selectedConnection.database}/${this.selectedConnection.version}/list-databases-and-schemas?connectionKey=${encodeURIComponent(connectionKey)}`
      )

      if (response?.success === false) {
        throw new Error(response.error || response.message || this.t('settings.connections.loadTargetsFailed'))
      }

      this.schemaOptions = response.data || []
      this.defaultDatabaseList = this.schemaOptions.map((item: any) => ({ name: item.database }))

      if (!this.requiresDefaultDatabase && this.schemaOptions[0]) {
        this.selectedDefaultDatabase = this.schemaOptions[0].database
      }

      this.refreshSchemaList()
      this.targetOptionsLoaded = true
    } catch (error: any) {
      console.error(error)
      this.connectionError = error?.error || error?.message || this.t('settings.connections.loadTargetsFailed')
    } finally {
      LoadingComponent.hide()
    }
  }

  onDefaultDatabaseSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.selectedDefaultDatabase = item['name']?.toString() || ''
    this.selectedDefaultSchema = ''
    this.refreshSchemaList()
    this.scheduleAutoSave('connection-target', () => this.saveConnectionTarget(false))
  }

  onDefaultSchemaSelected(item: { [key: string]: string | number } | null): void {
    if (!item) return

    this.selectedDefaultSchema = item['name']?.toString() || ''
    this.scheduleAutoSave('connection-target', () => this.saveConnectionTarget(false))
  }

  async saveConnectionTarget(showLoading: boolean = true): Promise<void> {
    if (!this.selectedConnection) return

    this.cancelAutoSave('connection-target')
    if (this.connectionSaveInProgress) {
      this.connectionSavePending = true
      return
    }

    this.connectionSaveInProgress = true
    const connection = this.selectedConnection
    if (showLoading) {
      LoadingComponent.show(this.t('settings.connections.savingDefaults'))
    }

    try {
      this.validateSelectedTarget()

      const updatedConnection = await this.connectionsService.updateConnection(connection.id, {
        name: connection.name,
        database: connection.database,
        version: connection.version,
        databaseVersion: connection.databaseVersion,
        host: connection.host,
        port: connection.port,
        user: connection.user,
        password: connection.password,
        defaultDatabase: this.requiresDefaultDatabase ? this.selectedDefaultDatabase || undefined : undefined,
        defaultSchema: this.requiresDefaultSchema ? this.selectedDefaultSchema || undefined : undefined
      })

      if (this.selectedConnection?.id === connection.id) {
        this.selectedConnection = updatedConnection
      }
      await this.loadConnections()
      this.connectionMessage = this.t('generic.saved')
      this.connectionError = ''
    } catch (error: any) {
      console.error(error)
      this.connectionMessage = ''
      this.connectionError = error?.error || error?.message || this.t('settings.connections.saveDefaultsFailed')
    } finally {
      this.connectionSaveInProgress = false
      if (showLoading) {
        LoadingComponent.hide()
      }
      if (this.connectionSavePending) {
        this.connectionSavePending = false
        await this.saveConnectionTarget(false)
      }
    }
  }

  async clearConnectionTarget(): Promise<void> {
    if (!this.selectedConnection) return

    this.selectedDefaultDatabase = ''
    this.selectedDefaultSchema = ''
    await this.saveConnectionTarget()
  }

  private requestAiAutoSave(delay: number = 400): void {
    this.aiSettingsRevision++
    this.scheduleAutoSave('ai', () => this.saveAiSettings(), delay)
  }

  private scheduleAutoSave(
    key: string,
    action: () => void | Promise<void>,
    delay: number = 400
  ): void {
    this.cancelAutoSave(key)
    const timeout = window.setTimeout(() => {
      this.autoSaveTasks.delete(key)
      void Promise.resolve(action())
    }, delay)

    this.autoSaveTasks.set(key, { timeout, action })
  }

  private cancelAutoSave(key: string): void {
    const task = this.autoSaveTasks.get(key)
    if (!task) return

    window.clearTimeout(task.timeout)
    this.autoSaveTasks.delete(key)
  }

  private async loadAiSettings(): Promise<void> {
    this.aiSettingsLoading = true
    this.aiSettingsError = ''

    try {
      this.applyAiSettings(await this.aiSettingsService.loadSettings())
    } catch (error: unknown) {
      this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.loadFailed'))
    } finally {
      this.aiSettingsLoading = false
    }
  }

  private applyAiSettings(settings: AiAssistantSettings): void {
    this.aiSettings = settings
    this.aiProvider = settings.provider
    this.aiModel = settings.model || this.defaultModelForAiProvider(settings.provider)
    this.aiBaseUrl = settings.baseUrl || this.defaultBaseUrlForAiProvider(settings.provider)
    this.aiCustomEndpointEnabled = settings.provider === 'openai' && this.aiBaseUrl !== DEFAULT_AI_BASE_URL
    this.aiOpenAiOAuthConnected = settings.openAiOAuthConnected
    this.aiApiKeys = {
      openai: '',
      gemini: '',
      anthropic: '',
      openrouter: ''
    }
    this.aiLimits = this.sanitizeAiLimits(settings.limits || DEFAULT_AI_LIMITS)

    if (settings.openAiOAuthConnected && settings.provider === 'openai-oauth') {
      void this.loadOpenAiOAuthModels()
    }
  }

  private async loadConnections(): Promise<void> {
    this.connections = await this.connectionsService.loadConnections()
    this.connectionOptions = this.connections.map((connection) => ({
      id: connection.id,
      label: `${connection.name} (${connection.database})`
    }))
  }

  private refreshSchemaList(): void {
    const selectedDatabase = this.requiresDefaultDatabase
      ? this.selectedDefaultDatabase
      : this.schemaOptions[0]?.database

    const databaseInfo = this.schemaOptions.find((item: any) => item.database === selectedDatabase)
    this.defaultSchemaList = (databaseInfo?.schemas || []).map((schema: string) => ({ name: schema }))
  }

  private validateSelectedTarget(): void {
    if (!this.targetOptionsLoaded && (this.selectedDefaultDatabase || this.selectedDefaultSchema)) {
      throw new Error(this.t('settings.connections.loadBeforeSaving'))
    }

    if (this.requiresDefaultDatabase && this.selectedDefaultDatabase) {
      const databaseExists = this.defaultDatabaseList.some((database) => database.name === this.selectedDefaultDatabase)
      if (!databaseExists) {
        throw new Error(this.t('settings.connections.databaseMissing'))
      }
    }

    if (this.requiresDefaultSchema && this.selectedDefaultSchema) {
      const schemaExists = this.defaultSchemaList.some((schema) => schema.name === this.selectedDefaultSchema)
      if (!schemaExists) {
        throw new Error(this.t('settings.connections.schemaMissing'))
      }
    }
  }

  private applyInitialTab(): void {
    if (this.isSettingsTab(this.initialTab)) {
      this.activeTab = this.initialTab
    }
  }

  private isSettingsTab(value: unknown): value is SettingsTab {
    return value === 'query' ||
      value === 'connections' ||
      value === 'autocomplete' ||
      value === 'highlight' ||
      value === 'appearance' ||
      value === 'language' ||
      value === 'ai'
  }

  private defaultModelForAiProvider(provider: AiAssistantProvider): string {
    if (provider === 'openai-oauth') {
      return this.aiOpenAiOAuthModels[0]?.value || 'gpt-5.6-sol'
    }

    if (provider === 'anthropic') {
      return 'claude-sonnet-4-6'
    }

    if (provider === 'openrouter') {
      return '~openai/gpt-latest'
    }

    return provider === 'gemini' ? 'gemini-3.5-flash' : 'gpt-5.4-mini'
  }

  private buildAppThemeOptions(): { value: AppTheme, label: string }[] {
    return [
      { value: 'dark', label: this.t('settings.appearance.theme.dark') },
      { value: 'light', label: this.t('settings.appearance.theme.light') },
      { value: 'dracula', label: this.t('settings.appearance.theme.dracula') },
      { value: 'dark-gray', label: this.t('settings.appearance.theme.darkGray') }
    ]
  }

  private defaultBaseUrlForAiProvider(provider: AiAssistantProvider): string {
    return provider === 'openrouter' ? DEFAULT_OPENROUTER_BASE_URL : DEFAULT_AI_BASE_URL
  }

  private aiProviderNeedsBaseUrl(provider: AiAssistantProvider): boolean {
    return provider === 'openai' || provider === 'openrouter'
  }

  private modelOptionsForAiProvider(provider: AiAssistantProvider): { label: string, value: string }[] {
    if (provider === 'openai-oauth') {
      return this.aiOpenAiOAuthModels
    }

    if (provider === 'openrouter') {
      return []
    }

    if (provider === 'anthropic') {
      return this.anthropicModelOptions
    }

    return provider === 'gemini'
      ? this.geminiModelOptions
      : this.openAiModelOptions
  }

  private normalizeAiProvider(value: string | number | undefined): AiAssistantProvider {
    if (value === 'openai-oauth' || value === 'gemini' || value === 'anthropic' || value === 'openrouter') {
      return value
    }

    return 'openai'
  }

  private async loadOpenAiOAuthModels(): Promise<void> {
    if (!this.aiOpenAiOAuthConnected || this.aiOpenAiOAuthLoadingModels) return

    this.aiOpenAiOAuthLoadingModels = true

    try {
      const models = await this.openAiOAuth.loadModels()
      this.aiOpenAiOAuthModels = models.map((model) => ({
        label: this.formatOpenAiOAuthModelLabel(model),
        value: model
      }))

      if (this.aiProvider === 'openai-oauth' &&
        !this.aiOpenAiOAuthModels.some((option) => option.value === this.aiModel)) {
        this.aiModel = this.aiOpenAiOAuthModels[0]?.value || 'gpt-5.6-sol'
      }
    } catch (error: unknown) {
      this.aiSettingsError = this.getErrorMessage(error, this.t('settings.ai.oauth.modelsFailed'))
    } finally {
      this.aiOpenAiOAuthLoadingModels = false
    }
  }

  private patchOpenAiOAuthConnectionStatus(connected: boolean): void {
    if (!this.aiSettings) return

    this.aiSettings = {
      ...this.aiSettings,
      openAiOAuthConnected: connected,
      hasApiKey: this.aiSettings.provider === 'openai-oauth'
        ? connected
        : this.aiSettings.hasApiKey
    }
  }

  private formatOpenAiOAuthModelLabel(model: string): string {
    return formatAiModelLabel(model)
  }

  private sanitizeAiLimits(limits: Partial<AiAssistantLimits>): AiAssistantLimits {
    return {
      maxApiCallsPerMessage: this.normalizeAiLimit('maxApiCallsPerMessage', limits.maxApiCallsPerMessage),
      maxDatabaseRequestsPerMessage: this.normalizeAiLimit('maxDatabaseRequestsPerMessage', limits.maxDatabaseRequestsPerMessage),
      maxDatabaseRequestsPerApiCall: this.normalizeAiLimit('maxDatabaseRequestsPerApiCall', limits.maxDatabaseRequestsPerApiCall),
      maxContextMessages: this.normalizeAiLimit('maxContextMessages', limits.maxContextMessages),
      maxToolResultChars: this.normalizeAiLimit('maxToolResultChars', limits.maxToolResultChars),
      maxToolTranscriptChars: this.normalizeAiLimit('maxToolTranscriptChars', limits.maxToolTranscriptChars)
    }
  }

  private normalizeAiLimit(key: keyof AiAssistantLimits, value: unknown): number {
    const ranges: Record<keyof AiAssistantLimits, { fallback: number, min: number, max: number }> = {
      maxApiCallsPerMessage: { fallback: DEFAULT_AI_LIMITS.maxApiCallsPerMessage, min: 1, max: 10 },
      maxDatabaseRequestsPerMessage: { fallback: DEFAULT_AI_LIMITS.maxDatabaseRequestsPerMessage, min: 0, max: 20 },
      maxDatabaseRequestsPerApiCall: { fallback: DEFAULT_AI_LIMITS.maxDatabaseRequestsPerApiCall, min: 1, max: 5 },
      maxContextMessages: { fallback: DEFAULT_AI_LIMITS.maxContextMessages, min: 1, max: 20 },
      maxToolResultChars: { fallback: DEFAULT_AI_LIMITS.maxToolResultChars, min: 1000, max: 50000 },
      maxToolTranscriptChars: { fallback: DEFAULT_AI_LIMITS.maxToolTranscriptChars, min: 4000, max: 100000 }
    }
    const range = ranges[key]
    const numberValue = Number(value)

    if (!Number.isFinite(numberValue)) {
      return range.fallback
    }

    return Math.min(Math.max(Math.floor(numberValue), range.min), range.max)
  }

  private getErrorMessage(error: unknown, fallback: string): string {
    if (error && typeof error === 'object') {
      const record = error as Record<string, unknown>
      const message = record['message']
      const detail = record['error']

      if (typeof detail === 'string' && detail.trim()) return detail
      if (typeof message === 'string' && message.trim()) return message
    }

    return fallback
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }
}
