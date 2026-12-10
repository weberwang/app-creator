/** 仅允许确定性的数值函数和明确的参数数量。 */
const FUNCTIONS = Object.freeze({
  min: { min: 1, max: 16, run: Math.min },
  max: { min: 1, max: 16, run: Math.max },
  abs: { min: 1, max: 1, run: Math.abs },
  floor: { min: 1, max: 1, run: Math.floor },
  ceil: { min: 1, max: 1, run: Math.ceil },
  round: { min: 1, max: 1, run: Math.round },
  sqrt: { min: 1, max: 1, run: Math.sqrt },
  eq: { min: 2, max: 2, run: (a, b) => Number(a === b) },
  lt: { min: 2, max: 2, run: (a, b) => Number(a < b) },
  lte: { min: 2, max: 2, run: (a, b) => Number(a <= b) },
  gt: { min: 2, max: 2, run: (a, b) => Number(a > b) },
  gte: { min: 2, max: 2, run: (a, b) => Number(a >= b) },
  choose: { min: 3, max: 3, run: (condition, yes, no) => condition ? yes : no },
});

/** 解析受限算式，不将用户输入交给 JavaScript 执行器。 */
export function evaluateFormula(expression, variables) {
  if (typeof expression !== 'string' || expression.length === 0 || expression.length > 512) {
    throw new Error('公式长度必须为 1 至 512 个字符');
  }
  const tokens = [];
  const pattern = /\s*(?:(\d+(?:\.\d*)?|\.\d+)(?:([eE][+-]?\d+))?|([A-Za-z_][A-Za-z0-9_]*)|([+\-*/^(),]))/y;
  let offset = 0;
  while (offset < expression.length) {
    if (/^\s*$/.test(expression.slice(offset))) break;
    pattern.lastIndex = offset;
    const match = pattern.exec(expression);
    if (!match) throw new Error(`公式第 ${offset + 1} 个字符无效`);
    tokens.push(match[1] ? { type: 'number', value: Number(match[1] + (match[2] || '')) }
      : match[3] ? { type: 'name', value: match[3] } : { type: match[4] });
    if (tokens.length > 256) throw new Error('公式过长');
    offset = pattern.lastIndex;
  }
  let cursor = 0;
  let depth = 0;

  /** 递归深度设限，避免嵌套公式耗尽调用栈。 */
  function parseExpression(minPrecedence = 0) {
    if (++depth > 64) throw new Error('公式嵌套过深');
    let value = parsePrimary();
    const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
    while (Object.hasOwn(precedence, tokens[cursor]?.type) && precedence[tokens[cursor].type] >= minPrecedence) {
      const operator = tokens[cursor++].type;
      const right = parseExpression(precedence[operator] + (operator === '^' ? 0 : 1));
      if (operator === '+') value += right;
      else if (operator === '-') value -= right;
      else if (operator === '*') value *= right;
      else if (operator === '/') value /= right;
      else value **= right;
      if (!Number.isFinite(value)) throw new Error('公式产生无效数值');
    }
    depth--;
    return value;
  }

  /** 读取数值、变量、括号和白名单函数。 */
  function parsePrimary() {
    const token = tokens[cursor++];
    if (!token) throw new Error('公式缺少数值');
    if (token.type === '+' || token.type === '-') {
      const value = parseExpression(3);
      return token.type === '-' ? -value : value;
    }
    if (token.type === 'number') {
      if (!Number.isFinite(token.value)) throw new Error('公式数值无效');
      return token.value;
    }
    if (token.type === '(') {
      const value = parseExpression();
      if (tokens[cursor++]?.type !== ')') throw new Error('公式缺少右括号');
      return value;
    }
    if (token.type !== 'name') throw new Error('公式语法无效');
    if (tokens[cursor]?.type !== '(') {
      if (!Object.hasOwn(variables, token.value)) throw new Error(`未知公式变量：${token.value}`);
      return variables[token.value];
    }
    if (!Object.hasOwn(FUNCTIONS, token.value)) throw new Error(`不支持的公式函数：${token.value}`);
    cursor++;
    const args = [];
    if (tokens[cursor]?.type !== ')') {
      do {
        args.push(parseExpression());
        if (tokens[cursor]?.type !== ',') break;
        cursor++;
      } while (true);
    }
    if (tokens[cursor++]?.type !== ')') throw new Error('函数缺少右括号');
    const func = FUNCTIONS[token.value];
    if (args.length < func.min || args.length > func.max) throw new Error(`函数 ${token.value} 的参数数量无效`);
    const value = func.run(...args);
    if (!Number.isFinite(value)) throw new Error('公式产生无效数值');
    return value;
  }

  const value = parseExpression();
  if (cursor !== tokens.length || !Number.isFinite(value)) throw new Error('公式存在多余内容或无效数值');
  return value;
}
