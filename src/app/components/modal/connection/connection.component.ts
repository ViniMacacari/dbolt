import { Component, ElementRef, EventEmitter, Input, OnInit, Output, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { InternalApiService } from '../../../services/requests/internal-api.service'
import { SQLiteFileExplorerComponent } from '../../elements/sqlite-file-explorer/sqlite-file-explorer.component'
import { InputListComponent } from '../../elements/input-list/input-list.component'
import { CheckboxComponent } from '../../elements/checkbox/checkbox.component'
import {
  ConnectionTargetEntry,
  ConnectionTargetsService
} from '../../../services/connection-targets/connection-targets.service'
import { ConnectionsService } from '../../../services/resolve-connections/connections.service'
import type { SavedConnection } from '../../../services/resolve-connections/connections.service'
import { DatabaseVersionService } from '../../../services/database-version/database-version.service'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { ButtonComponent } from '../../elements/button/button.component'
import { ModalComponent } from '../../elements/modal/modal.component'
import { DatabaseLogoService } from '../../../services/database-logo/database-logo.service'
import { DatabaseFilePickerService } from '../../../services/database-file/database-file-picker.service'
import { fadeIn, listStagger, slideInOut } from '../../../animations/dbolt-animations'
import { SmoothHeightDirective } from '../../../directives/smooth-height.directive'
import {
  DatabaseEngineProfile,
  getDatabaseEngineProfile,
  sortDatabaseEngines
} from '../../../config/database-engines.config'

type ConnectionStep = 'engine' | 'details' | 'defaults'
type TestStatus = 'idle' | 'testing' | 'success' | 'error'
type TargetsStatus = 'idle' | 'loading' | 'loaded' | 'error'
type FileTarget = 'host' | 'databasePath'

interface EngineOption {
  name: string
  label: string
  profile: DatabaseEngineProfile
  versions: string[]
}

interface ConnectionConfig {
  host: string
  port: number | null
  user: string
  password: string
  serviceName: string
  databasePath: string
}

interface ConnectionPayload {
  host: string
  port: string | number
  user: string
  password: string
  serviceName?: string
  databasePath?: string
}

const NAME_MAX_LENGTH = 40
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']
const STEP_FOCUS_DELAY_MS = 220

@Component({
  selector: 'app-connection',
  standalone: true,
  templateUrl: './connection.component.html',
  styleUrls: ['./connection.component.scss'],
  imports: [
    CommonModule,
    FormsModule,
    SQLiteFileExplorerComponent,
    InputListComponent,
    CheckboxComponent,
    ButtonComponent,
    ModalComponent,
    SmoothHeightDirective
  ],
  animations: [fadeIn, listStagger, slideInOut]
})
export class ConnectionComponent implements OnInit {
  @Input() connection: SavedConnection | null = null
  @Output() close = new EventEmitter<void>()
  @ViewChild(ModalComponent) modal?: ModalComponent

  readonly nameMaxLength = NAME_MAX_LENGTH

  engines: EngineOption[] = []
  engineFilter = ''
  loadingEngines = true
  engineLoadError = ''
  step: ConnectionStep = 'engine'
  selectedEngine: EngineOption | null = null
  sgbdVersion = ''
  connectionName = ''
  connectionConfig: ConnectionConfig = this.createEmptyConfig(null)
  showPassword = false
  testStatus: TestStatus = 'idle'
  testMessage = ''
  saving = false
  saveError = ''
  useDefaultTarget = false
  targetsStatus: TargetsStatus = 'idle'
  targetsError = ''
  defaultDatabase = ''
  defaultSchema = ''

  private targetEntries: ConnectionTargetEntry[] = []
  private targetsSignature = ''
  private nameTouched = false
  private testedSignature = ''
  private detectedVersion = ''

  constructor(
    private IAPI: InternalApiService,
    private connectionsService: ConnectionsService,
    private databaseVersion: DatabaseVersionService,
    private language: AppLanguageService,
    private databaseLogo: DatabaseLogoService,
    private filePicker: DatabaseFilePickerService,
    private connectionTargets: ConnectionTargetsService,
    private elementRef: ElementRef<HTMLElement>
  ) { }

  async ngOnInit(): Promise<void> {
    if (this.connection) {
      this.step = 'details'
    }

    await this.loadEngines()

    if (this.connection) {
      this.fillConnectionForm(this.connection)
    } else {
      this.focusStep()
    }
  }

  get isEditing(): boolean {
    return !!this.connection
  }

  get profile(): DatabaseEngineProfile {
    return this.selectedEngine?.profile ?? getDatabaseEngineProfile('')
  }

  get isFileEngine(): boolean {
    return this.profile.kind === 'file'
  }

  get canPickFile(): boolean {
    return this.filePicker.isAvailable()
  }

  get filteredEngines(): EngineOption[] {
    const filter = this.engineFilter.trim().toLowerCase()
    if (!filter) return this.engines

    return this.engines.filter((engine) =>
      `${engine.label} ${engine.name} ${this.t(engine.profile.descriptionKey)}`.toLowerCase().includes(filter)
    )
  }

  get versionOptions(): string[] {
    return this.selectedEngine?.versions ?? []
  }

  get modalKicker(): string {
    return this.isEditing ? this.t('connection.kicker.edit') : this.t('connection.kicker.create')
  }

  get supportsDefaultTarget(): boolean {
    return this.connectionTargets.supportsDefaultTarget(this.selectedEngine?.name || '')
  }

  get requiresDefaultDatabase(): boolean {
    return this.connectionTargets.requiresDatabase(this.selectedEngine?.name || '')
  }

  get requiresDefaultSchema(): boolean {
    return this.connectionTargets.requiresSchema(this.selectedEngine?.name || '')
  }

  get defaultTargetQuestion(): string {
    if (this.requiresDefaultDatabase && this.requiresDefaultSchema) return this.t('connection.defaults.questionBoth')
    if (this.requiresDefaultDatabase) return this.t('connection.defaults.questionDatabase')
    return this.t('connection.defaults.questionSchema')
  }

  get databaseOptions(): { name: string }[] {
    return this.targetEntries.map((entry) => ({ name: entry.database }))
  }

  get schemaOptions(): { name: string }[] {
    return this.connectionTargets
      .schemasFor(this.selectedEngine?.name || '', this.targetEntries, this.defaultDatabase)
      .map((schema) => ({ name: schema }))
  }

  get waitingForDatabase(): boolean {
    return this.requiresDefaultDatabase && !this.defaultDatabase
  }

  get canFinish(): boolean {
    if (!this.canSave) return false
    if (!this.useDefaultTarget) return true
    if (this.targetsStatus !== 'loaded') return false
    if (this.requiresDefaultDatabase && !this.defaultDatabase) return false
    if (this.requiresDefaultSchema && this.schemaOptions.length > 0 && !this.defaultSchema) return false

    return true
  }

  get primaryActionLabel(): string {
    if (this.saving) return this.t('connection.saving')
    if (this.step === 'details' && this.supportsDefaultTarget) return this.t('connection.continue')
    return this.isEditing ? this.t('connection.saveChanges') : this.t('connection.addConnection')
  }

  get modalTitle(): string {
    if (this.step === 'defaults') return this.t('connection.defaults.title')
    if (this.step === 'engine' || !this.selectedEngine) return this.t('connection.chooseEngine')
    return this.isEditing && this.connection?.name ? this.connection.name : this.selectedEngine.label
  }

  get modalSubtitle(): string {
    if (this.step === 'defaults') return this.t('connection.defaults.subtitle')
    if (this.step === 'engine' || !this.selectedEngine) return this.t('connection.chooseEngineHint')
    return this.isFileEngine ? this.t('connection.kind.fileHint') : this.t('connection.kind.serverHint')
  }

  get canTest(): boolean {
    return this.getMissingFields().every((field) => field === 'name')
  }

  get canSave(): boolean {
    return this.getMissingFields().length === 0
  }

  get testTitle(): string {
    if (this.testStatus === 'testing') return this.t('connection.testing')
    if (this.testStatus === 'success') return this.t('connection.testOk')
    return this.t('connection.testFailed')
  }

  getLogo(engineName: string): string {
    return this.databaseLogo.path(engineName)
  }

  getVersionLabel(version: string): string {
    return ['global-version', 'default-version'].includes(version)
      ? this.t('connection.versionDefault')
      : version
  }

  trackEngine(_index: number, engine: EngineOption): string {
    return engine.name
  }

  selectEngine(engine: EngineOption): void {
    const engineChanged = this.selectedEngine?.name !== engine.name

    this.selectedEngine = engine
    this.sgbdVersion = engine.versions[0] ?? ''

    if (engineChanged) {
      this.connectionConfig = this.createEmptyConfig(engine.profile)
      this.showPassword = false
      this.resetTest()
      this.resetTargets()
      this.useDefaultTarget = false
      this.defaultDatabase = ''
      this.defaultSchema = ''
      this.suggestName()
    }

    this.saveError = ''
    this.step = 'details'
    this.focusStep()
  }

  selectFirstEngine(): void {
    const [firstEngine] = this.filteredEngines
    if (firstEngine) this.selectEngine(firstEngine)
  }

  changeEngine(): void {
    if (this.isEditing) return

    this.step = 'engine'
    this.saveError = ''
    this.focusStep()
  }

  selectVersion(version: string): void {
    if (this.sgbdVersion === version) return

    this.sgbdVersion = version
    this.onConfigChanged()
  }

  onNameChanged(value: string): void {
    this.nameTouched = true
    this.connectionName = String(value || '').slice(0, NAME_MAX_LENGTH)
    this.saveError = ''
  }

  onConfigChanged(): void {
    this.saveError = ''
    if (this.testStatus !== 'testing' && this.getConfigSignature() !== this.testedSignature) {
      this.resetTest()
    }

    this.suggestName()
  }

  togglePassword(): void {
    this.showPassword = !this.showPassword
  }

  async pickFile(target: FileTarget): Promise<void> {
    const fileKind = this.profile.fileKind
    if (!fileKind) return

    try {
      const filePath = await this.filePicker.choose(fileKind, this.connectionConfig[target])
      if (filePath) this.onFileSelected(target, filePath)
    } catch (error: any) {
      this.saveError = error?.message || this.t('connection.browseFailed')
    }
  }

  onFileSelected(target: FileTarget, filePath: string): void {
    this.connectionConfig[target] = filePath
    this.onConfigChanged()
  }

  onDetailsEnter(event: Event): void {
    const target = event.target as HTMLElement | null
    if (target?.tagName === 'BUTTON') return

    event.preventDefault()
    void this.submitPrimary()
  }

  async submitPrimary(): Promise<void> {
    if (this.step === 'details' && this.supportsDefaultTarget) {
      await this.continueToDefaults()
      return
    }

    await this.save()
  }

  async continueToDefaults(): Promise<void> {
    if (!this.selectedEngine || this.saving) return

    if (!this.connectionName.trim()) {
      this.saveError = this.t('connection.nameRequired')
      return
    }

    if (!this.canSave) return

    const alreadyTested = this.testStatus === 'success' && this.testedSignature === this.getConfigSignature()
    if (!alreadyTested && !(await this.testConnection())) return

    this.saveError = ''
    this.step = 'defaults'

    if (this.useDefaultTarget) {
      await this.ensureTargetsLoaded()
    }
  }

  backToDetails(): void {
    this.step = 'details'
    this.saveError = ''
    this.focusStep()
  }

  async onDefaultTargetToggled(checked: boolean): Promise<void> {
    this.useDefaultTarget = checked
    this.saveError = ''

    if (checked) {
      await this.ensureTargetsLoaded()
    }
  }

  async ensureTargetsLoaded(force = false): Promise<void> {
    if (!this.selectedEngine) return

    const signature = this.getConfigSignature()
    if (!force && this.targetsSignature === signature && this.targetsStatus !== 'error') return

    this.targetsSignature = signature
    this.targetsStatus = 'loading'
    this.targetsError = ''
    this.targetEntries = []

    try {
      const entries = await this.connectionTargets.load({
        database: this.selectedEngine.name,
        version: this.sgbdVersion,
        ...this.getConnectionConfigPayload()
      })
      if (signature !== this.targetsSignature) return

      this.targetEntries = entries
      this.defaultDatabase = this.requiresDefaultDatabase
        ? this.connectionTargets.suggestDatabase(entries, this.defaultDatabase)
        : ''
      this.defaultSchema = this.connectionTargets.suggestSchema(
        this.schemaOptions.map((schema) => schema.name),
        this.defaultSchema
      )
      this.targetsStatus = 'loaded'
    } catch (error: any) {
      if (signature !== this.targetsSignature) return

      this.targetsStatus = 'error'
      this.targetsError = error?.error || error?.message || this.t('connection.defaults.loadFailed')
    }
  }

  onDefaultDatabaseSelected(item: { [key: string]: string | number } | null): void {
    this.defaultDatabase = item ? String(item['name'] ?? '') : ''
    this.defaultSchema = this.connectionTargets.suggestSchema(
      this.schemaOptions.map((schema) => schema.name),
      this.defaultSchema
    )
    this.saveError = ''
  }

  onDefaultSchemaSelected(item: { [key: string]: string | number } | null): void {
    this.defaultSchema = item ? String(item['name'] ?? '') : ''
    this.saveError = ''
  }

  cancel(): void {
    if (this.modal) {
      this.modal.close()
      return
    }

    this.close.emit()
  }

  async testConnection(): Promise<boolean> {
    if (!this.selectedEngine || !this.canTest || this.testStatus === 'testing') return false

    const signature = this.getConfigSignature()
    const payload = this.getConnectionConfigPayload()
    this.testStatus = 'testing'
    this.testMessage = ''
    this.saveError = ''

    try {
      const result: any = await this.IAPI.post(`/api/${this.selectedEngine.name}/${this.sgbdVersion}/test-connection`, payload)
      if (result?.success === false) {
        throw new Error(result.error || result.message || this.t('connection.failed'))
      }

      const version = await this.databaseVersion.detectDatabaseVersion(this.selectedEngine.name, this.sgbdVersion, payload)
      if (signature !== this.getConfigSignature()) return false

      this.detectedVersion = version
      this.testedSignature = signature
      this.testStatus = 'success'
      this.testMessage = version && version !== this.databaseVersion.unknownVersion
        ? this.t('connection.detectedVersion', { version })
        : ''
      return true
    } catch (error: any) {
      if (signature !== this.getConfigSignature()) return false

      this.testedSignature = ''
      this.testStatus = 'error'
      this.testMessage = error?.error || error?.message || this.t('connection.failed')
      return false
    }
  }

  async save(): Promise<void> {
    if (!this.selectedEngine || this.saving) return

    if (!this.connectionName.trim()) {
      this.saveError = this.t('connection.nameRequired')
      return
    }

    if (!this.canSave) return
    if (this.step === 'defaults' && !this.canFinish) return

    this.saving = true
    this.saveError = ''

    try {
      const alreadyTested = this.testStatus === 'success' && this.testedSignature === this.getConfigSignature()
      if (!alreadyTested && !(await this.testConnection())) {
        return
      }

      const connectionPayload = {
        name: this.connectionName.trim(),
        database: this.selectedEngine.name,
        version: this.sgbdVersion,
        databaseVersion: this.detectedVersion || this.databaseVersion.unknownVersion,
        ...this.getConnectionConfigPayload(),
        ...this.getDefaultTargetPayload()
      }

      if (this.connection) {
        await this.connectionsService.updateConnection(this.connection.id, connectionPayload)
      } else {
        await this.connectionsService.createConnection(connectionPayload)
      }

      if (this.modal) {
        this.modal.closeThen(() => this.close.emit())
      } else {
        this.close.emit()
      }
    } catch (error: any) {
      console.error(error)
      this.saveError = error?.error || error?.message || this.t('connection.saveError')
    } finally {
      this.saving = false
    }
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }

  private async loadEngines(): Promise<void> {
    this.loadingEngines = true
    this.engineLoadError = ''

    try {
      const result: any = await this.IAPI.get('/api/databases/avaliable')
      const engines = (Array.isArray(result) ? result : [])
        .filter((item: any) => item?.active !== false)
        .map((item: { database: string, versions: Array<{ name: string }> }) => ({
          name: item.database,
          label: getDatabaseEngineProfile(item.database).label,
          profile: getDatabaseEngineProfile(item.database),
          versions: (item.versions || []).map((version) => version.name)
        }))

      this.engines = sortDatabaseEngines(engines)
    } catch (error: any) {
      this.engineLoadError = error?.error || error?.message || this.t('connection.enginesLoadFailed')
    } finally {
      this.loadingEngines = false
    }
  }

  private fillConnectionForm(connection: SavedConnection): void {
    const engine = this.engines.find((item) => item.name === connection.database) ?? {
      name: connection.database,
      label: getDatabaseEngineProfile(connection.database).label,
      profile: getDatabaseEngineProfile(connection.database),
      versions: [connection.version]
    }

    this.selectedEngine = engine
    this.sgbdVersion = connection.version || engine.versions[0] || ''
    this.connectionName = connection.name
    this.nameTouched = true
    this.defaultDatabase = connection.defaultDatabase || ''
    this.defaultSchema = connection.defaultSchema || ''
    this.useDefaultTarget = Boolean(connection.defaultDatabase || connection.defaultSchema)
    this.connectionConfig = {
      host: connection.host || '',
      port: connection.port === undefined || connection.port === null || connection.port === '' ? null : Number(connection.port),
      user: connection.user || '',
      password: connection.password || '',
      serviceName: connection.serviceName || '',
      databasePath: connection.databasePath || ''
    }
    this.focusStep()
  }

  private createEmptyConfig(profile: DatabaseEngineProfile | null): ConnectionConfig {
    return {
      host: '',
      port: profile?.kind === 'file' ? 0 : profile?.defaultPort ?? null,
      user: '',
      password: '',
      serviceName: '',
      databasePath: ''
    }
  }

  private getMissingFields(): string[] {
    if (!this.selectedEngine || !this.sgbdVersion) return ['engine']

    const config = this.connectionConfig
    const missing: string[] = []
    const isBlank = (value: unknown) => !String(value ?? '').trim()

    if (isBlank(this.connectionName)) missing.push('name')
    if (isBlank(config.host)) missing.push('host')

    if (!this.isFileEngine) {
      if (isBlank(config.user)) missing.push('user')
      if (isBlank(config.password)) missing.push('password')
      if (this.profile.requiresDatabasePath && isBlank(config.databasePath)) missing.push('databasePath')
    }

    return missing
  }

  private getConnectionConfigPayload(): ConnectionPayload {
    const serviceName = this.connectionConfig.serviceName.trim()
    const databasePath = this.connectionConfig.databasePath.trim()

    return {
      host: this.connectionConfig.host.trim(),
      port: this.isFileEngine ? 0 : this.connectionConfig.port || 0,
      user: this.isFileEngine ? '' : this.connectionConfig.user,
      password: this.isFileEngine ? '' : this.connectionConfig.password,
      ...(this.profile.requiresServiceName && serviceName ? { serviceName } : {}),
      ...(this.profile.requiresDatabasePath && databasePath ? { databasePath } : {})
    }
  }

  private getConfigSignature(): string {
    return JSON.stringify([this.selectedEngine?.name, this.sgbdVersion, this.getConnectionConfigPayload()])
  }

  private getDefaultTargetPayload(): { defaultDatabase?: string, defaultSchema?: string } {
    if (!this.selectedEngine || !this.supportsDefaultTarget) {
      return {
        defaultDatabase: this.connection?.defaultDatabase,
        defaultSchema: this.connection?.defaultSchema
      }
    }

    if (!this.useDefaultTarget) {
      return { defaultDatabase: undefined, defaultSchema: undefined }
    }

    return this.connectionTargets.toDefaultTarget(this.selectedEngine.name, this.defaultDatabase, this.defaultSchema)
  }

  private resetTargets(): void {
    this.targetEntries = []
    this.targetsSignature = ''
    this.targetsStatus = 'idle'
    this.targetsError = ''
  }

  private resetTest(): void {
    this.testStatus = 'idle'
    this.testMessage = ''
    this.testedSignature = ''
    this.detectedVersion = ''
  }

  private suggestName(): void {
    if (this.nameTouched) return

    this.connectionName = this.buildSuggestedName().slice(0, NAME_MAX_LENGTH)
  }

  private buildSuggestedName(): string {
    const host = this.connectionConfig.host.trim()

    if (this.isFileEngine) return this.getFileBaseName(host)

    if (this.profile.requiresDatabasePath && this.connectionConfig.databasePath.trim()) {
      return this.getFileBaseName(this.connectionConfig.databasePath)
    }

    if (!host) return ''

    return LOCAL_HOSTS.includes(host.toLowerCase()) ? this.profile.label : host
  }

  private getFileBaseName(filePath: string): string {
    const fileName = String(filePath || '').trim().split(/[\\/]/).pop() || ''
    return fileName.replace(/\.[^.]+$/, '')
  }

  private focusStep(): void {
    setTimeout(() => {
      const target = this.elementRef.nativeElement.querySelector<HTMLElement>('[data-autofocus]')
      target?.focus()
    }, STEP_FOCUS_DELAY_MS)
  }
}
