import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing'

import { ModalComponent } from './modal.component'

describe('ModalComponent', () => {
  let fixture: ComponentFixture<ModalComponent>
  let component: ModalComponent

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ModalComponent]
    }).compileComponents()

    fixture = TestBed.createComponent(ModalComponent)
    component = fixture.componentInstance
    component.title = 'Example title'
    component.kicker = 'Example kicker'
    fixture.detectChanges()
  })

  it('renders the header texts', () => {
    const element: HTMLElement = fixture.nativeElement

    expect(element.querySelector('.app-modal-heading h2')?.textContent).toContain('Example title')
    expect(element.querySelector('.app-modal-heading p')?.textContent).toContain('Example kicker')
  })

  it('emits closed only after the close animation', fakeAsync(() => {
    const closed = jasmine.createSpy('closed')
    component.closed.subscribe(closed)

    component.close()
    expect(component.closing).toBeTrue()
    expect(closed).not.toHaveBeenCalled()

    tick(180)
    expect(closed).toHaveBeenCalledTimes(1)
  }))

  it('ignores repeated close requests while closing', fakeAsync(() => {
    const closed = jasmine.createSpy('closed')
    component.closed.subscribe(closed)

    component.close()
    component.close()
    tick(180)

    expect(closed).toHaveBeenCalledTimes(1)
  }))

  it('runs the given callback instead of emitting closed when closing with closeThen', fakeAsync(() => {
    const closed = jasmine.createSpy('closed')
    const afterClose = jasmine.createSpy('afterClose')
    component.closed.subscribe(closed)

    component.closeThen(afterClose)
    tick(180)

    expect(afterClose).toHaveBeenCalledTimes(1)
    expect(closed).not.toHaveBeenCalled()
  }))

  it('closes on backdrop mousedown but not on mousedown inside the dialog', fakeAsync(() => {
    const closed = jasmine.createSpy('closed')
    component.closed.subscribe(closed)
    const element: HTMLElement = fixture.nativeElement

    element.querySelector('.app-modal')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    tick(180)
    expect(closed).not.toHaveBeenCalled()

    element.querySelector('.app-modal-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    tick(180)
    expect(closed).toHaveBeenCalledTimes(1)
  }))

  it('closes on Escape unless disabled', fakeAsync(() => {
    const closed = jasmine.createSpy('closed')
    component.closed.subscribe(closed)

    component.closeOnEscape = false
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    tick(180)
    expect(closed).not.toHaveBeenCalled()

    component.closeOnEscape = true
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    tick(180)
    expect(closed).toHaveBeenCalledTimes(1)
  }))
})
