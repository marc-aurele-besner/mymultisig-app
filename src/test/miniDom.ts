// Just enough DOM for react-dom/client to mount and update a component under
// `bun test`, where there is no browser and the repo has no DOM library. Call
// installMiniDom() before importing react-dom/client. Events are not
// dispatched: a test calls the handler React stored on the node (see click).

type Listener = (event: unknown) => void

class MiniNode {
  childNodes: MiniNode[] = []
  parentNode: MiniNode | null = null
  constructor(
    public nodeType: number,
    public nodeName: string,
    public ownerDocument: any
  ) {}
  get firstChild() {
    return this.childNodes[0] ?? null
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null
  }
  get nextSibling(): MiniNode | null {
    const siblings = this.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  appendChild(child: MiniNode) {
    child.parentNode?.removeChild(child)
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }
  insertBefore(child: MiniNode, before: MiniNode | null) {
    if (before == null) return this.appendChild(child)
    child.parentNode?.removeChild(child)
    child.parentNode = this
    this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
    return child
  }
  removeChild(child: MiniNode) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1)
    child.parentNode = null
    return child
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('')
  }
  set textContent(value: string) {
    this.childNodes = []
    if (value) this.appendChild(new MiniText(value, this.ownerDocument))
  }
  addEventListener(_type: string, _listener: Listener) {}
  removeEventListener(_type: string, _listener: Listener) {}
  contains(other: MiniNode | null): boolean {
    return other === this || this.childNodes.some((c) => c.contains(other))
  }
}

class MiniText extends MiniNode {
  constructor(
    public nodeValue: string,
    ownerDocument: any,
    nodeType = 3
  ) {
    super(nodeType, '#text', ownerDocument)
  }
  get textContent() {
    return this.nodeType === 8 ? '' : this.nodeValue
  }
  set textContent(value: string) {
    this.nodeValue = value
  }
}

class MiniElement extends MiniNode {
  attributes: Record<string, string> = {}
  style: Record<string, unknown> = { setProperty: () => {}, removeProperty: () => {} }
  constructor(
    tag: string,
    ownerDocument: any,
    public namespaceURI = 'http://www.w3.org/1999/xhtml'
  ) {
    super(1, tag.toUpperCase(), ownerDocument)
  }
  get tagName() {
    return this.nodeName
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value)
  }
  removeAttribute(name: string) {
    delete this.attributes[name]
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null
  }
  hasAttribute(name: string) {
    return name in this.attributes
  }
}

export const installMiniDom = () => {
  const document: any = new MiniNode(9, '#document', null)
  document.createElement = (tag: string) => {
    const element = new MiniElement(tag, document)
    // As in a browser: a textarea's default is its content, and React sets its
    // value from that once, on mount.
    if (tag === 'textarea')
      Object.defineProperty(element, 'defaultValue', {
        get: () => element.textContent,
        set: (value: string) => void (element.textContent = value)
      })
    return element
  }
  document.createElementNS = (ns: string, tag: string) => new MiniElement(tag, document, ns)
  document.createTextNode = (text: string) => new MiniText(text, document)
  document.createComment = (text: string) => new MiniText(text, document, 8)
  document.documentElement = document.createElement('html')
  // next/router reads it when first imported.
  document.documentElement.dataset = {}
  document.body = document.createElement('body')
  // sonner injects its stylesheet on import.
  document.head = document.createElement('head')
  document.getElementsByTagName = () => [document.head]
  document.activeElement = document.body

  const stored = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key)
  }
  const window: any = {
    document,
    localStorage,
    navigator: { userAgent: 'bun' },
    location: { href: 'http://localhost/', origin: 'http://localhost', protocol: 'http:' },
    HTMLIFrameElement: class {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true
  }
  document.defaultView = window

  const globals = { window, document, localStorage }
  const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as any)[key]
    }
  }
}

const elements = (node: any): any[] => [node, ...node.childNodes.flatMap(elements)]

export const buttons = (root: any): any[] => elements(root).filter((n) => n.nodeName === 'BUTTON')

// Runs the button's onClick as a click would, unless it is disabled.
export const click = (root: any, label: string): boolean => {
  const button = buttons(root).find((b) => b.textContent === label)
  if (!button) return false
  const key = Object.keys(button).find((k) => k.startsWith('__reactProps$'))!
  const props = (button as any)[key]
  if (props.disabled) return false
  props.onClick?.({ preventDefault: () => {}, stopPropagation: () => {} })
  return true
}
