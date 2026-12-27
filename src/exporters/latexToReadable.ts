import { normalizeLatexExpression } from '../parsers/mathNormalizer';

/**
 * Converts LaTeX / mhchem / inline-math markup into clean, human-readable
 * mathematical notation with NO raw LaTeX backslashes, KaTeX markup, HTML,
 * or MathML tags.
 *
 * Two output modes:
 * - `winAnsiSafe: false` (default): rich Unicode math symbols (α, β, ∫, ∑, √, ≤, ≥, →, ⇌, π, Ω, ...).
 * - `winAnsiSafe: true`: guaranteed WinAnsi/cp1252-safe glyphs for jsPDF built-in Helvetica/Courier
 *   so ordinary PDF viewers never display broken boxes or garbled glyphs.
 */

export interface ReadableMathOptions {
  winAnsiSafe?: boolean;
  multiline?: boolean;
}

const UNICODE_SYMBOLS: Record<string, string> = {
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
  sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…',
  quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ':': ' ', '!': '',
  ' ': ' ', '\\': ' ', '{': '{', '}': '}', '%': '%', '&': '  ', '$': '$',
  '_': '_', '#': '#',
};

const WINANSI_SYMBOLS: Record<string, string> = {
  alpha: 'alpha', beta: 'beta', gamma: 'gamma', delta: 'delta', epsilon: 'epsilon',
  varepsilon: 'epsilon', zeta: 'zeta', eta: 'eta', theta: 'theta', vartheta: 'theta',
  iota: 'iota', kappa: 'kappa', lambda: 'lambda', mu: 'µ', nu: 'nu', xi: 'xi',
  pi: 'pi', varpi: 'pi', rho: 'rho', varrho: 'rho', sigma: 'sigma', varsigma: 'sigma',
  tau: 'tau', upsilon: 'upsilon', phi: 'phi', varphi: 'phi', chi: 'chi', psi: 'psi',
  omega: 'omega',
  Gamma: 'Gamma', Delta: 'Delta', Theta: 'Theta', Lambda: 'Lambda', Xi: 'Xi',
  Pi: 'Pi', Sigma: 'Sigma', Upsilon: 'Upsilon', Phi: 'Phi', Psi: 'Psi', Omega: 'Omega',
  infty: 'inf', partial: 'd', nabla: 'grad', pm: '±', mp: '-/+', times: '×',
  cdot: '·', div: '÷', ast: '*', star: '*', circ: 'o', bullet: '•',
  le: '<=', leq: '<=', ge: '>=', geq: '>=', ne: '!=', neq: '!=',
  approx: '~=', equiv: '===', propto: 'propto', sim: '~', simeq: '~=', cong: '~=',
  doteq: '~=', ll: '<<', gg: '>>',
  implies: '=>', iff: '<=>', Longrightarrow: '=>', Longleftarrow: '<=',
  Longleftrightarrow: '<=>', Rightarrow: '=>', Leftarrow: '<=', Leftrightarrow: '<=>',
  to: '->', rightarrow: '->', leftarrow: '<-', leftrightarrow: '<->', mapsto: '|->',
  rightleftharpoons: '<=>', rightleftarrows: '<->', uparrow: '^', downarrow: 'v',
  in: ' in ', notin: ' not in ', ni: ' contains ', subset: ' subset ', supset: ' supset ',
  subseteq: ' <= ', supseteq: ' >= ', cup: ' U ', cap: ' n ', setminus: ' \\ ',
  land: ' AND ', lor: ' OR ', neg: 'NOT ', lnot: 'NOT ',
  forall: 'for all ', exists: 'exists ', nexists: 'not exists ', empty: '{}', varnothing: '{}',
  therefore: 'therefore ', because: 'because ', perp: 'perp', parallel: '||', angle: 'angle ',
  triangle: 'triangle ', deg: '°', degree: '°', prime: "'", hbar: 'h-bar', ell: 'l',
  Re: 'Re', Im: 'Im', aleph: 'aleph',
  sum: 'sum', prod: 'prod', coprod: 'coprod',
  int: 'integral', iint: 'double integral', iiint: 'triple integral', oint: 'contour integral',
  ldots: '…', cdots: '...', vdots: '...', ddots: '...', dots: '…',
  quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ':': ' ', '!': '',
  ' ': ' ', '\\': ' ', '{': '{', '}': '}', '%': '%', '&': '  ', '$': '$',
  '_': '_', '#': '#',
};

const BLACKBOARD_UNICODE: Record<string, string> = {
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼', F: '𝔽', H: 'ℍ',
};

const UNICODE_SUPER: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', 'n': 'ⁿ', 'i': 'ⁱ',
};

const UNICODE_SUB: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
};

const WINANSI_SUPER: Record<string, string> = {
  '1': '¹', '2': '²', '3': '³',
};

// Map common non-WinAnsi Unicode symbols to clean ASCII/WinAnsi equivalents
const UNICODE_TO_WINANSI_MAP: Record<string, string> = {
  'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ϵ': 'epsilon',
  'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'ϑ': 'theta', 'ι': 'iota', 'κ': 'kappa',
  'λ': 'lambda', 'μ': 'µ', 'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma',
  'ς': 'sigma', 'τ': 'tau', 'υ': 'upsilon', 'φ': 'phi', 'ϕ': 'phi', 'χ': 'chi',
  'ψ': 'psi', 'ω': 'omega',
  'Γ': 'Gamma', 'Δ': 'Delta', 'Θ': 'Theta', 'Λ': 'Lambda', 'Ξ': 'Xi', 'Π': 'Pi',
  'Σ': 'Sigma', 'Υ': 'Upsilon', 'Φ': 'Phi', 'Ψ': 'Psi', 'Ω': 'Omega',
  '∞': 'inf', '∂': 'd', '∇': 'grad', '∓': '-/+', '≈': '~=', '≡': '===',
  '≠': '!=', '≤': '<=', '≥': '>=', '∝': 'propto', '∼': '~', '≃': '~=', '≅': '~=',
  '≪': '<<', '≫': '>>',
  '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '⇐': '<=', '⇔': '<=>',
  '⇌': '<=>', '⇄': '<->', '↦': '|->', '↑': '^', '↓': 'v',
  '∑': 'sum', '∏': 'prod', '∫': 'integral', '∬': 'double integral', '∭': 'triple integral',
  '∮': 'contour integral', '√': 'sqrt',
  '∈': ' in ', '∉': ' not in ', '⊂': ' subset ', '⊆': ' <= ', '⊃': ' supset ', '⊇': ' >= ',
  '∪': ' U ', '∩': ' n ', '∅': '{}', '∀': 'for all ', '∃': 'exists ',
  '∧': ' AND ', '∨': ' OR ', '¬': 'NOT ', '∴': 'therefore ', '∵': 'because ',
  '⊥': 'perp', '∥': '||', '∠': 'angle ', '△': 'triangle ', '′': "'", '″': '"',
  '−': '-', '‐': '-', '‑': '-', '‒': '-', '―': '-',
  'ℝ': 'R', 'ℕ': 'N', 'ℤ': 'Z', 'ℚ': 'Q', 'ℂ': 'C',
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  '⁰': '^0', '⁴': '^4', '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9',
  '⁺': '+', '⁻': '-', 'ₙ': 'n', 'ᵢ': 'i', 'ⁿ': '^n', 'ⁱ': '^i',
  '⋯': '...', '⋮': '...', '⋱': '...',
  'ℏ': 'h-bar', 'ℓ': 'l',
  '\u00a0': ' ', '\u200b': '', '\u200c': '', '\u200d': '', '\ufeff': '',
  '✓': '[ok]', '✔': '[ok]', '✗': '[x]', '✘': '[x]', '⚠': '[!]', 'ℹ️': '[i]', 'ℹ': '[i]',
  '─': '-', '━': '-', '│': '|', '┃': '|', '┌': '+', '┐': '+', '└': '+', '┘': '+',
  '├': '+', '┤': '+', '┬': '+', '┴': '+', '┼': '+', '═': '=', '║': '|',
  '╔': '+', '╗': '+', '╚': '+', '╝': '+',
};

/**
 * Replaces characters outside jsPDF's WinAnsi (cp1252) built-in font encoding
 * so no broken glyph boxes or garbage bytes ever appear in generated PDFs.
 */
export function sanitizeForWinAnsi(input: string): string {
  if (!input) return '';
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch in UNICODE_TO_WINANSI_MAP) {
      out += UNICODE_TO_WINANSI_MAP[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    // Standard ASCII, tabs/newlines, Latin-1 (0xA0-0xFF), and WinAnsi punctuation
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      code === 0x2013 || // –
      code === 0x2014 || // —
      code === 0x2018 || // ‘
      code === 0x2019 || // ’
      code === 0x201c || // “
      code === 0x201d || // ”
      code === 0x2022 || // •
      code === 0x2026 || // …
      code === 0x20ac || // €
      code === 0x2122    // ™
    ) {
      out += ch;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // Skip surrogate pairs (e.g. emojis) cleanly rather than emitting junk
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) i += 1;
    } else {
      out += '?';
    }
  }
  return out;
}

/**
 * Strips any accidental KaTeX HTML/MathML wrapper markup while preserving text.
 */
function stripMarkupArtifacts(src: string): string {
  if (!src.includes('<')) return src;
  return src
    .replace(/<annotation[^>]*encoding="application\/x-tex"[^>]*>([\s\S]*?)<\/annotation>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function readBalanced(src: string, startIdx: number, open = '{', close = '}'): { content: string; end: number } | null {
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
      if (depth === 0) return { content: src.slice(startIdx + 1, i), end: i + 1 };
    }
  }
  return { content: src.slice(startIdx + 1), end: src.length };
}

function readArg(src: string, idx: number): { content: string; next: number } {
  let i = idx;
  while (i < src.length && /\s/.test(src[i])) i += 1;
  if (i >= src.length) return { content: '', next: i };
  if (src[i] === '{') {
    const grp = readBalanced(src, i, '{', '}');
    if (grp) return { content: grp.content, next: grp.end };
  }
  if (src[i] === '\\') {
    const m = src.slice(i + 1).match(/^([a-zA-Z]+|.)/);
    if (m) return { content: `\\${m[1]}`, next: i + 1 + m[1].length };
  }
  return { content: src[i], next: i + 1 };
}

function formatSuper(raw: string, winAnsiSafe: boolean): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (winAnsiSafe) {
    if (clean.length === 1 && clean in WINANSI_SUPER) return WINANSI_SUPER[clean];
    return clean.length === 1 ? `^${clean}` : `^(${clean})`;
  }
  if ([...clean].every((c) => c in UNICODE_SUPER)) {
    return [...clean].map((c) => UNICODE_SUPER[c]).join('');
  }
  return clean.length === 1 ? `^${clean}` : `^(${clean})`;
}

function formatSub(raw: string, winAnsiSafe: boolean): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (winAnsiSafe) {
    return clean.length === 1 ? `_${clean}` : `_(${clean})`;
  }
  if ([...clean].every((c) => c in UNICODE_SUB)) {
    return [...clean].map((c) => UNICODE_SUB[c]).join('');
  }
  return clean.length === 1 ? `_${clean}` : `_(${clean})`;
}

/**
 * Expands mhchem `\ce{...}` expressions into clean chemical notation.
 */
export function expandChemicalLatex(latex: string): string {
  return latex.replace(/\\ce\{([^{}]+(?:\{[^{}]*\}[^{}]*)*)\}/g, (_, inner: string) => {
    return inner
      .replace(/<=>|<->/g, ' \\rightleftharpoons ')
      .replace(/->/g, ' \\rightarrow ')
      .replace(/<-/g, ' \\leftarrow ')
      // Ion charges like Fe^{3+}, SO4^{2-}, Fe^3+, SO4^2-
      .replace(/\^\{?(\d*[+-])\}?/g, '^{$1}')
      // Element subscripts like H2O -> H_{2}O (skip after ^ or _)
      .replace(/([A-Za-z)\]])(\d+)/g, '$1_{$2}');
  });
}

function convertMatrixEnv(env: string, body: string, winAnsiSafe: boolean): string {
  const open = env === 'pmatrix' ? '(' : env === 'vmatrix' ? '|' : env === 'Vmatrix' ? '||' : env === 'matrix' ? '' : '[';
  const close = env === 'pmatrix' ? ')' : env === 'vmatrix' ? '|' : env === 'Vmatrix' ? '||' : env === 'matrix' ? '' : ']';
  const rows = body
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((row) =>
      row
        .split('&')
        .map((cell) => convertCore(cell.trim(), winAnsiSafe))
        .join(' ,  ')
    );
  if (rows.length === 0) return '';
  if (rows.length === 1) return `${open}${rows[0]}${close}`;
  return rows.map((r) => `${open} ${r} ${close}`).join('\n');
}

function isSimpleAtom(s: string): boolean {
  return /^[A-Za-z0-9α-ωΑ-Ωµ°²³]+$/.test(s.trim());
}

function convertCore(input: string, winAnsiSafe: boolean): string {
  const symbols = winAnsiSafe ? WINANSI_SYMBOLS : UNICODE_SYMBOLS;
  let src = input
    .replace(/\\left(?![a-zA-Z])\s*/g, '')
    .replace(/\\right(?![a-zA-Z])\s*/g, '')
    .replace(/\\displaystyle/g, '')
    .replace(/\\textstyle/g, '')
    .replace(/\\scriptstyle/g, '')
    .replace(/\\limits/g, '')
    .replace(/\\nolimits/g, '')
    .replace(/\\begin\{(aligned|align\*?|eqnarray\*?|gather\*?|split|cases)\}/g, '')
    .replace(/\\end\{(aligned|align\*?|eqnarray\*?|gather\*?|split|cases)\}/g, '')
    .trim();

  // Convert matrix environments first
  src = src.replace(
    /\\begin\{(bmatrix|pmatrix|vmatrix|Vmatrix|matrix)\}([\s\S]*?)\\end\{\1\}/g,
    (_, env: string, body: string) => convertMatrixEnv(env, body, winAnsiSafe)
  );

  let out = '';
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === '\\') {
      const m = src.slice(i + 1).match(/^([a-zA-Z]+|.)/);
      if (!m) {
        i += 1;
        continue;
      }
      const cmd = m[1];
      i += 1 + cmd.length;

      if (cmd === '\\') {
        out += '\n';
        continue;
      }

      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
        const numArg = readArg(src, i);
        const denArg = readArg(src, numArg.next);
        const n = convertCore(numArg.content, winAnsiSafe).trim();
        const d = convertCore(denArg.content, winAnsiSafe).trim();
        const nOut = isSimpleAtom(n) ? n : `(${n})`;
        const dOut = isSimpleAtom(d) ? d : `(${d})`;
        out += `${nOut}/${dOut}`;
        i = denArg.next;
        continue;
      }

      if (cmd === 'sqrt') {
        let next = i;
        while (next < src.length && /\s/.test(src[next])) next += 1;
        let degStr = '';
        if (src[next] === '[') {
          const degGrp = readBalanced(src, next, '[', ']');
          if (degGrp) {
            degStr = convertCore(degGrp.content, winAnsiSafe).trim();
            next = degGrp.end;
          }
        }
        const bodyArg = readArg(src, next);
        const b = convertCore(bodyArg.content, winAnsiSafe).trim();
        if (degStr) {
          out += winAnsiSafe ? `root(${degStr}, ${b})` : `${formatSuper(degStr, false)}√(${b})`;
        } else {
          out += winAnsiSafe ? `sqrt(${b})` : `√(${b})`;
        }
        i = bodyArg.next;
        continue;
      }

      if (cmd === 'text' || cmd === 'mathrm' || cmd === 'mathbf' || cmd === 'textbf' || cmd === 'textit' || cmd === 'mathit' || cmd === 'boldsymbol' || cmd === 'operatorname') {
        const arg = readArg(src, i);
        out += convertCore(arg.content, winAnsiSafe);
        i = arg.next;
        continue;
      }

      if (cmd === 'mathbb') {
        const arg = readArg(src, i);
        const key = arg.content.trim();
        out += !winAnsiSafe && key in BLACKBOARD_UNICODE ? BLACKBOARD_UNICODE[key] : convertCore(key, winAnsiSafe);
        i = arg.next;
        continue;
      }

      if (cmd === 'mathcal' || cmd === 'mathfrak') {
        const arg = readArg(src, i);
        out += convertCore(arg.content, winAnsiSafe);
        i = arg.next;
        continue;
      }

      if (cmd === 'vec' || cmd === 'hat' || cmd === 'bar' || cmd === 'tilde' || cmd === 'dot' || cmd === 'ddot' || cmd === 'overline' || cmd === 'underline') {
        const arg = readArg(src, i);
        const inner = convertCore(arg.content, winAnsiSafe).trim();
        if (winAnsiSafe) {
          out += cmd === 'vec' ? `${inner}->` : cmd === 'hat' ? `${inner}^` : cmd === 'bar' || cmd === 'overline' ? `bar(${inner})` : cmd === 'dot' ? `d(${inner})/dt` : cmd === 'ddot' ? `d²(${inner})/dt²` : inner;
        } else {
          const comb = cmd === 'vec' ? '\u20d7' : cmd === 'hat' ? '\u0302' : cmd === 'bar' || cmd === 'overline' ? '\u0304' : cmd === 'tilde' ? '\u0303' : cmd === 'dot' ? '\u0307' : cmd === 'ddot' ? '\u0308' : '\u0332';
          out += inner.length === 1 ? `${inner}${comb}` : `${cmd}(${inner})`;
        }
        i = arg.next;
        continue;
      }

      if (cmd === 'lim' || cmd === 'max' || cmd === 'min' || cmd === 'sup' || cmd === 'inf' || cmd === 'det' || cmd === 'log' || cmd === 'ln' || cmd === 'exp' || cmd === 'sin' || cmd === 'cos' || cmd === 'tan' || cmd === 'cot' || cmd === 'sec' || cmd === 'csc' || cmd === 'arcsin' || cmd === 'arccos' || cmd === 'arctan' || cmd === 'sinh' || cmd === 'cosh' || cmd === 'tanh') {
        out += cmd;
        continue;
      }

      if (cmd in symbols) {
        out += symbols[cmd];
        continue;
      }

      // Unknown styling commands -> ignore command token cleanly
      if (/^(big|Big|bigg|Bigg|bigint|hline|newline|phantom|kern|hspace|vspace|color|boxed|label|tag|nonumber|notag)$/i.test(cmd)) {
        if (src[i] === '{') {
          const arg = readBalanced(src, i, '{', '}');
          if (arg) {
            if (cmd === 'boxed') out += `[ ${convertCore(arg.content, winAnsiSafe)} ]`;
            i = arg.end;
          }
        }
        continue;
      }

      // Fallback: emit bare name without backslash so raw LaTeX never leaks
      out += cmd;
      continue;
    }

    if (ch === '^') {
      const arg = readArg(src, i + 1);
      out += formatSuper(convertCore(arg.content, winAnsiSafe), winAnsiSafe);
      i = arg.next;
      continue;
    }

    if (ch === '_') {
      const arg = readArg(src, i + 1);
      out += formatSub(convertCore(arg.content, winAnsiSafe), winAnsiSafe);
      i = arg.next;
      continue;
    }

    if (ch === '{') {
      const grp = readBalanced(src, i, '{', '}');
      if (grp) {
        out += convertCore(grp.content, winAnsiSafe);
        i = grp.end;
        continue;
      }
    }

    if (ch === '&') {
      out += '  ';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Main entry point: strips delimiters/HTML/MathML artifacts, normalizes LaTeX,
 * expands `\ce{...}`, and produces clean readable math notation.
 */
export function latexToReadableMath(rawLatex: string, options: ReadableMathOptions = {}): string {
  const winAnsiSafe = options.winAnsiSafe ?? false;
  if (!rawLatex) return '';

  let cleaned = stripMarkupArtifacts(rawLatex).trim();
  // Strip outer display/inline delimiters if present
  cleaned = cleaned
    .replace(/^\$\$([\s\S]*)\$\$$/, '$1')
    .replace(/^\$([^$]+)\$$/, '$1')
    .replace(/^\\\[([\s\S]*)\\\]$/, '$1')
    .replace(/^\\\(([\s\S]*)\\\)$/, '$1')
    .trim();

  const { latex } = normalizeLatexExpression(cleaned);
  const expanded = /\\ce\{/.test(latex) ? expandChemicalLatex(latex) : latex;
  let result = convertCore(expanded, winAnsiSafe);

  // Clean extra spaces around operators/punctuation while preserving intentional newlines
  result = result
    .split('\n')
    .map((line) => line.replace(/[ \t]{3,}/g, '  ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join(options.multiline === false ? ' ; ' : '\n');

  return winAnsiSafe ? sanitizeForWinAnsi(result) : result;
}

/**
 * Splits a raw string that may still contain inline/display LaTeX delimiters
 * (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) into alternating text and math segments.
 */
export function splitInlineMathSegments(text: string): Array<{ type: 'text' | 'math'; value: string }> {
  if (!text) return [];
  if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[') && !text.includes('\\ce{')) {
    return [{ type: 'text', value: text }];
  }

  const pattern = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\\ce\{[^{}]+\}|\$(?!\s)([^$\n]+?)(?<!\s)\$)/g;
  const out: Array<{ type: 'text' | 'math'; value: string }> = [];
  let last = 0;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const token = match[0];

    // Guard against currency values like "$5 and $10"
    if (token.startsWith('$') && !token.startsWith('$$')) {
      const inner = token.slice(1, -1);
      if (/^\d+(?:[.,]\d+)?\s*(?:and|or|to|per|USD|EUR|INR)?\b/i.test(inner) && !/[\\^_+=/*]/.test(inner)) {
        continue;
      }
    }

    if (start > last) {
      out.push({ type: 'text', value: text.slice(last, start) });
    }
    let expr = token;
    if (expr.startsWith('$$') && expr.endsWith('$$')) expr = expr.slice(2, -2);
    else if (expr.startsWith('\\[') && expr.endsWith('\\]')) expr = expr.slice(2, -2);
    else if (expr.startsWith('\\(') && expr.endsWith('\\)')) expr = expr.slice(2, -2);
    else if (expr.startsWith('$') && expr.endsWith('$')) expr = expr.slice(1, -1);

    out.push({ type: 'math', value: expr.trim() });
    last = start + token.length;
  }

  if (last < text.length) {
    out.push({ type: 'text', value: text.slice(last) });
  }
  return out.length > 0 ? out : [{ type: 'text', value: text }];
}
