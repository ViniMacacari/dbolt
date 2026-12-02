import { Component, ElementRef, NgZone, OnDestroy, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { Router } from '@angular/router'
import Sortable from 'sortablejs'
import { InternalApiService } from '../../services/requests/internal-api.service'
import { ConnectionComponent } from "../../components/modal/connection/connection.component"
import { ToastComponent } from '../../components/toast/toast.component'
import { YesNoModalComponent } from '../../components/modal/yes-no-modal/yes-no-modal.component'
import { LoadingComponent } from '../../components/modal/loading/loading.component'
import { ConnectionsService } from '../../services/resolve-connections/connections.service'
import { AppLanguageService } from '../../services/language/app-language.service'
import { AppLanguage } from '../../services/language/language.model'
import { DatabaseLogoService } from '../../services/database-logo/database-logo.service'
import { fadeIn, listStagger } from '../../animations/dbolt-animations'

@Component({
  selector: 'app-open-page',
  standalone: true,
  imports: [
    CommonModule,
    ConnectionComponent,
    ToastComponent,
    YesNoModalComponent
  ],
  templateUrl: './open-page.component.html',
  styleUrl: './open-page.component.scss',
  animations: [fadeIn, listStagger]
})
export class OpenPageComponent implements OnDestroy {
  isModalOpen = false
  editingConnection: any = null
  connections: any[] = []
  connectionSearch = ''
  selectedConnectionId: number | null = null
  appVersion: string = ''
  appLanguage: AppLanguage
  readonly appLanguageOptions: { value: AppLanguage, label: string }[]
  isLanguageModalOpen = false

  isDraggingConnection = false
  pendingDeleteConnection: any = null

  @ViewChild('toast') toast!: ToastComponent

  @ViewChild('connectionList')
  set connectionList(element: ElementRef<HTMLElement> | undefined) {
    this.setupConnectionSorting(element?.nativeElement ?? null)
  }

  private sortable: Sortable | null = null
  private sortableElement: HTMLElement | null = null

  constructor(
    private IAPI: InternalApiService,
    private router: Router,
    private connectionsService: ConnectionsService,
    private language: AppLanguageService,
    readonly databaseLogo: DatabaseLogoService,
    private zone: NgZone
  ) {
    this.appLanguage = this.language.getCurrentLanguage()
    this.appLanguageOptions = this.language.languageOptions
  }

  async ngAfterViewInit(): Promise<void> {
    LoadingComponent.show(this.t('home.loadingConnections'))

    try {
      await this.getConfigurations()
      await this.loadAppInfo()
      await this.loadConnections()
    } catch (error: any) {
      console.error(error)
      this.toast.showToast(error.message || this.t('home.loadConnectionsError'), 'red')
    } finally {
      LoadingComponent.hide()
    }
  }

  async getConfigurations(): Promise<void> {

  }

  openModal() {
    this.editingConnection = null
    this.isModalOpen = true
  }

  openHelp(): void {
    this.router.navigate(['/help'])
  }

  openLanguageModal(): void {
    this.isLanguageModalOpen = true
  }

  closeLanguageModal(): void {
    this.isLanguageModalOpen = false
  }

  selectLanguage(language: AppLanguage): void {
    this.appLanguage = this.language.setLanguage(language)
    this.closeLanguageModal()
  }

  async closeModal() {
    await this.loadConnections()
    this.isModalOpen = false
    this.editingConnection = null
  }

  async loadConnections(): Promise<void> {
    this.connections = await this.connectionsService.loadConnections()
    if (!this.connections.some((connection) => connection.id === this.selectedConnectionId)) {
      this.selectedConnectionId = this.connections[0]?.id ?? null
    }
  }

  async loadAppInfo(): Promise<void> {
    try {
      const appInfo = await this.IAPI.get<{ version: string }>('/api/app-info')
      this.appVersion = appInfo.version
    } catch (error) {
      console.warn('Could not load app version:', error)
      this.appVersion = ''
    }
  }

  get filteredConnections(): any[] {
    const search = this.connectionSearch.trim().toLocaleLowerCase()
    if (!search) return this.connections

    return this.connections.filter((connection) => [
      connection.name,
      connection.database,
      connection.databaseVersion,
      connection.host,
      connection.defaultDatabase,
      connection.defaultSchema
    ].some((value) => String(value || '').toLocaleLowerCase().includes(search)))
  }

  get canReorderConnections(): boolean {
    return !this.connectionSearch.trim()
  }

  onConnectionSearch(event: Event): void {
    this.connectionSearch = (event.target as HTMLInputElement).value
    this.sortable?.option('disabled', !this.canReorderConnections)
  }

  ngOnDestroy(): void {
    this.sortable?.destroy()
    this.sortable = null
    this.sortableElement = null
  }

  selectConnection(connection: any): void {
    this.selectedConnectionId = connection.id
  }

  get selectedConnection(): any {
    return this.connections.find((connection) => connection.id === this.selectedConnectionId) || this.connections[0]
  }

  getConnectionTarget(connection: any): string {
    return [connection?.defaultDatabase, connection?.defaultSchema].filter(Boolean).join(' / ') ||
      this.t('home.noDefaultTarget')
  }

  get selectedTarget(): string {
    return this.getConnectionTarget(this.selectedConnection)
  }

  openSelectedConnection(): void {
    if (this.selectedConnection) {
      void this.onCardClick(this.selectedConnection.id)
    }
  }

  trackConnectionById(index: number, connection: any): number {
    return connection.id ?? index
  }

  async onCardClick(id: number): Promise<void> {
    LoadingComponent.show()
    try {
      const result: any = await this.connectionsService.getConnectionById(id)
      const connectionResult: any = await this.IAPI.post(`/api/${result.database}/${result.version}/connect`, {
        host: result.host,
        port: result.port,
        user: result.user,
        password: result.password,
        serviceName: result.serviceName,
        databasePath: result.databasePath
      })

      if (connectionResult?.success === false) {
        throw new Error(connectionResult.error || connectionResult.message || this.t('home.connectionFailed'))
      }

      if (result.defaultDatabase || result.defaultSchema) {
        const schemaResult: any = await this.IAPI.post(`/api/${result.database}/${result.version}/set-schema`, {
          database: result.defaultDatabase,
          schema: result.defaultSchema
        })

        if (schemaResult?.success === false) {
          throw new Error(schemaResult.error || schemaResult.message || this.t('home.applyDefaultTargetError'))
        }
      }

      LoadingComponent.hide()
      this.router.navigate([`/database-management/${id}`])
    } catch (error) {
      console.error(error)
      LoadingComponent.hide()
      this.toast.showToast(this.t('home.connectionFailed'), 'red')
    }
  }

  requestDeleteConnection(connection: any, event: MouseEvent): void {
    event.stopPropagation()
    this.pendingDeleteConnection = connection
  }

  cancelDeleteConnection(): void {
    this.pendingDeleteConnection = null
  }

  async confirmDeleteConnection(): Promise<void> {
    const connection = this.pendingDeleteConnection
    this.pendingDeleteConnection = null
    if (!connection) return

    try {
      await this.connectionsService.deleteConnection(connection.id)
      this.connections = this.connectionsService.getCachedConnections()
      if (!this.connections.some((item) => item.id === this.selectedConnectionId)) {
        this.selectedConnectionId = this.connections[0]?.id ?? null
      }
    } catch (error: any) {
      console.error(error)
      this.toast.showToast(error?.error || error?.message || this.t('home.deleteConnectionError'), 'red')
    }
  }

  get deleteConnectionMessage(): string {
    return this.t('home.deleteConnectionMessage', { name: this.pendingDeleteConnection?.name || '' })
  }

  editConnection(connection: any, event: MouseEvent): void {
    event.stopPropagation()
    this.editingConnection = connection
    this.isModalOpen = true
  }

  private setupConnectionSorting(element: HTMLElement | null): void {
    if (element === this.sortableElement) return

    this.sortable?.destroy()
    this.sortable = null
    this.sortableElement = element
    if (!element) return

    this.zone.runOutsideAngular(() => {
      this.sortable = Sortable.create(element, {
        animation: 170,
        easing: 'cubic-bezier(.2, .8, .2, 1)',
        direction: 'vertical',
        draggable: '.connection-item',
        disabled: !this.canReorderConnections,
        ghostClass: 'connection-ghost',
        chosenClass: 'connection-chosen',
        dragClass: 'connection-dragging',
        onStart: () => this.zone.run(() => {
          this.isDraggingConnection = true
        }),
        onEnd: (event) => {
          this.restoreDomOrder(event)
          this.zone.run(() => {
            this.isDraggingConnection = false
            void this.moveConnection(event.oldDraggableIndex, event.newDraggableIndex)
          })
        }
      })
    })
  }

  private restoreDomOrder(event: Sortable.SortableEvent): void {
    const { item, from, oldIndex, newIndex } = event
    if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return

    const reference = from.children[oldIndex > newIndex ? oldIndex + 1 : oldIndex] ?? null
    from.insertBefore(item, reference)
  }

  private async moveConnection(fromIndex: number | undefined, toIndex: number | undefined): Promise<void> {
    if (fromIndex === undefined || toIndex === undefined || fromIndex === toIndex) return

    const reordered = [...this.connections]
    const [moved] = reordered.splice(fromIndex, 1)
    if (!moved) return

    reordered.splice(toIndex, 0, moved)
    this.connections = reordered

    try {
      await this.connectionsService.reorderConnections(reordered.map((connection) => connection.id))
    } catch (error: any) {
      console.error(error)
      this.connections = this.connectionsService.getCachedConnections()
      this.toast.showToast(error?.message || this.t('home.reorderConnectionsError'), 'red')
    }
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }
}
