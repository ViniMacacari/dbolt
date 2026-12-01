import { AfterViewInit, Directive, ElementRef, Input, NgZone, OnDestroy } from '@angular/core'

@Directive({
  selector: '[appSmoothHeight]',
  standalone: true
})
export class SmoothHeightDirective implements AfterViewInit, OnDestroy {
  @Input() smoothHeightDuration = 200

  private resizeObserver: ResizeObserver | null = null
  private mutationObserver: MutationObserver | null = null
  private observedContent: Element | null = null
  private settleTimer: number | null = null
  private frame: number | null = null

  constructor(
    private elementRef: ElementRef<HTMLElement>,
    private zone: NgZone
  ) { }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver === 'undefined' || this.prefersReducedMotion()) return

    this.zone.runOutsideAngular(() => {
      const host = this.elementRef.nativeElement
      host.style.transition = `height ${this.smoothHeightDuration}ms cubic-bezier(.2, .8, .2, 1)`

      this.resizeObserver = new ResizeObserver(() => this.scheduleSync())
      this.mutationObserver = new MutationObserver(() => this.observeContent())
      this.mutationObserver.observe(host, { childList: true })
      this.observeContent()
    })
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect()
    this.mutationObserver?.disconnect()
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    if (this.settleTimer !== null) window.clearTimeout(this.settleTimer)
  }

  private observeContent(): void {
    const content = this.elementRef.nativeElement.firstElementChild
    if (content === this.observedContent) return

    if (this.observedContent) this.resizeObserver?.unobserve(this.observedContent)
    this.observedContent = content
    if (content) this.resizeObserver?.observe(content)
    this.scheduleSync()
  }

  private scheduleSync(): void {
    if (this.frame !== null) return

    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.syncHeight()
    })
  }

  private syncHeight(): void {
    const host = this.elementRef.nativeElement
    const content = this.observedContent as HTMLElement | null
    if (!content) return

    const styles = getComputedStyle(host)
    const isBorderBox = styles.boxSizing === 'border-box'
    const verticalSpace = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom) +
      parseFloat(styles.borderTopWidth) + parseFloat(styles.borderBottomWidth)
    const contentHeight = content.getBoundingClientRect().height
    const naturalHeight = Math.ceil(isBorderBox ? contentHeight + verticalSpace : contentHeight)
    const maxHeight = parseFloat(styles.maxHeight)
    const targetHeight = Number.isFinite(maxHeight) ? Math.min(naturalHeight, maxHeight) : naturalHeight
    const renderedHeight = host.getBoundingClientRect().height
    const currentHeight = isBorderBox ? renderedHeight : renderedHeight - verticalSpace

    if (!host.style.height) {
      host.style.height = `${targetHeight}px`
      return
    }

    if (Math.abs(currentHeight - targetHeight) < 1) return

    host.style.height = `${currentHeight}px`
    void host.offsetHeight
    host.style.height = `${targetHeight}px`

    if (this.settleTimer !== null) window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = null
      this.scheduleSync()
    }, this.smoothHeightDuration + 40)
  }

  private prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
}
