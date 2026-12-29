(function () {
/**
 * OpenFormValidator - server-side re-check of a submission.
 * Applies the renderer's rules to untrusted answers without a browser: the schema is normalised
 * like OpenFormRenderer does, hidden fields are cleared to a fixed point, formulas recomputed,
 * and every check of the renderer's validate() runs, plus the type/option/shape checks the
 * renderer's widgets make unnecessary in the browser. Pure and synchronous: it never touches
 * window/document and has no dependencies.
 *
 * The rule, formula and normalisation logic is COPIED from src/renderer.js (each script ships
 * standalone); tests/shared/*-parity.test.js and tests/validator/conformance.test.js keep the
 * copies in step.
 *
 * Developed by Henrique Silva (contact@hfps.dev)
 * Website: https://hfps.dev
 * License: Apache-2.0
 */

const INPUT_TYPES = ['text', 'textarea', 'number', 'date', 'boolean', 'dropdown', 'radio', 'checkbox', 'signature', 'file', 'repeater', 'matrix'];
const OPTION_TYPES = ['dropdown', 'radio', 'checkbox', 'matrix'];

// Realm-agnostic (JSON parsed in another vm context still counts)
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v) &&
  Object.prototype.toString.call(v) === '[object Object]';
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
/** Deepest nesting accepted in a submitted value (the value itself is level 1). */
const MAX_VALUE_DEPTH = 32;
const TOO_DEEP = {};
/**
 * Deep copy of an untrusted (JSON) value, like deepClone, but safe against hostile nesting: returns TOO_DEEP instead of recursing past MAX_VALUE_DEPTH levels.
 */
const cloneUntrusted = (value, depth = 1) => {
  if (!value || typeof value !== 'object') return value;
  if (depth > MAX_VALUE_DEPTH) return TOO_DEEP;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      const copy = cloneUntrusted(item, depth + 1);
      if (copy === TOO_DEEP) return TOO_DEEP;
      out.push(copy);
    }
    return out;
  }
  const out = {};
  for (const key of Object.keys(value)) {
    const copy = cloneUntrusted(value[key], depth + 1);
    if (copy === TOO_DEEP) return TOO_DEEP;
    out[key] = copy;
  }
  return out;
};
const eachColumnField = (rows, fn) => (rows || []).forEach(row => ((row && row.columns) || []).forEach(col => {
  if (col && col.field) fn(col.field);
}));

class OpenFormValidator {
  static VERSION = '1.8.0';

  /** Schema format version this build understands (same as OpenFormRenderer.SCHEMA_VERSION). */
  static SCHEMA_VERSION = 2;
  /** Cap on every rule/formula relaxation loop (same as OpenFormRenderer.MAX_RULE_PASSES). */
  static MAX_RULE_PASSES = 10;
  /** Field types known to this build (same as OpenFormRenderer.FIELD_TYPES). */
  static FIELD_TYPES = ['header', 'paragraph', 'text', 'textarea', 'number', 'date', 'boolean', 'dropdown', 'radio', 'checkbox', 'signature', 'file', 'repeater', 'matrix'];
  /** Every `type` an error can carry. The host localises from it. */
  static ERROR_TYPES = ['required', 'pattern', 'crossField', 'invalidType', 'invalidOption', 'itemCount', 'mask'];

  /**
   * Re-checks a submission with the renderer's rules.
   *
   * @param {Object} schema The form schema (any supported version; normalised like the renderer does, never mutated).
   * @param {*} answers Untrusted submitted answers. Anything that is not a plain object counts as {}.
   * @param {Object} [options]
   * @param {Object<string, Array<{value: *}>>} [options.apiOptions] Options the host already resolved
   *   for `optionsType: 'api'` fields, by field key (sub-field key inside a repeater). Without it,
   *   values of api fields are only type-checked.
   * @throws {TypeError} When `schema` is not an object with a non-empty `pages` array (or legacy `rows`).
   * @returns {{ valid: boolean, errors: Array<Object>, answers: Object }} `errors` holds
   *   `{ key, type, pageIndex }` (+ `itemIndex`/`subKey` in a repeater item, `rowKey` for a matrix row);
   *   `answers` is what the renderer's getAnswers() returns for the settled answers.
   */
  static validateSubmission(schema, answers, options) {
    // A missing or broken schema is a programmer error: throwing beats accepting everything
    // against a default empty form (fail closed).
    if (!isPlainObject(schema) || !((Array.isArray(schema.pages) && schema.pages.length > 0) || (!schema.pages && Array.isArray(schema.rows)))) {
      throw new TypeError('OpenFormValidator.validateSubmission: schema must be an object with a non-empty `pages` array (or legacy `rows`)');
    }
    const run = new ValidationRun(OpenFormValidator.normalizeSchema(schema), answers, options || {});
    const errors = run.validate();
    return { valid: errors.length === 0, errors, answers: run.getAnswers() };
  }

  /** Deep copy for schema/answer data (arrays and plain objects copied, own enumerable keys only). */
  static deepClone(value) {
    if (Array.isArray(value)) return value.map(item => OpenFormValidator.deepClone(item));
    if (value instanceof Date) return new Date(value.getTime());
    if (value && typeof value === 'object') {
      const copy = {};
      Object.keys(value).forEach(key => {
        copy[key] = OpenFormValidator.deepClone(value[key]);
      });
      return copy;
    }
    return value;
  }

  /**
   * Answers of `number` fields are stored as JS numbers; an empty input is `null`. A value
   * that isn't numeric (e.g. a mask that keeps literal characters) is kept as typed.
   * Copy of OpenFormRenderer._toNumberAnswer.
   */
  static toNumberAnswer(value) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') return isFinite(value) ? value : null;
    const str = String(value).trim();
    if (str === '') return null;
    const num = Number(str);
    return isFinite(num) ? num : value;
  }

  /**
   * Returns a normalised deep copy of `schema`, exactly like OpenFormRenderer#normalizeSchema
   * (migrations from the declared schemaVersion, then defaults). The input is not mutated.
   * NOTE: copy of the renderer's normalizeSchema/_migrateLegacyShapes/_applySchemaDefaults
   * (tests/shared/normalize-schema-parity.test.js compares the three implementations).
   */
  static normalizeSchema(schema) {
    schema = schema ? OpenFormValidator.deepClone(schema) : null;
    if (!schema || typeof schema !== 'object') {
      schema = { formTitle: 'Untitled Form', formDescription: '', pages: [] };
    }

    const current = OpenFormValidator.SCHEMA_VERSION;
    const declared = schema.schemaVersion;
    const version = Number.isInteger(declared) && declared >= 1 ? declared : 1;

    if (version > current) {
      OpenFormValidator._applySchemaDefaults(schema);
      return schema;
    }

    const migrations = [
      { from: 1, to: 2, name: 'legacy-shapes', run: (s) => OpenFormValidator._migrateLegacyShapes(s) }
    ];
    migrations.forEach(step => {
      if (step.from >= version) {
        schema = step.run(schema) || schema;
        schema.schemaVersion = step.to;
      }
    });
    OpenFormValidator._applySchemaDefaults(schema);
    schema.schemaVersion = current;
    return schema;
  }

  /** Migration 1 -> 2 (copy of OpenFormRenderer#_migrateLegacyShapes). */
  static _migrateLegacyShapes(schema) {
    const visibilityToRule = (cond) => ({
      targetProperty: "visibility",
      andGroups: [
        {
          conditions: [
            {
              dependentFieldKey: cond.dependentFieldKey,
              operator: cond.operator,
              equalsValue: cond.equalsValue
            }
          ]
        }
      ]
    });

    if (!schema.pages && schema.rows) {
      schema.pages = [{ pageId: "page-default", rows: schema.rows }];
      delete schema.rows;
    }
    if (!Array.isArray(schema.pages)) return schema;

    const migrateField = (field) => {
      if (!field) return;
      if (field.visibilityCondition) {
        if (!Array.isArray(field.conditionalRules)) field.conditionalRules = [];
        field.conditionalRules.push(visibilityToRule(field.visibilityCondition));
        delete field.visibilityCondition;
      }
      if (field.type === 'repeater') {
        if (field.fields && !field.rows) {
          field.rows = field.fields.map(subField => ({
            rowId: `r-sub-${Math.random().toString(36).substr(2, 9)}`,
            columns: [{ width: 12, field: subField }]
          }));
          delete field.fields;
        }
        (field.rows || []).forEach(r => (r.columns || []).forEach(c => migrateField(c.field)));
      }
    };

    schema.pages.forEach(page => {
      if (!page) return;
      if (page.rows && (!page.sections || page.sections.length === 0)) {
        page.sections = [{ title: "", conditionalRules: [], rows: page.rows }];
        delete page.rows;
      }
      (Array.isArray(page.sections) ? page.sections : []).forEach(section => {
        if (!section) return;
        if (section.visibilityCondition) {
          if (!Array.isArray(section.conditionalRules)) section.conditionalRules = [];
          section.conditionalRules.push(visibilityToRule(section.visibilityCondition));
          delete section.visibilityCondition;
        }
        (Array.isArray(section.rows) ? section.rows : []).forEach(row => {
          (row && Array.isArray(row.columns) ? row.columns : []).forEach(col => migrateField(col && col.field));
        });
      });
    });
    return schema;
  }

  /** Fills in what a current-version schema may omit (copy of OpenFormRenderer#_applySchemaDefaults). */
  static _applySchemaDefaults(schema) {
    if (!schema.pages || !Array.isArray(schema.pages) || schema.pages.length === 0) {
      schema.pages = [
        {
          pageId: "page-default",
          title: `Page 1`,
          sections: []
        }
      ];
    }

    const defaultField = (field) => {
      if (!field) return;
      if (!Array.isArray(field.conditionalRules)) field.conditionalRules = [];
      if (field.type === 'repeater') {
        if (!field.rows) field.rows = [];
        field.rows.forEach(r => {
          if (!r.columns) r.columns = [];
          r.columns.forEach(c => defaultField(c.field));
        });
      }
    };

    schema.pages.forEach((page, index) => {
      if (!page.pageId) page.pageId = `page-${Math.random().toString(36).substr(2, 9)}`;
      if (!page.title) page.title = `Page ${index + 1}`;
      if (!Array.isArray(page.conditionalRules)) page.conditionalRules = [];

      if (!Array.isArray(page.sections)) {
        page.sections = [
          {
            sectionId: `sec-${Math.random().toString(36).substr(2, 9)}`,
            title: "",
            conditionalRules: [],
            rows: []
          }
        ];
      }

      page.sections.forEach(section => {
        if (!section.sectionId) section.sectionId = `sec-${Math.random().toString(36).substr(2, 9)}`;
        if (section.title === undefined) section.title = "";
        if (!Array.isArray(section.conditionalRules)) section.conditionalRules = [];
        if (!Array.isArray(section.rows)) section.rows = [];

        section.rows.forEach(row => {
          if (!row.columns) row.columns = [];
          row.columns.forEach(col => defaultField(col.field));
        });
      });
    });
  }

  /**
   * Mask walker (copy of OpenFormRenderer._walkMask): `9` digit, `a` any letter, `*` letter or
   * digit; any other mask character is a literal, kept when `keepLiterals`.
   */
  static _walkMask(value, maskPattern, keepLiterals) {
    const chars = Array.from(String(value).normalize('NFC'));
    const mask = Array.from(maskPattern);
    const matchers = {
      '9': (c) => /\d/.test(c),
      'a': (c) => /\p{L}/u.test(c),
      '*': (c) => /[\p{L}\d]/u.test(c)
    };

    let out = '';
    let maskIndex = 0;
    let valIndex = 0;
    while (maskIndex < mask.length && valIndex < chars.length) {
      const maskChar = mask[maskIndex];
      const valChar = chars[valIndex];
      if (matchers[maskChar]) {
        if (matchers[maskChar](valChar)) {
          out += valChar;
          maskIndex++;
        }
        valIndex++;
      } else {
        if (keepLiterals) out += maskChar;
        maskIndex++;
        if (valChar === maskChar) valIndex++;
      }
    }
    return out;
  }

  /** Copy of OpenFormRenderer#applyMask. */
  static applyMask(value, maskPattern) {
    if (!value) return '';
    if (!maskPattern) return value;
    return OpenFormValidator._walkMask(value, maskPattern, true);
  }

  /** Copy of OpenFormRenderer#getCleanValue. */
  static getCleanValue(value, maskPattern) {
    if (!value) return '';
    if (!maskPattern) return value;
    return OpenFormValidator._walkMask(value, maskPattern, false);
  }

  /**
   * The value the renderer stores when `value` is typed into a masked text/number field
   * (OpenFormRenderer#_readMaskedInput, then _toNumberAnswer for `number`). A submitted value is
   * valid for the mask when this returns it unchanged.
   */
  static maskedValue(field, value) {
    if (!field || !field.mask || !['text', 'number'].includes(field.type)) return value;
    if (value === null || value === undefined || value === '') return value;
    const formatted = OpenFormValidator.applyMask(String(value), field.mask);
    const stored = field.maskCleanValue !== false ? OpenFormValidator.getCleanValue(formatted, field.mask) : formatted;
    return field.type === 'number' ? OpenFormValidator.toNumberAnswer(stored) : stored;
  }

  /** Copy of OpenFormRenderer#hasFileAnswer. */
  static hasFileAnswer(val, multiple = false) {
    if (multiple) return Array.isArray(val) && val.some(file => OpenFormValidator.hasFileAnswer(file));
    if (val && typeof val === 'object') return !!(val.name || val.content);
    return typeof val === 'string' && val.trim() !== '';
  }

  /** Copy of OpenFormRenderer#hasSignatureAnswer. */
  static hasSignatureAnswer(val) {
    return typeof val === 'string' && val.trim() !== '';
  }

  /**
   * CSP-safe evaluator for `formulaExpression` and legacy `crossFieldRules[].expression`.
   * Copy of OpenFormRenderer#_evaluateExpression (tokenizer + recursive-descent parser; no eval,
   * no Function, no property access other than the six whitelisted Math functions).
   *
   * @param {string} source Expression with `{field}` placeholders already substituted.
   * @throws {SyntaxError|TypeError} On invalid syntax or a call to a non-function.
   */
  static evaluateExpression(source) {
    const MATH_FNS = {
      min: Math.min, max: Math.max, round: Math.round,
      abs: Math.abs, floor: Math.floor, ceil: Math.ceil
    };
    const fail = (msg) => { throw new SyntaxError(`Invalid expression: ${msg}`); };

    const src = `(${source})`;
    const PUNCT = [
      '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
      '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '**', '<<', '>>', '++', '--',
      '+=', '-=', '*=', '/=', '%=', '&=', '|=',
      '+', '-', '*', '/', '%', '(', ')', ',', '?', ':', '<', '>', '=', '!', '&', '|', '.'
    ];
    const isDigit = (c) => c >= '0' && c <= '9';
    const isIdStart = (c) => /[A-Za-z_$\\]/.test(c);
    const isIdPart = (c) => /[A-Za-z0-9_$]/.test(c);
    const tokens = [];
    let i = 0;

    while (i < src.length) {
      const c = src[i];
      const next = src[i + 1] || '';
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && next === '*') {
        const end = src.indexOf('*/', i + 2);
        if (end < 0) fail('unterminated comment');
        i = end + 2;
        continue;
      }
      if (c === '/' && next === '/') {
        while (i < src.length && !/[\n\r\u2028\u2029]/.test(src[i])) i++;
        continue;
      }
      if (isDigit(c) || (c === '.' && isDigit(next))) {
        const start = i;
        let value;
        if (c === '0' && isDigit(next)) {
          while (isDigit(src[i] || '')) i++;
          const digits = src.slice(start, i);
          if (/^[0-7]+$/.test(digits)) {
            value = parseInt(digits, 8);
          } else {
            if (src[i] === '.') { i++; while (isDigit(src[i] || '')) i++; }
            value = Number(src.slice(start, i));
          }
        } else {
          while (isDigit(src[i] || '')) i++;
          if (src[i] === '.') { i++; while (isDigit(src[i] || '')) i++; }
          value = Number(src.slice(start, i));
        }
        if (i < src.length && (isDigit(src[i]) || isIdStart(src[i]))) fail('identifier directly after number');
        tokens.push({ t: 'num', v: value });
        continue;
      }
      if (isIdStart(c)) {
        if (c === '\\') fail('escape sequence');
        const start = i;
        while (i < src.length && isIdPart(src[i])) i++;
        if (src[i] === '\\') fail('escape sequence');
        tokens.push({ t: 'id', v: src.slice(start, i) });
        continue;
      }
      if (c === '?' && next === '.' && !isDigit(src[i + 2] || '')) {
        tokens.push({ t: 'op', v: '?.' });
        i += 2;
        continue;
      }
      const op = PUNCT.find(candidate => src.startsWith(candidate, i));
      if (!op) fail(`unexpected character "${c}"`);
      tokens.push({ t: 'op', v: op });
      i += op.length;
    }

    let p = 0;
    const isOp = (v, k = 0) => { const tk = tokens[p + k]; return !!tk && tk.t === 'op' && tk.v === v; };
    const take = (v) => { if (!isOp(v)) fail(`expected "${v}"`); p++; };
    const isUnary = () => isOp('-') || isOp('+') || isOp('!');
    const BINARY_LEVELS = [
      ['||'], ['&&'], ['|'], ['&'],
      ['==', '!=', '===', '!=='],
      ['<', '>', '<=', '>='],
      ['<<', '>>', '>>>'],
      ['+', '-'],
      ['*', '/', '%']
    ];
    const BITWISE_OR_LEVEL = 2;

    const parseExpression = () => {
      let node = parseConditional();
      while (isOp(',')) { p++; node = { k: 'seq', a: node, b: parseConditional() }; }
      return node;
    };
    const parseConditional = () => {
      const test = parseShortCircuit();
      if (!isOp('?')) return test;
      p++;
      const yes = parseConditional();
      take(':');
      return { k: 'cond', test, yes, no: parseConditional() };
    };
    const parseShortCircuit = () => {
      let node = parseBinary(0);
      if (isOp('??')) {
        if (node.k === 'logic' && !node.paren) fail('cannot mix ?? with && or ||');
        while (isOp('??')) { p++; node = { k: 'coalesce', a: node, b: parseBinary(BITWISE_OR_LEVEL) }; }
      }
      return node;
    };
    const parseBinary = (level) => {
      if (level === BINARY_LEVELS.length) return parseExponent();
      let node = parseBinary(level + 1);
      for (;;) {
        const tk = tokens[p];
        if (!tk || tk.t !== 'op' || !BINARY_LEVELS[level].includes(tk.v)) return node;
        p++;
        const kind = (tk.v === '&&' || tk.v === '||') ? 'logic' : 'bin';
        node = { k: kind, op: tk.v, a: node, b: parseBinary(level + 1) };
      }
    };
    const parseExponent = () => {
      if (isUnary()) {
        const node = parseUnary();
        if (isOp('**')) fail('unary operator before **');
        return node;
      }
      const base = parsePostfix();
      if (!isOp('**')) return base;
      p++;
      return { k: 'bin', op: '**', a: base, b: parseExponent() };
    };
    const parseUnary = () => {
      const op = tokens[p++].v;
      return { k: 'unary', op, a: isUnary() ? parseUnary() : parsePostfix() };
    };
    const parsePostfix = () => {
      let node = parsePrimary();
      let optionalChain = false;
      for (;;) {
        let optional = false;
        if (isOp('?.')) { p++; optional = optionalChain = true; }
        else if (isOp('.')) {
          p++;
          if (!tokens[p] || tokens[p].t !== 'id') fail('expected a name after "."');
        }
        const tk = tokens[p];
        if (tk && tk.t === 'id') {
          p++;
          node = { k: 'member', obj: node, optional };
          continue;
        }
        if (isOp('(')) { p++; }
        else if (optional) fail('unexpected token after "?."');
        else return optionalChain ? { k: 'chain', a: node } : node;
        const args = [];
        while (!isOp(')')) {
          if (isOp('...')) fail('spread is not supported');
          args.push(parseConditional());
          if (!isOp(',')) break;
          p++;
        }
        take(')');
        node = { k: 'call', callee: node, args, optional };
      }
    };
    const parsePrimary = () => {
      const tk = tokens[p];
      if (!tk) fail('unexpected end of expression');
      if (tk.t === 'num') { p++; return { k: 'val', v: tk.v }; }
      if (tk.t === 'op' && tk.v === '(') {
        p++;
        if (isOp(')')) fail('empty parentheses');
        const inner = parseExpression();
        take(')');
        return { ...inner, paren: true };
      }
      const member = tokens[p + 2];
      if (tk.t === 'id' && tk.v === 'Math' && isOp('.', 1) && member && member.t === 'id') {
        p += 3;
        const fn = Object.prototype.hasOwnProperty.call(MATH_FNS, member.v) ? MATH_FNS[member.v] : undefined;
        return { k: 'val', v: fn };
      }
      fail(`unexpected token "${tk.v}"`);
    };

    const ast = parseExpression();
    if (p !== tokens.length) fail(`unexpected token "${tokens[p].v}"`);

    const allowedFns = Object.values(MATH_FNS);
    const SHORT_CIRCUIT = {};
    const BINARY = {
      '|': (a, b) => a | b, '&': (a, b) => a & b,
      '==': (a, b) => a == b, '!=': (a, b) => a != b, // eslint-disable-line eqeqeq
      '===': (a, b) => a === b, '!==': (a, b) => a !== b,
      '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b,
      '<<': (a, b) => a << b, '>>': (a, b) => a >> b, '>>>': (a, b) => a >>> b,
      '+': (a, b) => a + b, '-': (a, b) => a - b,
      '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '**': (a, b) => a ** b
    };
    const evaluate = (n) => {
      switch (n.k) {
        case 'val': return n.v;
        case 'seq': evaluate(n.a); return evaluate(n.b);
        case 'cond': return evaluate(n.test) ? evaluate(n.yes) : evaluate(n.no);
        case 'logic': {
          const a = evaluate(n.a);
          if (n.op === '&&') return a ? evaluate(n.b) : a;
          return a ? a : evaluate(n.b);
        }
        case 'coalesce': {
          const a = evaluate(n.a);
          return (a !== null && a !== undefined) ? a : evaluate(n.b);
        }
        case 'unary': {
          const a = evaluate(n.a);
          if (n.op === '-') return -a;
          if (n.op === '+') return +a;
          return !a;
        }
        case 'chain': {
          const v = evaluate(n.a);
          return v === SHORT_CIRCUIT ? undefined : v;
        }
        case 'member': {
          const obj = evaluate(n.obj);
          if (obj === SHORT_CIRCUIT) return SHORT_CIRCUIT;
          if (obj === null || obj === undefined) {
            if (n.optional) return SHORT_CIRCUIT;
            throw new TypeError('Invalid expression: cannot read a property of undefined');
          }
          return undefined;
        }
        case 'call': {
          const fn = evaluate(n.callee);
          if (fn === SHORT_CIRCUIT) return SHORT_CIRCUIT;
          if (n.optional && (fn === null || fn === undefined)) return SHORT_CIRCUIT;
          if (!allowedFns.includes(fn)) throw new TypeError('Invalid expression: value is not a function');
          return fn.apply(Math, n.args.map(evaluate));
        }
        default: return BINARY[n.op](evaluate(n.a), evaluate(n.b));
      }
    };
    return evaluate(ast);
  }
}

/**
 * One validateSubmission() call: the normalised schema plus the answers being settled. The
 * methods mirror the renderer's methods of the same name (copied, DOM parts removed).
 */
class ValidationRun {
  constructor(schema, rawAnswers, options) {
    this.schema = schema;
    this.apiOptions = isPlainObject(options.apiOptions) ? options.apiOptions : {};
    this._itemScope = null;
    // Server-only shape errors found while reading the answers, reported for active fields only:
    // 'key' (whole field), 'key\u0000item\u0000i' (item), 'key\u0000i\u0000subKey' (sub-field), 'key\u0000row\u0000rowKey'.
    this.typeErrors = new Set();
    this.answers = this._readAnswers(isPlainObject(rawAnswers) ? rawAnswers : {});
  }

  /** Every input field with a key on every page: `{ field, section, pageIndex }`. */
  _inputFields() {
    const out = [];
    this.schema.pages.forEach((page, pageIndex) => ((page && page.sections) || []).forEach(section => eachColumnField(section && section.rows, field => {
      if (field.key && INPUT_TYPES.includes(field.type)) out.push({ field, section, pageIndex });
    })));
    return out;
  }

  /**
   * Untrusted answers -> the renderer's in-memory answers: unknown keys dropped, values of the
   * wrong shape recorded as invalidType and replaced by the field's default, numbers normalised,
   * calculated values ignored, defaults filled (ensureAnswerDefault + repeater item defaults).
   */
  _readAnswers(raw) {
    const answers = {};
    this._inputFields().forEach(({ field }) => {
      if (field.type === 'number' && field.isCalculated) return; // recomputed, never trusted
      if (!hasOwn(raw, field.key) || hasOwn(answers, field.key)) return;
      let value = cloneUntrusted(raw[field.key]);
      if (value === TOO_DEEP) {
        this.typeErrors.add(field.key);
        return;
      }
      if (field.type === 'repeater') {
        if (!Array.isArray(value)) {
          this.typeErrors.add(field.key);
          return;
        }
        const subFields = this._subFields(field);
        value = value.map((item, itemIndex) => {
          if (!isPlainObject(item)) {
            this.typeErrors.add(`${field.key}\u0000item\u0000${itemIndex}`);
            return {};
          }
          const clean = {};
          subFields.forEach(subField => {
            if (!hasOwn(item, subField.key)) return;
            const subValue = ValidationRun.normalizeValue(subField, item[subField.key]);
            if (ValidationRun.isValueOfType(subField, subValue, true)) clean[subField.key] = subValue;
            else this.typeErrors.add(`${field.key}\u0000${itemIndex}\u0000${subField.key}`);
          });
          return clean;
        });
      } else if (field.type === 'matrix') {
        if (!isPlainObject(value)) {
          this.typeErrors.add(field.key);
          return;
        }
        const clean = {};
        (field.matrixRows || []).forEach(row => {
          if (!row || !hasOwn(value, row.key)) return;
          const cell = value[row.key];
          if (typeof cell === 'string' || (typeof cell === 'number' && isFinite(cell))) clean[row.key] = cell;
          else this.typeErrors.add(`${field.key}\u0000row\u0000${row.key}`);
        });
        value = clean;
      } else {
        value = ValidationRun.normalizeValue(field, value);
        if (!ValidationRun.isValueOfType(field, value, false)) {
          this.typeErrors.add(field.key);
          return;
        }
      }
      answers[field.key] = value;
    });

    this.answers = answers;
    this._inputFields().forEach(({ field }) => {
      this.ensureAnswerDefault(field);
      if (field.type === 'repeater') this._ensureItemDefaults(field);
    });
    return answers;
  }

  /**
   * As OpenFormRenderer#normalizeAnswerTypes: numbers sent as text, and a `multiple` file field
   * whose record was stored while it still held a single file ('' or one file object).
   */
  static normalizeValue(field, value) {
    if (field.type === 'number') return OpenFormValidator.toNumberAnswer(value);
    if (field.type === 'file' && field.multiple) {
      if (value === '') return [];
      if (isPlainObject(value)) return [value];
    }
    return value;
  }

  /** Copy of OpenFormRenderer._hasTooManyFiles. */
  static _hasTooManyFiles(field, val) {
    return field.type === 'file' && !!field.multiple && field.maxFiles >= 1 && Array.isArray(val) && val.length > field.maxFiles;
  }

  /**
   * Whether `value` has the shape the renderer stores for `field` (server-only invalidType check).
   * Option membership and masks are checked later, only for active fields.
   */
  static isValueOfType(field, value, inItem) {
    switch (field.type) {
      case 'text':
      case 'textarea':
      case 'signature': // hasSignatureAnswer: any string ('' = empty)
        return typeof value === 'string';
      case 'date':
        return value === '' || ValidationRun.isIsoDate(value);
      case 'number':
        // _toNumberAnswer already ran: a number or null, or text kept by a mask with literals
        return value === null || typeof value === 'number' || (typeof value === 'string' && !!field.mask);
      case 'boolean':
        return typeof value === 'boolean';
      case 'dropdown':
      case 'radio':
        return typeof value === 'string' || (typeof value === 'number' && isFinite(value));
      case 'checkbox':
        // '' is the empty top-level default (and what clearing writes); items start with []
        return value === '' || (Array.isArray(value) && value.every(v => typeof v === 'string' || (typeof v === 'number' && isFinite(v))));
      case 'file':
        if (field.multiple) return Array.isArray(value) && value.every(ValidationRun.isFileReference);
        return value === '' || ValidationRun.isFileReference(value);
      default:
        return !inItem;
    }
  }

  /** A real calendar date written `YYYY-MM-DD` (what a native date input stores). */
  static isIsoDate(value) {
    const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }

  /**
   * A stored file: `{ name, size, type, content }` without an uploadProvider, or the host's
   * FileReference `{ name, size?, type?, url?, id?, ...extra }` (openforms.d.ts). `name` is a
   * non-empty string; the optional keys, when present, have their declared types.
   */
  static isFileReference(value) {
    if (!isPlainObject(value)) return false;
    if (typeof value.name !== 'string' || value.name === '') return false;
    if (hasOwn(value, 'size') && !(typeof value.size === 'number' && isFinite(value.size) && value.size >= 0)) return false;
    if (hasOwn(value, 'type') && typeof value.type !== 'string') return false;
    if (hasOwn(value, 'content') && typeof value.content !== 'string') return false;
    if (hasOwn(value, 'url') && typeof value.url !== 'string') return false;
    if (hasOwn(value, 'id') && !(typeof value.id === 'string' || (typeof value.id === 'number' && isFinite(value.id)))) return false;
    return true;
  }

  _subFields(field) {
    const out = [];
    eachColumnField(field.rows, subField => {
      if (subField.key && INPUT_TYPES.includes(subField.type)) out.push(subField);
    });
    return out;
  }

  /** Copy of OpenFormRenderer#ensureAnswerDefault. */
  ensureAnswerDefault(field) {
    if (!field || field.type === 'header' || field.type === 'paragraph' || !field.key) return;
    if (!OpenFormValidator.FIELD_TYPES.includes(field.type)) return;
    if (field.key in this.answers && !(field.type === 'repeater' && !Array.isArray(this.answers[field.key]))) return;
    if (field.type === 'boolean') {
      this.answers[field.key] = field.defaultValue !== undefined ? field.defaultValue : false;
    } else if (field.type === 'repeater') {
      this.answers[field.key] = [];
      const min = field.minItems !== undefined ? field.minItems : 1;
      for (let i = 0; i < min; i++) {
        this.answers[field.key].push({});
      }
    } else if (field.type === 'matrix') {
      this.answers[field.key] = {};
      (field.matrixRows || []).forEach(row => {
        this.answers[field.key][row.key] = '';
      });
    } else if (field.type === 'number') {
      this.answers[field.key] = null;
    } else if (field.type === 'file' && field.multiple) {
      this.answers[field.key] = [];
    } else {
      this.answers[field.key] = '';
    }
  }

  /** Copy of OpenFormRenderer#_ensureItemDefaults: every item gets each missing sub-field's default. */
  _ensureItemDefaults(field) {
    const items = this.answers[field.key];
    if (!Array.isArray(items)) return;
    items.forEach(item => eachColumnField(field.rows, subField => {
      if (!item || typeof item !== 'object' || !subField.key || subField.key in item) return;
      if (subField.type === 'boolean') {
        item[subField.key] = subField.defaultValue !== undefined ? subField.defaultValue : false;
      } else if (subField.type === 'checkbox' || (subField.type === 'file' && subField.multiple)) {
        item[subField.key] = [];
      } else if (subField.type === 'number') {
        item[subField.key] = null;
      } else {
        item[subField.key] = '';
      }
    }));
  }

  // ---------------------------------------------------------------------------
  // Rules (copies of the renderer's methods)
  // ---------------------------------------------------------------------------

  isPageVisible(index) {
    const page = this.schema && this.schema.pages[index];
    if (!page) return false;
    const rules = (page.conditionalRules || []).filter(r => r.targetProperty === 'visibility');
    return rules.length === 0 || rules.some(r => this.isRuleSatisfied(r));
  }

  compareOrdinal(a, b) {
    if (a === undefined || b === undefined || a === null || b === null) return NaN;

    const numA = Number(a);
    const numB = Number(b);
    if (a !== '' && b !== '' && !isNaN(numA) && !isNaN(numB)) {
      return numA - numB;
    }

    const dateA = Date.parse(a);
    const dateB = Date.parse(b);
    if (!isNaN(dateA) && !isNaN(dateB)) {
      return dateA - dateB;
    }

    return String(a).localeCompare(String(b));
  }

  _answerFor(key) {
    const scope = this._itemScope;
    if (scope && scope.keys.has(key)) return scope.item[key];
    return this.answers[key];
  }

  _withItemScope(repeaterField, item, fn) {
    const keys = new Set();
    (repeaterField.rows || []).forEach(row => (row.columns || []).forEach(col => {
      if (col && col.field && col.field.key) keys.add(col.field.key);
    }));
    const previous = this._itemScope;
    this._itemScope = { keys, item: item || {} };
    try {
      return fn();
    } finally {
      this._itemScope = previous;
    }
  }

  isConditionSatisfied(cond) {
    if (!cond || !cond.dependentFieldKey) return false;
    const rawDependentVal = this._answerFor(cond.dependentFieldKey);
    const compareMode = cond.compareMode || 'value';
    const rawTargetVal = compareMode === 'field' && cond.compareToFieldKey
      ? this._answerFor(cond.compareToFieldKey)
      : cond.equalsValue;
    const isOrdering = ['greaterThan', 'greaterThanOrEquals', 'gte', 'lessThan', 'lessThanOrEquals', 'lte'].includes(cond.operator);
    const dependentVal = rawDependentVal === null && !isOrdering ? '' : rawDependentVal;
    const targetVal = rawTargetVal === null && !isOrdering ? '' : rawTargetVal;

    switch (cond.operator) {
      case 'equals':
        return (dependentVal === targetVal || String(dependentVal) === String(targetVal));
      case 'notEquals':
        return (dependentVal !== targetVal && String(dependentVal) !== String(targetVal));
      case 'contains':
        return String(dependentVal || '').toLowerCase().includes(String(targetVal || '').toLowerCase());
      case 'notContains':
        return !String(dependentVal || '').toLowerCase().includes(String(targetVal || '').toLowerCase());
      case 'greaterThan':
        return this.compareOrdinal(dependentVal, targetVal) > 0;
      case 'greaterThanOrEquals':
      case 'gte':
        return this.compareOrdinal(dependentVal, targetVal) >= 0;
      case 'lessThan':
        return this.compareOrdinal(dependentVal, targetVal) < 0;
      case 'lessThanOrEquals':
      case 'lte':
        return this.compareOrdinal(dependentVal, targetVal) <= 0;
      default:
        return false;
    }
  }

  isRuleSatisfied(rule) {
    if (!rule || !rule.andGroups || rule.andGroups.length === 0) return false;
    for (const group of rule.andGroups) {
      if (!group.conditions || group.conditions.length === 0) return false;
      let groupSatisfied = false;
      for (const cond of group.conditions) {
        if (this.isConditionSatisfied(cond)) {
          groupSatisfied = true;
          break;
        }
      }
      if (!groupSatisfied) return false;
    }
    return true;
  }

  evaluateFieldState(field, section) {
    let sectionVisible = true;
    if (section) {
      const secRules = section.conditionalRules || [];
      const hasSecVisRules = secRules.some(r => r.targetProperty === 'visibility');
      if (hasSecVisRules) {
        sectionVisible = secRules.filter(r => r.targetProperty === 'visibility').some(r => this.isRuleSatisfied(r));
      }
    }

    const rules = field.conditionalRules || [];

    const hasVisRules = rules.some(r => r.targetProperty === 'visibility');
    let fieldVisible = true;
    if (hasVisRules) {
      fieldVisible = rules.filter(r => r.targetProperty === 'visibility').some(r => this.isRuleSatisfied(r));
    }

    const hasReqRules = rules.some(r => r.targetProperty === 'required');
    let required = field.required || false;
    if (hasReqRules) {
      required = rules.filter(r => r.targetProperty === 'required').some(r => this.isRuleSatisfied(r));
    }

    const hasDisRules = rules.some(r => r.targetProperty === 'disabled');
    let disabled = field.disabled || false;
    if (hasDisRules) {
      disabled = rules.filter(r => r.targetProperty === 'disabled').some(r => this.isRuleSatisfied(r));
    }

    return { visible: sectionVisible && fieldVisible, required, disabled };
  }

  /** Copy of OpenFormRenderer#hasNonDefaultValue for a value (no uploads on the server). */
  static hasNonDefaultValue(field, val) {
    if (val === undefined || val === null) return false;
    if (field.type === 'boolean') {
      const def = field.defaultValue !== undefined ? field.defaultValue : false;
      return val !== def;
    } else if (field.type === 'repeater') {
      const min = field.minItems !== undefined ? field.minItems : 1;
      if (!Array.isArray(val)) return true;
      if (val.length !== min) return true;
      return val.some(item => Object.keys(item).length > 0);
    } else if (field.type === 'matrix') {
      if (typeof val !== 'object') return true;
      return Object.values(val).some(v => v !== undefined && v !== null && v !== '');
    } else if (field.type === 'checkbox' || (field.type === 'file' && field.multiple)) {
      return Array.isArray(val) ? val.length > 0 : val !== '';
    }
    return val !== '';
  }

  /** The value OpenFormRenderer#clearFieldState resets a field to. */
  static clearedValue(field) {
    if (field.type === 'boolean') return field.defaultValue !== undefined ? field.defaultValue : false;
    if (field.type === 'repeater') {
      const min = field.minItems !== undefined ? field.minItems : 1;
      const items = [];
      for (let i = 0; i < min; i++) items.push({});
      return items;
    }
    if (field.type === 'matrix') {
      const out = {};
      (field.matrixRows || []).forEach(row => { out[row.key] = ''; });
      return out;
    }
    if (field.type === 'number') return null;
    if (field.type === 'file' && field.multiple) return [];
    return '';
  }

  /** Copy of OpenFormRenderer#_settleAnswers (in memory; no host notifications on the server). */
  settleAnswers() {
    for (let pass = 0; pass < OpenFormValidator.MAX_RULE_PASSES; pass++) {
      this.recalculateFormulas();
      let changed = false;
      this.schema.pages.forEach((page, index) => {
        const pageVisible = this.isPageVisible(index);
        (page.sections || []).forEach(section => (section.rows || []).forEach(row => (row.columns || []).forEach(col => {
          const field = col && col.field;
          if (!field || field.type === 'header' || field.type === 'paragraph' || !OpenFormValidator.FIELD_TYPES.includes(field.type)) return;
          if (!pageVisible || !this.evaluateFieldState(field, section).visible) {
            if (ValidationRun.hasNonDefaultValue(field, this.answers[field.key])) {
              this.answers[field.key] = ValidationRun.clearedValue(field);
              changed = true;
            }
          } else if (field.type === 'repeater' && this._clearHiddenItemSubFields(field)) {
            changed = true;
          }
        })));
      });
      if (!changed) break;
    }
  }

  /** Copy of OpenFormRenderer#_clearHiddenItemSubFields, working on the item objects. */
  _clearHiddenItemSubFields(field) {
    const items = this.answers[field.key];
    if (!Array.isArray(items)) return false;
    const subFields = [];
    (field.rows || []).forEach(row => (row.columns || []).forEach(col => {
      if (col && col.field && (col.field.conditionalRules || []).length > 0) subFields.push(col.field);
    }));
    if (subFields.length === 0) return false;
    let cleared = false;
    for (let pass = 0; pass < OpenFormValidator.MAX_RULE_PASSES; pass++) {
      let changed = false;
      items.forEach(item => subFields.forEach(subField => {
        if (!item || typeof item !== 'object') return;
        const state = this._withItemScope(field, item, () => this.evaluateFieldState(subField, null));
        if (state.visible) return;
        if (ValidationRun.hasNonDefaultValue(subField, item[subField.key])) {
          item[subField.key] = ValidationRun.clearedValue(subField);
          changed = true;
        }
      }));
      if (!changed) break;
      cleared = true;
    }
    return cleared;
  }

  _isFieldShown(field, section, pageIndex) {
    return this.isPageVisible(pageIndex) && this.evaluateFieldState(field, section).visible;
  }

  /** Copy of OpenFormRenderer#recalculateFormulas. */
  recalculateFormulas() {
    let changed = true;
    let iterations = 0;
    while (changed && iterations < OpenFormValidator.MAX_RULE_PASSES) {
      changed = false;
      iterations++;
      this.schema.pages.forEach((page, pageIndex) => {
        (page.sections || []).forEach(section => {
          (section.rows || []).forEach(row => {
            row.columns.forEach(col => {
              const field = col.field;
              if (field && field.type === 'number' && field.isCalculated && field.formulaExpression) {
                if (!this._isFieldShown(field, section, pageIndex)) return;
                const oldVal = this.answers[field.key];
                const newVal = this.evaluateFormula(field.formulaExpression);
                if (oldVal !== newVal) {
                  this.answers[field.key] = newVal;
                  changed = true;
                }
              }
            });
          });
        });
      });
    }
  }

  /** Copy of OpenFormRenderer#evaluateFormula (without the console messages). */
  evaluateFormula(expression) {
    if (!expression) return 0;
    let sanitized = expression;
    const placeholderRegex = /\{([^}]+)\}/g;
    let match;
    while ((match = placeholderRegex.exec(expression)) !== null) {
      const key = match[1];
      const val = this.answers[key];
      const numVal = (val !== undefined && val !== null && val !== '') ? Number(val) : 0;
      sanitized = sanitized.replaceAll(`{${key}}`, isNaN(numVal) ? '0' : String(numVal));
    }
    const checkUnsafe = sanitized.replace(/Math\.(min|max|round|abs|floor|ceil)/g, '');
    if (/[^0-9.,+\-*/%()?:\s><=!]/.test(checkUnsafe)) return 0;
    try {
      const numResult = Number(OpenFormValidator.evaluateExpression(sanitized));
      if (isNaN(numResult) || !isFinite(numResult)) return 0;
      return Number(numResult.toFixed(2));
    } catch (e) {
      return 0;
    }
  }

  /** Copy of OpenFormRenderer#evaluateValidationRule (without the console messages). */
  evaluateValidationRule(expression) {
    if (!expression) return true;
    let sanitized = expression;
    const placeholderRegex = /\{([^}]+)\}/g;
    let match;
    while ((match = placeholderRegex.exec(expression)) !== null) {
      const key = match[1];
      const val = this.answers[key];
      let repVal = 0;
      if (val !== undefined && val !== null && val !== '') {
        if (typeof val === 'number') {
          repVal = val;
        } else if (typeof val === 'boolean') {
          repVal = val ? 1 : 0;
        } else if (typeof val === 'string') {
          if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
            const parsedDate = Date.parse(val);
            repVal = isNaN(parsedDate) ? 0 : parsedDate;
          } else if (!isNaN(Number(val))) {
            repVal = Number(val);
          } else {
            repVal = 0;
          }
        }
      }
      sanitized = sanitized.replaceAll(`{${key}}`, String(repVal));
    }
    const checkUnsafe = sanitized.replace(/Math\.(min|max|round|abs|floor|ceil)/g, '');
    if (/[^0-9.,+\-*/%()?:\s><=!&|]/.test(checkUnsafe)) return false;
    try {
      return !!OpenFormValidator.evaluateExpression(sanitized);
    } catch (e) {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  /** Settles the answers, then validates every page; errors are ordered by page like validate(). */
  validate() {
    this.settleAnswers();
    const errors = [];
    this.schema.pages.forEach((page, pageIndex) => this.validatePage(pageIndex, errors));
    return errors;
  }

  /** Options a value of `field` must be one of, or null when they are unknown (api without apiOptions). */
  _allowedOptions(field) {
    if (field.optionsType === 'api') {
      const list = this.apiOptions[field.key];
      return Array.isArray(list) ? list : null;
    }
    return Array.isArray(field.options) ? field.options : [];
  }

  static _isOption(options, value) {
    return options.some(opt => opt && (opt.value === value || String(opt.value) === String(value)));
  }

  /** Required check of OpenFormRenderer#validatePage for one value. */
  static _isMissing(field, val) {
    if (field.type === 'file') return !OpenFormValidator.hasFileAnswer(val, field.multiple);
    if (field.type === 'signature') return !OpenFormValidator.hasSignatureAnswer(val);
    if (field.type === 'checkbox') return !Array.isArray(val) || val.length === 0;
    if (field.type === 'matrix') {
      const matrixAnswers = val || {};
      return !(field.matrixRows || []).every(row => {
        const rowVal = matrixAnswers[row.key];
        return rowVal !== undefined && rowVal !== null && String(rowVal).trim() !== '';
      });
    }
    return val === undefined || val === null || String(val).trim() === '';
  }

  /** Regex check of OpenFormRenderer#validatePage (full-match anchoring); true when it fails. */
  static _failsPattern(field, val) {
    if (field.type !== 'text' || !field.validationRegex || !val) return false;
    try {
      let pattern = field.validationRegex;
      if (!pattern.startsWith('^') || !pattern.endsWith('$')) pattern = `^(?:${pattern})$`;
      return !new RegExp(pattern).test(val);
    } catch (e) {
      return false; // invalid regex in the schema: skipped, as in the renderer
    }
  }

  /**
   * Checks one active value: the shape error recorded while reading it, required, then the
   * server-only option/mask checks, then the pattern. Returns the error type or null, plus the
   * matrix rows whose value is not an option.
   */
  _checkValue(field, val, isRequired, typeErrorKey) {
    if (this.typeErrors.has(typeErrorKey)) return 'invalidType';
    if (isRequired && ValidationRun._isMissing(field, val)) return 'required';
    if (ValidationRun._hasTooManyFiles(field, val)) return 'itemCount';
    if (OPTION_TYPES.includes(field.type) && field.type !== 'matrix') {
      const options = this._allowedOptions(field);
      const values = field.type === 'checkbox' ? (Array.isArray(val) ? val : []) : (val === '' ? [] : [val]);
      if (options && values.some(v => !ValidationRun._isOption(options, v))) return 'invalidOption';
    }
    if (field.mask && ['text', 'number'].includes(field.type) && !(field.type === 'number' && field.isCalculated)) {
      if (OpenFormValidator.maskedValue(field, val) !== val) return 'mask';
    }
    if (ValidationRun._failsPattern(field, val)) return 'pattern';
    return null;
  }

  /** Same walk and error order as OpenFormRenderer#validatePage, minus uploadPending, plus server checks. */
  validatePage(pageIndex, errors) {
    const page = this.schema.pages[pageIndex];
    if (!page || !this.isPageVisible(pageIndex)) return;

    (page.sections || []).forEach(section => {
      (section.rows || []).forEach(row => {
        row.columns.forEach(col => {
          if (!col.field) return;
          const field = col.field;
          if (['header', 'paragraph'].includes(field.type) || !OpenFormValidator.FIELD_TYPES.includes(field.type)) return;

          const state = this.evaluateFieldState(field, section);
          if (!state.visible || state.disabled) return;

          if (field.type === 'repeater') {
            if (this.typeErrors.has(field.key)) {
              errors.push({ key: field.key, pageIndex, type: 'invalidType' });
              return;
            }
            const items = this.answers[field.key] || [];
            const min = field.minItems || 0;
            const max = field.maxItems || 10;
            if (items.length < min || items.length > max) {
              errors.push({ key: field.key, pageIndex, type: 'itemCount' });
            }
            items.forEach((item, itemIndex) => {
              if (this.typeErrors.has(`${field.key}\u0000item\u0000${itemIndex}`)) {
                errors.push({ key: field.key, itemIndex, pageIndex, type: 'invalidType' });
                return;
              }
              (field.rows || []).forEach(subRow => {
                subRow.columns.forEach(subCol => {
                  if (!subCol.field) return;
                  const subField = subCol.field;
                  const subState = this._withItemScope(field, item, () => this.evaluateFieldState(subField, null));
                  if (!subState.visible || subState.disabled) return;
                  if (!subField.key || !INPUT_TYPES.includes(subField.type)) {
                    // Static sub-fields (header/paragraph) are never required in practice; mirror the renderer anyway
                    if (subState.required && ValidationRun._isMissing(subField, item[subField.key])) {
                      errors.push({ key: field.key, itemIndex, subKey: subField.key, pageIndex, type: 'required' });
                    }
                    return;
                  }
                  const type = this._checkValue(subField, item[subField.key], subState.required, `${field.key}\u0000${itemIndex}\u0000${subField.key}`);
                  if (type) errors.push({ key: field.key, itemIndex, subKey: subField.key, pageIndex, type });
                });
              });
            });
            return;
          }

          if (field.type === 'matrix') {
            if (this.typeErrors.has(field.key)) {
              errors.push({ key: field.key, pageIndex, type: 'invalidType' });
              return;
            }
            const val = this.answers[field.key];
            const rowErrors = [];
            const options = this._allowedOptions(field);
            (field.matrixRows || []).forEach(matrixRow => {
              if (!matrixRow) return;
              if (this.typeErrors.has(`${field.key}\u0000row\u0000${matrixRow.key}`)) {
                rowErrors.push({ key: field.key, rowKey: matrixRow.key, pageIndex, type: 'invalidType' });
                return;
              }
              const cell = val && val[matrixRow.key];
              if (options && cell !== undefined && cell !== '' && !ValidationRun._isOption(options, cell)) {
                rowErrors.push({ key: field.key, rowKey: matrixRow.key, pageIndex, type: 'invalidOption' });
              }
            });
            if (rowErrors.length > 0) errors.push(...rowErrors);
            else if (state.required && ValidationRun._isMissing(field, val)) errors.push({ key: field.key, pageIndex, type: 'required' });
            return;
          }

          if (field.type === 'number' && field.isCalculated) {
            // Recomputed on the server: only the required check of the renderer applies
            if (state.required && ValidationRun._isMissing(field, this.answers[field.key])) {
              errors.push({ key: field.key, pageIndex, type: 'required' });
            }
            return;
          }

          const type = this._checkValue(field, this.answers[field.key], state.required, field.key);
          if (type) errors.push({ key: field.key, pageIndex, type });
        });
      });
    });

    // Cross-field rules (same as the renderer: rules with a target on this page; errors for those targets)
    if (Array.isArray(this.schema.crossFieldRules)) {
      const currentPageFieldKeys = new Set();
      (page.sections || []).forEach(section => (section.rows || []).forEach(row => row.columns.forEach(col => {
        if (col.field && col.field.key) currentPageFieldKeys.add(col.field.key);
      })));

      this.schema.crossFieldRules.forEach(rule => {
        const hasTargetOnPage = (rule.targetFields || []).some(key => currentPageFieldKeys.has(key));
        if (!hasTargetOnPage) return;
        let isValid;
        if (rule.andGroups && Array.isArray(rule.andGroups) && rule.andGroups.length > 0) {
          const allGroupsMet = rule.andGroups.every(group =>
            (group.conditions || []).some(cond => this.isConditionSatisfied(cond))
          );
          isValid = !allGroupsMet;
        } else {
          isValid = this.evaluateValidationRule(rule.expression);
        }
        if (!isValid) {
          (rule.targetFields || []).forEach(targetFieldKey => {
            if (currentPageFieldKeys.has(targetFieldKey)) errors.push({ key: targetFieldKey, pageIndex, type: 'crossField' });
          });
        }
      });
    }
  }

  /** Copy of OpenFormRenderer#getAnswers (+ _activeRepeaterItems): visible and enabled fields only. */
  getAnswers() {
    const submittedAnswers = {};
    this.schema.pages.forEach((page, pageIndex) => {
      if (!this.isPageVisible(pageIndex)) return;
      (page.sections || []).forEach(section => {
        (section.rows || []).forEach(row => {
          (row.columns || []).forEach(col => {
            if (!col.field) return;
            const field = col.field;
            if (['header', 'paragraph'].includes(field.type) || !OpenFormValidator.FIELD_TYPES.includes(field.type)) return;
            const state = this.evaluateFieldState(field, section);
            if (state.visible && !state.disabled) {
              let value = OpenFormValidator.deepClone(this.answers[field.key]);
              if (field.type === 'repeater' && Array.isArray(value)) value = this._activeRepeaterItems(field, value);
              submittedAnswers[field.key] = value;
            }
          });
        });
      });
    });
    return submittedAnswers;
  }

  _activeRepeaterItems(field, items) {
    const ruled = [];
    (field.rows || []).forEach(row => (row.columns || []).forEach(col => {
      if (col && col.field && (col.field.conditionalRules || []).length > 0) ruled.push(col.field);
    }));
    if (ruled.length === 0) return items;
    return items.map(item => {
      const out = Object.assign({}, item);
      ruled.forEach(subField => {
        const state = this._withItemScope(field, item, () => this.evaluateFieldState(subField, null));
        if (!state.visible || state.disabled) delete out[subField.key];
      });
      return out;
    });
  }
}

// UMD footer: CommonJS gets `module.exports`; a plain <script> attaches to the global.
// Nothing here touches `window`/`document`.
if (typeof module === 'object' && module && module.exports) {
  module.exports = OpenFormValidator;
} else {
  const root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  const existing = root.OpenFormValidator;
  if (existing && existing !== OpenFormValidator) {
    // Double-load guard: keep the first definition.
    if (existing.VERSION !== OpenFormValidator.VERSION && typeof console !== 'undefined') {
      console.warn('OpenFormValidator: v' + OpenFormValidator.VERSION + ' was loaded after v' + existing.VERSION + '; keeping the first (v' + existing.VERSION + ').');
    }
  } else {
    root.OpenFormValidator = OpenFormValidator;
  }
}

}).call(this);
