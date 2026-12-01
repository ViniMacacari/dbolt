import { CommonModule } from '@angular/common'
import { Component, EventEmitter, Input, Output, ViewChild } from '@angular/core'
import { FormsModule } from '@angular/forms'

import { AppLanguageService } from '../../../services/language/app-language.service'
import { ButtonComponent } from '../../elements/button/button.component'
import { ModalComponent } from '../../elements/modal/modal.component'

@Component({
  selector: 'app-save-version-message',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalComponent, ButtonComponent],
  templateUrl: './save-version-message.component.html',
  styleUrl: './save-version-message.component.scss'
})
export class SaveVersionMessageComponent {
  @Input() queryName: string = ''
  @Output() confirmed = new EventEmitter<string>()
  @Output() closed = new EventEmitter<void>()

  @ViewChild('modal') modal?: ModalComponent

  message: string = ''

  constructor(private language: AppLanguageService) { }

  get canConfirm(): boolean {
    return !this.modal?.closing && this.message.trim().length > 0
  }

  close(): void {
    this.modal?.close()
  }

  confirm(): void {
    if (!this.canConfirm || !this.modal) return

    const message = this.message.trim()
    this.modal.closeThen(() => this.confirmed.emit(message))
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing) {
      return
    }

    event.stopPropagation()

    if (event.shiftKey) {
      return
    }

    event.preventDefault()
    this.confirm()
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }
}
