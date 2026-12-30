import { Fragment, options, render, type ComponentChildren } from 'preact'
import { App } from './app'
import { BRUTS, insecables } from './typographie'
import './styles.css'

// espaces insécables dans tous les textes de l'application (voir typographie.ts)
const typo = (c: ComponentChildren): ComponentChildren => typeof c === 'string' ? insecables(c) : Array.isArray(c) ? c.map(typo) : c
const avant = options.vnode
options.vnode = v => {
  const p = v.props as { children?: ComponentChildren } | null
  if (p?.children != null && (v.type as unknown === Fragment || (typeof v.type === 'string' && !BRUTS.has(v.type)))) p.children = typo(p.children)
  avant?.(v)
}

render(<App />, document.getElementById('app')!)
