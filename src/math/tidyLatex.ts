/**
 * The formula model writes LaTeX one token at a time with a space between every
 * token: `x = \frac { - b \pm \sqrt { b ^ { 2 } - 4 a c } } { 2 a }`.
 * This joins the tokens back into the LaTeX a person would type:
 * `x = \frac{-b \pm \sqrt{b^{2} - 4ac}}{2a}`.
 *
 * A space is kept only where TeX needs one (a command name followed by a letter,
 * `\pm b`) or where it helps reading (around relations and between terms). A lone
 * `\` token (a control space the model sometimes adds) is dropped.
 */
const RELATIONS = new Set([
  "=",
  "<",
  ">",
  "\\leq",
  "\\geq",
  "\\le",
  "\\ge",
  "\\neq",
  "\\ne",
  "\\approx",
  "\\equiv",
  "\\sim",
  "\\simeq",
  "\\propto",
  "\\to",
  "\\rightarrow",
  "\\leftarrow",
  "\\Rightarrow",
  "\\Leftrightarrow",
  "\\in",
  "\\notin",
  "\\subset",
  "\\subseteq",
]);
const BINARY = new Set(["+", "-", "\\pm", "\\mp", "\\times", "\\cdot", "\\div"]);
const OPENERS = new Set(["{", "(", "[", "^", "_", "\\left", "\\left(", "\\left["]);

function isCommand(token: string): boolean {
  return /^\\[A-Za-z]+$/.test(token);
}

export function tidyModelLatex(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0 && t !== "\\");
  let out = "";
  let prev = "";
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (out === "") {
      out = tok;
      prev = tok;
      continue;
    }
    let space = false;
    const isRel = RELATIONS.has(tok) || RELATIONS.has(prev);
    // A binary +/- right after an opener or a relation is a sign: "-b", "( -1".
    const prevIsOpener = OPENERS.has(prev) || prev === "," || RELATIONS.has(prev) || BINARY.has(prev);
    const isBin = (BINARY.has(tok) && !prevIsOpener) || (BINARY.has(prev) && !isSignToken(tokens, i - 1));
    if (isRel || isBin) space = true;
    // TeX needs a space between a command name and a following letter: "\pm b".
    if (isCommand(prev) && /^[A-Za-z]/.test(tok)) space = true;
    if (tok === "}" || tok === ")" || tok === "]" || tok === "^" || tok === "_") space = false;
    if (prev === "{" || prev === "(" || prev === "[" || prev === "^" || prev === "_") space = isCommand(prev) && /^[A-Za-z]/.test(tok);
    out += (space ? " " : "") + tok;
    prev = tok;
  }
  return out;
}

/** True when tokens[i] is a +/- used as a sign, not as a binary operator. */
function isSignToken(tokens: string[], i: number): boolean {
  if (i <= 0) return true;
  const before = tokens[i - 1];
  return OPENERS.has(before) || before === "," || RELATIONS.has(before) || BINARY.has(before);
}
