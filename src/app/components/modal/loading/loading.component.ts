import { Component, Renderer2, Input, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core'
import { CommonModule } from '@angular/common'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { ButtonComponent } from '../../elements/button/button.component'
import { fadeIn, fadeInOut } from '../../../animations/dbolt-animations'

@Component({
  selector: 'app-loading',
  standalone: true,
  imports: [CommonModule, ButtonComponent],
  templateUrl: './loading.component.html',
  styleUrl: './loading.component.scss',
  animations: [fadeIn, fadeInOut]
})
export class LoadingComponent implements OnInit, OnDestroy {
  static instance: LoadingComponent | null = null
  static readonly dismissAfterSeconds = 8
  isLoading = false
  canDismiss = false
  seconds = 0
  minutes = 0
  @Input() global = false
  static interval: any = null
  static startTime = 0
  private static activeRequests = 0
  @Input() message = ''

  constructor(
    private renderer: Renderer2,
    private cdr: ChangeDetectorRef,
    private language: AppLanguageService
  ) { }

  get defaultMessage(): string {
    return this.language.translate('loading.default')
  }

  get dismissLabel(): string {
    return this.language.translate('loading.dismiss')
  }

  get dismissHint(): string {
    return this.language.translate('loading.dismissHint')
  }

  get elapsedLabel(): string {
    return `${this.minutes}:${String(this.seconds).padStart(2, '0')}`
  }

  ngOnInit(): void {
    if (this.global || !LoadingComponent.instance) {
      LoadingComponent.instance = this
    }

    if (!this.message) {
      this.message = this.defaultMessage
    }
  }

  ngOnDestroy(): void {
    if (LoadingComponent.instance === this) {
      LoadingComponent.instance = null
      LoadingComponent.stopTimer()
    }
  }

  static show(message?: string) {
    const instance = LoadingComponent.instance
    if (!instance) {
      return
    }

    LoadingComponent.activeRequests += 1

    if (!instance.isLoading) {
      LoadingComponent.startTimer(instance)
    }

    instance.isLoading = true
    instance.message = message || instance.defaultMessage
    instance.renderer.setStyle(document.body, 'overflow', 'hidden')
    instance.cdr.detectChanges()
  }

  static hide() {
    const instance = LoadingComponent.instance
    if (!instance) {
      LoadingComponent.activeRequests = 0
      return
    }

    LoadingComponent.activeRequests = Math.max(0, LoadingComponent.activeRequests - 1)
    if (LoadingComponent.activeRequests > 0) {
      return
    }

    instance.close()
  }

  dismiss(): void {
    LoadingComponent.activeRequests = 0
    this.close()
  }

  private close(): void {
    LoadingComponent.stopTimer()

    this.isLoading = false
    this.canDismiss = false
    this.message = this.defaultMessage
    this.seconds = 0
    this.minutes = 0
    this.renderer.removeStyle(document.body, 'overflow')
    this.cdr.detectChanges()
  }

  private static startTimer(instance: LoadingComponent): void {
    LoadingComponent.stopTimer()

    instance.seconds = 0
    instance.minutes = 0
    instance.canDismiss = false
    LoadingComponent.startTime = Date.now()

    LoadingComponent.interval = setInterval(() => {
      const elapsedTime = Math.floor((Date.now() - LoadingComponent.startTime) / 1000)
      instance.minutes = Math.floor(elapsedTime / 60)
      instance.seconds = elapsedTime % 60
      instance.canDismiss = elapsedTime >= LoadingComponent.dismissAfterSeconds
      instance.cdr.detectChanges()
    }, 1000)
  }

  private static stopTimer(): void {
    if (LoadingComponent.interval) {
      clearInterval(LoadingComponent.interval)
      LoadingComponent.interval = null
    }
  }
}
