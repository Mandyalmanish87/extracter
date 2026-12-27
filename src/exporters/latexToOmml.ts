import {
  Math as DocxMath,
  MathAngledBrackets,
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
  XmlComponent,
  type MathComponent,
} from 'docx';
import { normalizeLatexExpression } from '../parsers/mathNormalizer';
import { expandChemicalLatex } from './latexToReadable';

const GREEK_AND_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
  varrho: 'ρ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  infty: '∞', partial: '∂', nabla: '∇', pm: '±', mp: '∓', times: '×',
  cdot: '·', div: '÷', ast: '*', star: '⋆', circ: '∘', bullet: '•',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', propto: '∝', sim: '∼', simeq: '≃', cong: '≅',
  doteq: '≐', ll: '≪', gg: '≫',
  implies: '⇒', iff: '⇔', Longrightarrow: '⇒', Longleftarrow: '⇐',
  Longleftrightarrow: '⇔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', mapsto: '↦',
  rightleftharpoons: '⇌', rightleftarrows: '⇄', uparrow: '↑', downarrow: '↓',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃',
  subseteq: '⊆', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖',
  land: '∧', lor: '∨', neg: '¬', lnot: '¬',
  forall: '∀', exists: '∃', nexists: '∄', empty: '∅', varnothing: '∅',
  therefore: '∴', because: '∵', perp: '⊥', parallel: '∥', angle: '∠',
  triangle: '△', deg: '°', degree: '°', prime: '′', hbar: 'ℏ', ell: 'ℓ',
  Re: 'Re', Im: 'Im', aleph: 'ℵ',
  prod: '∏', coprod: '∐',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…',
  quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ':': ' ', '!': '',
  ' ': ' ', '\\': '  ', '{': '{', '}': '}', '%': '%', '&': '  ', '$': '$',
  '_': '_', '#': '#',
};

const BLACKBOARD_UNICODE: Record<string, string> = {
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼', F: '𝔽', H: 'ℍ',
};

const ACCENT_COMBINING: Record<string, string> = {
  vec: '\u20d7',
  hat: '\u0302',
  bar: '\u0304',
  overline: '\u0304',
  tilde: '\u0303',
  dot: '\u0307',
  ddot: '\u0308',
  underline: '\u0332',
};

const KNOWN_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'log', 'ln', 'exp', 'max', 'min', 'det', 'sup', 'inf',
]);

/**
 * Minimal OOXML `<m:m>` matrix builder so matrices render as genuinely editable
 * Word equations rather than stripped text lines.
 */
class OmmlElement extends XmlComponent {
  constructor(rootKey: string, children: XmlComponent[] = []) {
    super(rootKey);
    for (const child of children) {
      this.root.push(child);
    }
  }
}

class OmmlMatrix extends OmmlElement {
  constructor(rows: MathComponent[][][]) {
    super(
      'm:m',
      rows.map(
        (row) =>
          new OmmlElement(
            'm:mr',
            row.map((cell) => new OmmlElement('m:e', cell.length > 0 ? cell : [new MathRun(' ')]))
          )
      )
    );
  }
}

function ensureNonEmpty(nodes: MathComponent[]): MathComponent[] {
  return nodes.length > 0 ? nodes : [new MathRun(' ')];
}

function readBalancedGroup(src: string, startIdx: number, open = '{', close = '}'): { content: string; end: number } | null {
  if (src[startIdx] !== open) return null;
  let depth = 0;
  for (let i = startIdx; i < src.length; i++) {
    if (src[i] === '\\' && i + 1 < src.length) {
      i += 1;
      continue;
    }
    if (src[i] === open) depth += 1;
    else if (src[i] === close) {
      depth -= 1;
      if (depth === 0) {
        return { content: src.slice(startIdx + 1, i), end: i + 1 };
      }
    }
  }
  return { content: src.slice(startIdx + 1), end: src.length };
}

function readArgument(src: string, idx: number): { content: string; nextIdx: number } {
  let i = idx;
  while (i < src.length && /\s/.test(src[i])) i += 1;
  if (i >= src.length) return { content: '', nextIdx: i };
  if (src[i] === '{') {
    const grp = readBalancedGroup(src, i, '{', '}');
    if (grp) return { content: grp.content, nextIdx: grp.end };
  }
  if (src[i] === '\\') {
    const cmdMatch = src.slice(i + 1).match(/^([a-zA-Z]+|.)/);
    if (cmdMatch) {
      return { content: `\\${cmdMatch[1]}`, nextIdx: i + 1 + cmdMatch[1].length };
    }
  }
  return { content: src[i], nextIdx: i + 1 };
}

function parseScriptBounds(src: string, startIdx: number): { sub?: MathComponent[]; sup?: MathComponent[]; nextIdx: number } {
  let i = startIdx;
  let sub: MathComponent[] | undefined;
  let sup: MathComponent[] | undefined;

  for (let pass = 0; pass < 2; pass++) {
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (src[i] === '_') {
      const arg = readArgument(src, i + 1);
      sub = ensureNonEmpty(parseLatexToMathComponents(arg.content));
      i = arg.nextIdx;
    } else if (src[i] === '^') {
      const arg = readArgument(src, i + 1);
      sup = ensureNonEmpty(parseLatexToMathComponents(arg.content));
      i = arg.nextIdx;
    } else {
      break;
    }
  }

  return { sub, sup, nextIdx: i };
}

function attachScripts(base: MathComponent[], sub?: MathComponent[], sup?: MathComponent[]): MathComponent {
  const safeBase = ensureNonEmpty(base);
  if (sub && sup) {
    return new MathSubSuperScript({ children: safeBase, subScript: ensureNonEmpty(sub), superScript: ensureNonEmpty(sup) });
  }
  if (sub) {
    return new MathSubScript({ children: safeBase, subScript: ensureNonEmpty(sub) });
  }
  if (sup) {
    return new MathSuperScript({ children: safeBase, superScript: ensureNonEmpty(sup) });
  }
  return safeBase[0];
}

function parseMatrixEnvironment(env: string, body: string): MathComponent {
  const rowStrings = body
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean);

  const matrixRows: MathComponent[][][] = rowStrings.map((rowStr) =>
    rowStr.split('&').map((cell) => ensureNonEmpty(parseLatexToMathComponents(cell.trim())))
  );

  const matrixNode = new OmmlMatrix(matrixRows.length > 0 ? matrixRows : [[[new MathRun(' ')]]]) as unknown as MathComponent;

  if (env === 'bmatrix') return new MathSquareBrackets({ children: [matrixNode] });
  if (env === 'pmatrix') return new MathRoundBrackets({ children: [matrixNode] });
  if (env === 'Bmatrix') return new MathCurlyBrackets({ children: [matrixNode] });
  if (env === 'vmatrix') return new MathAngledBrackets({ children: [matrixNode] });
  return matrixNode;
}

export function parseLatexToMathComponents(rawLatex: string): MathComponent[] {
  const src = rawLatex
    .replace(/\\left(?![a-zA-Z])\s*/g, '')
    .replace(/\\right(?![a-zA-Z])\s*/g, '')
    .replace(/\\displaystyle/g, '')
    .replace(/\\textstyle/g, '')
    .replace(/\\limits/g, '')
    .replace(/\\nolimits/g, '')
    .replace(/\\begin\{(aligned|align\*?|eqnarray\*?|gather\*?|split|cases)\}/g, '')
    .replace(/\\end\{(aligned|align\*?|eqnarray\*?|gather\*?|split|cases)\}/g, '')
    .trim();

  const out: MathComponent[] = [];
  let textBuffer = '';

  const flushBuffer = () => {
    if (textBuffer.length > 0) {
      out.push(new MathRun(textBuffer));
      textBuffer = '';
    }
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    // Check for inline matrix environments: \begin{bmatrix}...\end{bmatrix}
    if (ch === '\\' && src.startsWith('\\begin{', i)) {
      const envMatch = src.slice(i).match(/^\\begin\{(bmatrix|pmatrix|Bmatrix|vmatrix|Vmatrix|matrix)\}/);
      if (envMatch) {
        flushBuffer();
        const env = envMatch[1];
        const closeToken = `\\end{${env}}`;
        const bodyStart = i + envMatch[0].length;
        const bodyEnd = src.indexOf(closeToken, bodyStart);
        if (bodyEnd !== -1) {
          const body = src.slice(bodyStart, bodyEnd);
          const matrixComp = parseMatrixEnvironment(env, body);
          const bounds = parseScriptBounds(src, bodyEnd + closeToken.length);
          out.push(bounds.sub || bounds.sup ? attachScripts([matrixComp], bounds.sub, bounds.sup) : matrixComp);
          i = bounds.nextIdx;
          continue;
        }
      }
    }

    if (/\s/.test(ch)) {
      if (textBuffer.length > 0 && !textBuffer.endsWith(' ')) {
        textBuffer += ' ';
      }
      i += 1;
      continue;
    }

    // Backslash command
    if (ch === '\\') {
      const match = src.slice(i + 1).match(/^([a-zA-Z]+|.)/);
      if (!match) {
        i += 1;
        continue;
      }
      const cmd = match[1];
      i += 1 + cmd.length;

      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
        flushBuffer();
        const num = readArgument(src, i);
        const den = readArgument(src, num.nextIdx);
        const frac = new MathFraction({
          numerator: ensureNonEmpty(parseLatexToMathComponents(num.content)),
          denominator: ensureNonEmpty(parseLatexToMathComponents(den.content)),
        });
        const bounds = parseScriptBounds(src, den.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([frac], bounds.sub, bounds.sup) : frac);
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'sqrt') {
        flushBuffer();
        let degree: MathComponent[] | undefined;
        let next = i;
        while (next < src.length && /\s/.test(src[next])) next += 1;
        if (src[next] === '[') {
          const degGrp = readBalancedGroup(src, next, '[', ']');
          if (degGrp) {
            degree = ensureNonEmpty(parseLatexToMathComponents(degGrp.content));
            next = degGrp.end;
          }
        }
        const body = readArgument(src, next);
        const rad = new MathRadical({
          children: ensureNonEmpty(parseLatexToMathComponents(body.content)),
          degree,
        });
        const bounds = parseScriptBounds(src, body.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([rad], bounds.sub, bounds.sup) : rad);
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'sum') {
        flushBuffer();
        const bounds = parseScriptBounds(src, i);
        out.push(
          new MathSum({
            children: [],
            subScript: bounds.sub,
            superScript: bounds.sup,
          })
        );
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'int' || cmd === 'iint' || cmd === 'iiint' || cmd === 'oint') {
        flushBuffer();
        const bounds = parseScriptBounds(src, i);
        out.push(
          new MathIntegral({
            children: [],
            subScript: bounds.sub,
            superScript: bounds.sup,
          })
        );
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'lim') {
        flushBuffer();
        const bounds = parseScriptBounds(src, i);
        if (bounds.sub) {
          out.push(
            new MathLimitLower({
              children: [new MathRun('lim')],
              limit: bounds.sub,
            })
          );
        } else {
          out.push(new MathRun('lim'));
        }
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'text' || cmd === 'mathrm' || cmd === 'mathbf' || cmd === 'textbf' || cmd === 'textit' || cmd === 'mathit' || cmd === 'boldsymbol' || cmd === 'operatorname') {
        flushBuffer();
        const arg = readArgument(src, i);
        const run = new MathRun(arg.content || ' ');
        const bounds = parseScriptBounds(src, arg.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([run], bounds.sub, bounds.sup) : run);
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'mathbb') {
        flushBuffer();
        const arg = readArgument(src, i);
        const key = arg.content.trim();
        const mapped = key in BLACKBOARD_UNICODE ? BLACKBOARD_UNICODE[key] : key;
        const run = new MathRun(mapped);
        const bounds = parseScriptBounds(src, arg.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([run], bounds.sub, bounds.sup) : run);
        i = bounds.nextIdx;
        continue;
      }

      if (cmd === 'mathcal' || cmd === 'mathfrak') {
        flushBuffer();
        const arg = readArgument(src, i);
        const run = new MathRun(arg.content || ' ');
        const bounds = parseScriptBounds(src, arg.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([run], bounds.sub, bounds.sup) : run);
        i = bounds.nextIdx;
        continue;
      }

      if (cmd in ACCENT_COMBINING) {
        flushBuffer();
        const arg = readArgument(src, i);
        const inner = arg.content.trim();
        const accented = inner.length === 1 ? `${inner}${ACCENT_COMBINING[cmd]}` : `${inner}`;
        const run = new MathRun(accented);
        const bounds = parseScriptBounds(src, arg.nextIdx);
        out.push(bounds.sub || bounds.sup ? attachScripts([run], bounds.sub, bounds.sup) : run);
        i = bounds.nextIdx;
        continue;
      }

      if (KNOWN_FUNCTIONS.has(cmd)) {
        flushBuffer();
        const bounds = parseScriptBounds(src, i);
        const nameNode = bounds.sub || bounds.sup ? attachScripts([new MathRun(cmd)], bounds.sub, bounds.sup) : new MathRun(cmd);
        let next = bounds.nextIdx;
        while (next < src.length && /\s/.test(src[next])) next += 1;
        if (next < src.length && src[next] === '(') {
          const parenGrp = readBalancedGroup(src, next, '(', ')');
          if (parenGrp) {
            out.push(
              new MathFunction({
                name: [nameNode],
                children: [
                  new MathRoundBrackets({
                    children: ensureNonEmpty(parseLatexToMathComponents(parenGrp.content)),
                  }),
                ],
              })
            );
            i = parenGrp.end;
            continue;
          }
        }
        if (next < src.length && src[next] === '{') {
          const fnArg = readArgument(src, next);
          out.push(
            new MathFunction({
              name: [nameNode],
              children: ensureNonEmpty(parseLatexToMathComponents(fnArg.content)),
            })
          );
          i = fnArg.nextIdx;
        } else {
          out.push(nameNode);
          out.push(new MathRun(' '));
          i = next;
        }
        continue;
      }

      if (cmd in GREEK_AND_SYMBOLS) {
        flushBuffer();
        const sym = GREEK_AND_SYMBOLS[cmd];
        const run = new MathRun(sym);
        const bounds = parseScriptBounds(src, i);
        out.push(bounds.sub || bounds.sup ? attachScripts([run], bounds.sub, bounds.sup) : run);
        i = bounds.nextIdx;
        continue;
      }

      // Styling commands with no visual symbol: skip cleanly
      if (/^(big|Big|bigg|Bigg|bigint|hline|newline|phantom|kern|hspace|vspace|color|label|tag|nonumber|notag)$/i.test(cmd)) {
        if (src[i] === '{') {
          const arg = readBalancedGroup(src, i, '{', '}');
          if (arg) i = arg.end;
        }
        continue;
      }

      if (cmd === 'boxed') {
        flushBuffer();
        const arg = readArgument(src, i);
        out.push(new MathSquareBrackets({ children: ensureNonEmpty(parseLatexToMathComponents(arg.content)) }));
        i = arg.nextIdx;
        continue;
      }

      // Unknown LaTeX command -> emit clean identifier without backslash
      textBuffer += cmd;
      continue;
    }

    // Grouped expressions: { ... }, ( ... ), [ ... ]
    if (ch === '{') {
      flushBuffer();
      const grp = readBalancedGroup(src, i, '{', '}');
      if (grp) {
        const inner = ensureNonEmpty(parseLatexToMathComponents(grp.content));
        const bounds = parseScriptBounds(src, grp.end);
        if (bounds.sub || bounds.sup) {
          out.push(attachScripts(inner, bounds.sub, bounds.sup));
        } else {
          out.push(...inner);
        }
        i = bounds.nextIdx;
        continue;
      }
    }

    if (ch === '(') {
      flushBuffer();
      const grp = readBalancedGroup(src, i, '(', ')');
      if (grp) {
        const node = new MathRoundBrackets({ children: ensureNonEmpty(parseLatexToMathComponents(grp.content)) });
        const bounds = parseScriptBounds(src, grp.end);
        out.push(bounds.sub || bounds.sup ? attachScripts([node], bounds.sub, bounds.sup) : node);
        i = bounds.nextIdx;
        continue;
      }
    }

    if (ch === '[') {
      flushBuffer();
      const grp = readBalancedGroup(src, i, '[', ']');
      if (grp) {
        const node = new MathSquareBrackets({ children: ensureNonEmpty(parseLatexToMathComponents(grp.content)) });
        const bounds = parseScriptBounds(src, grp.end);
        out.push(bounds.sub || bounds.sup ? attachScripts([node], bounds.sub, bounds.sup) : node);
        i = bounds.nextIdx;
        continue;
      }
    }

    // Plain single token with optional _ / ^ scripts
    const lookahead = src[i + 1];
    if (lookahead === '_' || lookahead === '^') {
      flushBuffer();
      const run = new MathRun(ch);
      const bounds = parseScriptBounds(src, i + 1);
      out.push(attachScripts([run], bounds.sub, bounds.sup));
      i = bounds.nextIdx;
      continue;
    }

    textBuffer += ch;
    i += 1;
  }

  flushBuffer();
  return out.length > 0 ? out : [new MathRun(rawLatex || ' ')];
}

/**
 * Converts a LaTeX or mhchem equation string into a genuinely editable native
 * Word OMML (`<m:oMath>`) node using `docx`'s math builders.
 */
export function latexToOmmlMath(rawLatex: string): DocxMath {
  const { latex } = normalizeLatexExpression(
    rawLatex
      .replace(/^\$\$([\s\S]*)\$\$$/, '$1')
      .replace(/^\$([^$]+)\$$/, '$1')
      .replace(/^\\\[([\s\S]*)\\\]$/, '$1')
      .replace(/^\\\(([\s\S]*)\\\)$/, '$1')
      .trim()
  );
  const expanded = /\\ce\{/.test(latex) ? expandChemicalLatex(latex) : latex;
  return new DocxMath({
    children: parseLatexToMathComponents(expanded),
  });
}
