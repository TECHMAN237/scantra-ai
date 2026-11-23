import {
  MathCurlyBrackets,
  MathFraction,
  MathFunction,
  MathIntegral,
  MathLimitLower,
  MathRadical,
  MathRoundBrackets,
  MathRun,
  MathSquareBrackets,
  MathSubScript,
  MathSubSuperScript,
  MathSum,
  MathSuperScript,
  type MathComponent
} from 'docx'

/**
 * Converts the subset of LaTeX produced for handwritten notes into Word's native (OMML) equation objects, so
 * formulas stay editable in Word. Constructs outside the subset degrade to readable Unicode text.
 */

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', infty: '∞', partial: '∂', nabla: '∇', to: '→', rightarrow: '→',
  leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', leftrightarrow: '↔', mapsto: '↦', in: '∈', notin: '∉',
  subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅', forall: '∀',
  exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', lor: '∨', wedge: '∧', vee: '∨', oplus: '⊕', otimes: '⊗',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…', circ: '∘', degree: '°', angle: '∠', perp: '⊥', parallel: '∥',
  prime: '′', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', star: '⋆', ast: '∗', bullet: '•', langle: '⟨', rangle: '⟩',
  lbrace: '{', rbrace: '}', lvert: '|', rvert: '|', vert: '|', backslash: '\\', quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ' ': ' ',
  '{': '{', '}': '}', '%': '%', '&': '&', '#': '#', _: '_', '$': '$', '|': '‖', lim: 'lim', det: 'det', max: 'max', min: 'min', sup: 'sup', inf: 'inf',
  sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc', arcsin: 'arcsin', arccos: 'arccos', arctan: 'arctan',
  sinh: 'sinh', cosh: 'cosh', tanh: 'tanh', ln: 'ln', log: 'log', exp: 'exp', deg: 'deg', gcd: 'gcd', arg: 'arg', dim: 'dim', ker: 'ker'
}

const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'log', 'exp', 'det', 'max', 'min', 'sup', 'inf', 'gcd', 'arg', 'dim', 'ker', 'deg'])
const ACCENTS: Record<string, string> = { vec: '⃗', hat: '̂', bar: '̅', overline: '̅', dot: '̇', ddot: '̈', tilde: '̃', widehat: '̂', widetilde: '̃' }
const DOUBLE_STRUCK: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', H: 'ℍ' }
const DELIMITERS: Record<string, string> = { '(': '(', ')': ')', '[': '[', ']': ']', '\\{': '{', '\\}': '}', '|': '|', '.': '', '\\langle': '⟨', '\\rangle': '⟩', '\\lvert': '|', '\\rvert': '|', '\\|': '‖' }

// ---------- Tokenizer ----------

type Token = { type: 'cmd'; name: string } | { type: 'char'; value: string }

function tokenize(latex: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < latex.length) {
    const char = latex[index]
    if (char === '\\') {
      const match = /^\\([a-zA-Z]+|.)/.exec(latex.slice(index))
      if (match) {
        tokens.push({ type: 'cmd', name: match[1] })
        index += match[0].length
        continue
      }
    }
    if (/\s/.test(char)) {
      index++
      continue
    }
    tokens.push({ type: 'char', value: char })
    index++
  }
  return tokens
}

// ---------- AST ----------

type Node =
  | { kind: 'text'; text: string; plain?: boolean; script?: 'doubleStruck' }
  | { kind: 'group'; children: Node[] }
  | { kind: 'frac'; num: Node[]; den: Node[] }
  | { kind: 'sqrt'; body: Node[]; degree: Node[] | null }
  | { kind: 'script'; base: Node[]; sub: Node[] | null; sup: Node[] | null }
  | { kind: 'bigop'; op: 'sum' | 'int' | 'prod' | 'other'; symbol: string; sub: Node[] | null; sup: Node[] | null }
  | { kind: 'func'; name: string; body: Node[] }
  | { kind: 'limit'; name: string; lower: Node[] }
  | { kind: 'brackets'; open: string; close: string; body: Node[] }
  | { kind: 'matrix'; rows: Node[][][]; open: string; close: string }

class Parser {
  private index = 0
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.index]
  }
  private next(): Token | undefined {
    return this.tokens[this.index++]
  }
  private isChar(token: Token | undefined, value: string): boolean {
    return !!token && token.type === 'char' && token.value === value
  }
  private isCmd(token: Token | undefined, name: string): boolean {
    return !!token && token.type === 'cmd' && token.name === name
  }

  /** Parses `{...}` or a single atom. */
  private argument(): Node[] {
    const token = this.peek()
    if (this.isChar(token, '{')) {
      this.next()
      return this.sequence((t) => this.isChar(t, '}'), true)
    }
    const atom = this.atom()
    return atom ? [atom] : []
  }

  private optionalArgument(): Node[] | null {
    if (!this.isChar(this.peek(), '[')) return null
    this.next()
    return this.sequence((t) => this.isChar(t, ']'), true)
  }

  sequence(stop: (token: Token | undefined) => boolean, consumeStop = false): Node[] {
    const nodes: Node[] = []
    while (this.index < this.tokens.length && !stop(this.peek())) {
      const token = this.peek()
      if (this.isChar(token, '^') || this.isChar(token, '_')) {
        this.next()
        const base: Node[] = nodes.length ? [nodes.pop() as Node] : [{ kind: 'text', text: '' }]
        const script: Node = { kind: 'script', base, sub: null, sup: null }
        const arg = this.argument()
        if (this.isChar(token, '^')) script.sup = arg
        else script.sub = arg
        const following = this.peek()
        if ((this.isChar(following, '^') && !script.sup) || (this.isChar(following, '_') && !script.sub)) {
          const second = this.next() as Token
          const arg2 = this.argument()
          if (this.isChar(second, '^')) script.sup = arg2
          else script.sub = arg2
        }
        // Scripts on big operators become their limits.
        const last = base[0]
        if (last.kind === 'bigop') {
          last.sub = script.sub ?? last.sub
          last.sup = script.sup ?? last.sup
          nodes.push(last)
        } else nodes.push(script)
        continue
      }
      const atom = this.atom()
      if (atom) nodes.push(atom)
    }
    if (consumeStop && this.index < this.tokens.length) this.next()
    return nodes
  }

  private atom(): Node | null {
    const token = this.next()
    if (!token) return null
    if (token.type === 'char') {
      if (token.value === '{') return { kind: 'group', children: this.sequence((t) => this.isChar(t, '}'), true) }
      if (token.value === '}') return null
      return { kind: 'text', text: token.value }
    }
    const name = token.name
    switch (name) {
      case 'frac':
      case 'dfrac':
      case 'tfrac':
        return { kind: 'frac', num: this.argument(), den: this.argument() }
      case 'sqrt': {
        const degree = this.optionalArgument()
        return { kind: 'sqrt', body: this.argument(), degree }
      }
      case 'sum':
        return { kind: 'bigop', op: 'sum', symbol: '∑', sub: null, sup: null }
      case 'prod':
        return { kind: 'bigop', op: 'prod', symbol: '∏', sub: null, sup: null }
      case 'int':
        return { kind: 'bigop', op: 'int', symbol: '∫', sub: null, sup: null }
      case 'iint':
        return { kind: 'bigop', op: 'other', symbol: '∬', sub: null, sup: null }
      case 'oint':
        return { kind: 'bigop', op: 'other', symbol: '∮', sub: null, sup: null }
      case 'bigcup':
        return { kind: 'bigop', op: 'other', symbol: '⋃', sub: null, sup: null }
      case 'bigcap':
        return { kind: 'bigop', op: 'other', symbol: '⋂', sub: null, sup: null }
      case 'lim':
      case 'limsup':
      case 'liminf': {
        if (this.isChar(this.peek(), '_')) {
          this.next()
          return { kind: 'limit', name: name === 'lim' ? 'lim' : name === 'limsup' ? 'lim sup' : 'lim inf', lower: this.argument() }
        }
        return { kind: 'text', text: 'lim', plain: true }
      }
      case 'text':
      case 'textrm':
      case 'mbox':
      case 'textbf':
      case 'textit':
        return { kind: 'text', text: this.rawArgument(), plain: true }
      case 'mathrm':
      case 'operatorname':
        return { kind: 'text', text: this.rawArgument(), plain: true }
      case 'mathbb': {
        const letters = this.rawArgument()
        return { kind: 'text', text: letters.split('').map((letter) => DOUBLE_STRUCK[letter] ?? letter).join(''), script: 'doubleStruck' }
      }
      case 'mathbf':
      case 'boldsymbol':
      case 'mathcal':
      case 'mathit':
        return { kind: 'group', children: this.argument() }
      case 'left': {
        const open = this.delimiter()
        const body = this.sequence((t) => this.isCmd(t, 'right'))
        if (this.isCmd(this.peek(), 'right')) this.next()
        const close = this.delimiter()
        return { kind: 'brackets', open, close, body }
      }
      case 'right':
        return null
      case 'begin': {
        const env = this.rawArgument()
        return this.environment(env)
      }
      case 'end':
        this.rawArgument()
        return null
      case '\\':
        return { kind: 'text', text: ' ' }
      default:
        if (ACCENTS[name]) {
          const body = this.argument()
          return { kind: 'group', children: [...body, { kind: 'text', text: ACCENTS[name] }] }
        }
        if (FUNCTIONS.has(name)) return { kind: 'text', text: SYMBOLS[name] ?? name, plain: true }
        if (SYMBOLS[name] !== undefined) return { kind: 'text', text: SYMBOLS[name] }
        return { kind: 'text', text: name, plain: true }
    }
  }

  private delimiter(): string {
    const token = this.next()
    if (!token) return ''
    const key = token.type === 'cmd' ? `\\${token.name}` : token.value
    return DELIMITERS[key] ?? (token.type === 'cmd' ? (SYMBOLS[token.name] ?? '') : token.value)
  }

  /** Text argument taken verbatim (for \text{...}). */
  private rawArgument(): string {
    const nodes = this.argument()
    return plainText(nodes)
  }

  private environment(env: string): Node {
    const matrixDelims: Record<string, [string, string]> = {
      pmatrix: ['(', ')'],
      bmatrix: ['[', ']'],
      Bmatrix: ['{', '}'],
      vmatrix: ['|', '|'],
      Vmatrix: ['‖', '‖'],
      matrix: ['', ''],
      cases: ['{', ''],
      array: ['', ''],
      aligned: ['', ''],
      align: ['', ''],
      'align*': ['', '']
    }
    const [open, close] = matrixDelims[env] ?? ['', '']
    const rows: Node[][][] = [[[]]]
    while (this.index < this.tokens.length) {
      const token = this.peek()
      if (this.isCmd(token, 'end')) {
        this.next()
        this.rawArgument()
        break
      }
      if (this.isCmd(token, '\\')) {
        this.next()
        rows.push([[]])
        continue
      }
      if (this.isChar(token, '&')) {
        this.next()
        rows[rows.length - 1].push([])
        continue
      }
      const cell = rows[rows.length - 1]
      const segment = this.sequence((t) => this.isCmd(t, '\\') || this.isChar(t, '&') || this.isCmd(t, 'end'))
      cell[cell.length - 1].push(...segment)
    }
    return { kind: 'matrix', rows: rows.filter((row) => row.some((cell) => cell.length)), open, close }
  }
}

// ---------- Rendering ----------

/** Unicode approximation of the expression (used for cells, fallbacks and the editor). */
export function plainText(nodes: Node[]): string {
  return nodes
    .map((node): string => {
      switch (node.kind) {
        case 'text':
          return node.text
        case 'group':
          return plainText(node.children)
        case 'frac':
          return `(${plainText(node.num)})/(${plainText(node.den)})`
        case 'sqrt':
          return `${node.degree ? `${plainText(node.degree)}√` : '√'}(${plainText(node.body)})`
        case 'script':
          return `${plainText(node.base)}${node.sub ? `_${plainText(node.sub)}` : ''}${node.sup ? `^${plainText(node.sup)}` : ''}`
        case 'bigop':
          return `${node.symbol}${node.sub ? `_${plainText(node.sub)}` : ''}${node.sup ? `^${plainText(node.sup)}` : ''}`
        case 'func':
          return `${node.name}(${plainText(node.body)})`
        case 'limit':
          return `${node.name}_${plainText(node.lower)}`
        case 'brackets':
          return `${node.open}${plainText(node.body)}${node.close}`
        case 'matrix':
          return `${node.open}${node.rows.map((row) => row.map((cell) => plainText(cell)).join(' ')).join('; ')}${node.close}`
      }
    })
    .join('')
}

function components(nodes: Node[]): MathComponent[] {
  const out: MathComponent[] = []
  const run = (text: string, options: { plain?: boolean; script?: 'doubleStruck' } = {}) => {
    if (!text) return
    if (options.script) out.push(new MathRun({ text, script: options.script }))
    else if (options.plain) out.push(new MathRun({ text, normalText: true }))
    else out.push(new MathRun(text))
  }
  for (const node of nodes) {
    switch (node.kind) {
      case 'text':
        run(node.text, { plain: node.plain, script: node.script })
        break
      case 'group':
        out.push(...components(node.children))
        break
      case 'frac':
        out.push(new MathFraction({ numerator: nonEmpty(components(node.num)), denominator: nonEmpty(components(node.den)) }))
        break
      case 'sqrt':
        out.push(new MathRadical({ children: nonEmpty(components(node.body)), degree: node.degree ? components(node.degree) : undefined }))
        break
      case 'script': {
        const base = nonEmpty(components(node.base))
        if (node.sub && node.sup) out.push(new MathSubSuperScript({ children: base, subScript: nonEmpty(components(node.sub)), superScript: nonEmpty(components(node.sup)) }))
        else if (node.sup) out.push(new MathSuperScript({ children: base, superScript: nonEmpty(components(node.sup)) }))
        else if (node.sub) out.push(new MathSubScript({ children: base, subScript: nonEmpty(components(node.sub)) }))
        else out.push(...base)
        break
      }
      case 'bigop': {
        const limits = { subScript: node.sub ? components(node.sub) : undefined, superScript: node.sup ? components(node.sup) : undefined }
        // The operand is whatever follows in the sequence; Word accepts an empty operand, so we keep a placeholder run.
        if (node.op === 'sum') out.push(new MathSum({ children: [new MathRun('')], ...limits }))
        else if (node.op === 'int') out.push(new MathIntegral({ children: [new MathRun('')], ...limits }))
        else {
          const base: MathComponent[] = [new MathRun(node.symbol)]
          if (node.sub && node.sup) out.push(new MathSubSuperScript({ children: base, subScript: components(node.sub), superScript: components(node.sup) }))
          else if (node.sub) out.push(new MathSubScript({ children: base, subScript: components(node.sub) }))
          else if (node.sup) out.push(new MathSuperScript({ children: base, superScript: components(node.sup) }))
          else out.push(...base)
        }
        break
      }
      case 'func':
        out.push(new MathFunction({ name: [new MathRun(node.name)], children: nonEmpty(components(node.body)) }))
        break
      case 'limit':
        out.push(new MathLimitLower({ children: [new MathRun({ text: node.name, normalText: true })], limit: nonEmpty(components(node.lower)) }))
        break
      case 'brackets': {
        const body = nonEmpty(components(node.body))
        if (node.open === '(' && node.close === ')') out.push(new MathRoundBrackets({ children: body }))
        else if (node.open === '[' && node.close === ']') out.push(new MathSquareBrackets({ children: body }))
        else if (node.open === '{' && node.close === '}') out.push(new MathCurlyBrackets({ children: body }))
        else {
          run(node.open)
          out.push(...body)
          run(node.close)
        }
        break
      }
      case 'matrix': {
        // Word's matrix object is not exposed by the library; rows are laid out linearly with separators.
        run(node.open)
        node.rows.forEach((row, rowIndex) => {
          if (rowIndex > 0) run('; ')
          row.forEach((cell, cellIndex) => {
            if (cellIndex > 0) run('  ')
            out.push(...components(cell))
          })
        })
        run(node.close)
        break
      }
    }
  }
  return out
}

const nonEmpty = (list: MathComponent[]): MathComponent[] => (list.length ? list : [new MathRun('')])

export function parseLatex(latex: string): Node[] {
  return new Parser(tokenize(latex)).sequence(() => false)
}

/** OMML components for a LaTeX expression. Never throws: unknown input becomes plain text. */
export function latexToOmml(latex: string): MathComponent[] {
  try {
    const nodes = parseLatex(latex)
    const result = components(nodes)
    return result.length ? result : [new MathRun(latex)]
  } catch {
    return [new MathRun(latex)]
  }
}

/** Unicode text for a LaTeX expression (e.g. x_1^2 → x_1^2, \alpha \le \beta → α ≤ β). */
export function latexToUnicode(latex: string): string {
  try {
    return plainText(parseLatex(latex))
  } catch {
    return latex
  }
}
