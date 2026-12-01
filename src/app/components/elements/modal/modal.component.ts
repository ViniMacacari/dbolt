import { booleanAttribute, Component, EventEmitter, HostListener, Input, OnDestroy, Output } from '@angular/core'
import { CommonModule } from '@angular/common'

import { ButtonComponent } from '../button/button.component'
import { AppLanguageService } from '../../../services/language/app-language.service'

export type AppModalSize = 'sm' | 'md' | 'lg'

const CLOSE_ANIMATION_MS = 180

@Component({
  selector: 'app-modal',
  standalone: true,
  imports: [CommonModule, ButtonComponent],
  templateUrl: './modal.component.html',
  styleUrl: './modal.component.scss'
})
export class ModalComponent implements OnDestroy {
  @Input() title = ''
  @Input() kicker = ''
  @Input() subtitle = ''
  @Input() size: AppModalSize = 'md'
  @Input({ transform: booleanAttribute }) showClose = true
  @Input({ transform: booleanAttribute }) closeOnBackdrop = true
  @Input({ transform: booleanAttribute }) closeOnEscape = true
  @Output() closed = new EventEmitter<void>()

  closing = false

  private closeTimer?: ReturnType<typeof setTimeout>

  constructor(private language: AppLanguageService) { }

  get closeLabel(): string {
    return this.language.translate('generic.close')
  }

  get hasHeader(): boolean {
    return Boolean(this.title || this.kicker || this.subtitle || this.showClose)
  }

  close(): void {
    this.closeThen(() => this.closed.emit())
  }

  closeThen(afterClose: () => void): void {
    if (this.closing) return

    this.closing = true
    this.closeTimer = setTimeout(afterClose, CLOSE_ANIMATION_MS)
  }

  onBackdropMouseDown(event: MouseEvent): void {
    if (this.closeOnBackdrop && event.target === event.currentTarget) {
      this.close()
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.closeOnEscape || this.closing) return

    event.stopPropagation()
    event.preventDefault()
    this.close()
  }

  ngOnDestroy(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
    }
  }
}
