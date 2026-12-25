/**
 * The house cooks without added salt for seasoning: no ingredient line is seasoning salt and no
 * method step tells the cook to season with salt. Salty ingredients that are foods in their own
 * right (soy sauce, miso, capers, olives, cheese, broth, salted nuts) stay; seasoning salt in any
 * form (table, sea, kosher, flaky, rock, Himalayan and the seasoned salts such as celery or
 * garlic salt) goes. Black salt (kala namak) stays: its sulphur aroma is what gives egg-free
 * scrambles their eggy taste, so it is a flavouring there, not seasoning. Salt that does a
 * cooking job stays too: a brine, salt that draws water out of a vegetable, a salt crust, a
 * glass rim, a salt-water glaze, a pickling liquid, a cure or a ferment (`saltTechnique`).
 *
 * `isSaltLine` reads one ingredient line and `pepperOfSaltLine` keeps the pepper of a combined
 * "salt and pepper" line; `saltLinesToKeep` names the salt lines a technique keeps.
 * `saltFreeStep` rewrites one method step with the fewest words changed: salt leaves its lists
 * ("the flour, salt and honey" → "the flour and honey"), salted water is water, and a clause or
 * sentence whose only job is to salt goes; `saltFreeMethod` does that for a whole method and
 * leaves its technique sentences as written. Text it cannot rewrite safely is left for the
 * author, and `saltMentions` lists what still names salt.
 *
 * Pure and dependency-free, so the importers, the authoring island and one-off scripts share it.
 */

/** The table-salt record every salt line is matched to, and the house black-pepper record. */
export const SALT_RECORDS: ReadonlySet<number> = new Set([
  94402918, // Common salt/table salt
  89035555, 89000036, 81017013, 92012024, 85014088, 82011082, 81017146, 81017147, 81017089, 81017014, 86001007, 92012026,
  85014087, 82011083, 85014086, 86000556, 84007878, 86000417, 84007879, 82011058, 82011017, 82011044, 91001976, 91001977,
  91001975, 85000634, 94730274, 93000519, 89011196,
]);
export const BLACK_PEPPER_ID = 170931;

/* ------------------------------------------------------------- patterns --- */

const NUM = String.raw`(?:\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛]|an?|one|two|three|half an?)`;
const UNIT = String.raw`(?:(?:level|heaped|scant|rounded|good|generous|large|small|big|tiny|little)\s+)?(?:spoonfuls?|tsp|tbsp|teaspoons?|tablespoons?|g|grams?|kg|pinch(?:es)?|dash(?:es)?|sprinkl(?:e|ing)|knife-?points?|cups?|handful)\.?`;
/** Words before the salt: an amount, an article, a share of it ("half the", "the rest of the"). */
const PRE_TOKEN = String.raw`(?:${NUM}\s*${UNIT}(?:\s+each)?(?:\s+of)?|(?:pinch(?:es)?|teaspoons?|tablespoons?|tsp|tbsp)(?:\s+of)?|(?:part|some|all|a\s+little)\s+of\s+the|the(?:\s+(?:remaining|rest\s+of\s+the|other\s+half\s+of\s+the|(?:second\s+|third\s+)?pinch\s+of|reserved|measured|(?:\w+\s+)?of\s+the\s+measured))?|(?:a|one|1)\s+(?:pinch|tsp|teaspoon|tbsp|tablespoon)\s+of\s+the\s+measured|remaining|half(?:\s+of)?(?:\s+the)?|most(?:\s+of)?\s+the|(?:a\s+)?(?:little|bit)(?:\s+(?:more|extra|of(?:\s+the)?))?|some(?:\s+of\s+the)?|more|extra|plenty\s+of|another|all\s+the|a\s+(?:touch|sprinkl(?:e|ing)|few\s+(?:flakes|grains|pinches|crystals))\s+of|a\s+few|each\s+of)`;
const PRE = String.raw`(?:(?:${PRE_TOKEN})\s+)*`;
const ADJ = String.raw`(?:(?:fine(?:ly\s+ground)?|coarse(?:ly\s+ground)?|flaky|flaked|sea|kosher|table|rock|himalayan|pink|celtic|grey|gray|non-iodi[sz]ed|iodi[sz]ed|black|kala\s+namak|celery|garlic|onion|herb|seasoned|smoked|maldon|cooking|good-quality|good|crunchy|crushed|ground)\s+)`;
/** Salt itself, as a noun, never a salt-something compound (salt cod, salt-crusted). */
const CORE = String.raw`(?:${ADJ}*(?:salt(?:\s+(?:flakes|crystals))?|fleur\s+de\s+sel)(?![\w-])(?!\s+(?:cod|fish|pork|beef|crust|dough|marsh|flats|water|brine)\b)(?:\s*\((?:optional|if using|kala namak|to taste|[^)]{0,24}\bsalt\b[^)]{0,24})\))?(?:\s+to\s+taste)?)`;
const NP = String.raw`(?<![\w-])(${PRE})(${CORE})`;
const TAIL = String.raw`(?:,?\s+(?:to\s+taste|if\s+using|if\s+(?:needed|necessary|desired|you\s+like)|as\s+(?:needed|required)|according\s+to\s+taste|lightly|well|generously|liberally|evenly|all\s+over|on\s+both\s+sides|to\s+season|for\s+seasoning|at\s+the\s+end|while\s+(?:still\s+)?(?:hot|warm)|to\s+finish|for\s+extra\s+(?:crunch|flavour|flavor)|before\s+(?:baking|serving|roasting|grilling|frying|cooking)|on\s+(?:all|both)\s+sides|on\s+each\s+side|later|only\s+if\s+(?:necessary|needed)))*`;
const PEPPER = String.raw`(?:(?:the|some|plenty\s+of|a\s+little|more)\s+)?(?:(?:freshly|coarsely|finely)\s+)?(?:(?:ground|cracked|crushed|milled)\s+)?(?:(?:black|white)\s+)?pepper(?![\w-])`;
/** Imperative verbs that start a new clause, so salt before them is not a list head. */
const VERBS = String.raw`(?:add|stir|mix|whisk|bring|cook|simmer|boil|leave|let|set|serve|season|taste|fry|bake|roast|toss|blend|pulse|process|knead|cover|pour|place|put|transfer|spread|sprinkle|scatter|drizzle|top|finish|garnish|chill|refrigerate|rest|remove|drain|reduce|turn|keep|heat|warm|combine|beat|fold|shape|roll|form|divide|cut|slice|chop|grill|saut[eé]|sweat|soften|massage|rub|coat|brush|arrange|press|squeeze|pat|blot|dry|rinse|wash|soak|steam|microwave|freeze|mash|pur[eé]e|whiz|whizz|shake|adjust|check|cool|allow|stand|marinate|dissolve|melt|sear|brown|caramelise|caramelize|braise|stew|poach|blanch|fill|spoon|ladle|enjoy|use|continue|repeat|return|lower|increase|raise|wait|work|grate|peel|mince|crush|toast|line|grease|preheat|deglaze|loosen|thicken|whip|cream|sift|wrap|store|sit|lift|flip|tip|scrape|stuff|dress|plate|bring|give|make|go|crack|break|sprinkle|then|and|but|so|or|if|until|before|after|while|when|once)`;
/** Verbs that take the salt straight as their object ("add the salt", "stir in a pinch of salt"). */
const CLAUSE_VERB = String.raw`(?:adjust|check|add|stir(?:\s+(?:in|through))?|mix(?:\s+(?:in|through))?|whisk\s+in|beat\s+in|fold\s+in|work\s+in|knead\s+in|dissolve|crumble|grind|use|sprinkle(?:\s+(?:over|on))?|scatter(?:\s+(?:over|on))?)`;
/** Verbs whose only job with a "with salt" object is to salt ("sprinkle the sticks with salt"). */
const SALTING_VERB = String.raw`(?:sprinkle|scatter|season|dust|rub|finish|top|enrich)`;
const ADVERB = String.raw`(?:then|also|lightly|generously|well|liberally|evenly|very\s+lightly|gently|finally|just)`;

const re = (s: string, f = 'gi') => new RegExp(s, f);
const hasNumber = (pre: string) => /\d|[½¼¾⅓⅔⅛]|\b(teaspoons?|tablespoons?|tsp|tbsp)\b/i.test(pre);
/** The vague words before a salt that a following pepper can take over ("a pinch of", "the"). */
const keepPre = (pre: string) => (hasNumber(pre) ? '' : pre.replace(/\beach\s+of\s+$/i, 'of ').replace(/\b(the\s+)?(remaining|rest of the|other half of the|reserved)\s+/i, '$1'));

/* ------------------------------------------------------------ the steps --- */

/** A sentence's span and its ending, so a clause removal can see both ends. */
function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z"“(*])/);
}

const CONNECT_LEFT = /(?:,\s*(?:and\s+then\s+|and\s+|then\s+)?|;\s*|\s+(?:and\s+then|and|then|or)\s+)$/i;
const CONNECT_RIGHT = /^(?:\s*,\s*(?:and\s+then\s+|and\s+|then\s+|or\s+)?|\s*;\s*|\s+(?:and\s+then|and|then)\s+)/i;
const END_RIGHT = /^\s*(?:[.!?:]|\)|$)/;
const START_LEFT = /^(?:\s*(?:\*\*[^*]+\*\*\s*)?(?:(?:then|finally|lastly|now|and|next|to\s+finish|at\s+the\s+end)\s*,?\s+)?)$/i;

/**
 * Remove the span [a, b) of a sentence as a clause: its connectors close up around it ("bring to
 * the boil, salt it, then add" → "bring to the boil, then add"); a sentence left with nothing to
 * do is dropped.
 */
function cutClause(s: string, a: number, b: number): string {
  const left = s.slice(0, a);
  const right = s.slice(b);
  const l = CONNECT_LEFT.exec(left);
  const r = CONNECT_RIGHT.exec(right);
  const atStart = START_LEFT.test(left);
  const atEnd = END_RIGHT.test(right);
  if (atStart && atEnd) return '';
  if (atStart && r) {
    const rest = right.slice(r[0].length);
    // "Salt the cucumber and cabbage lightly": the "and" joins objects, not clauses.
    if (/^\s*and\s+$/i.test(r[0]) && !new RegExp(`^${VERBS}\\b`, 'i').test(rest)) return s;
    // "Salt the water well; it brings out the flavour": the rest only explains the salt.
    if (/^(?:it|this|that|which)\b/i.test(rest)) return '';
    return left.replace(/\s*(?:and|then)\s*,?\s*$/i, '') + (left.trim() ? rest : rest.charAt(0).toUpperCase() + rest.slice(1));
  }
  if (l && atEnd) return left.slice(0, l.index) + right;
  if (l && r) {
    const and = /\band\b/i.test(r[0]) || (/\band\b/i.test(l[0]) && !/\bthen\b/i.test(r[0]));
    const joiner = /\bthen\b/i.test(r[0]) ? r[0].replace(/^\s*(?:,\s*)?(?:and\s+)?/, ', ') : and ? ' and ' : /;/.test(r[0]) ? '; ' : ', ';
    return left.slice(0, l.index) + joiner + right.slice(r[0].length);
  }
  if (atStart) {
    // "Salt the fish fillets before frying them." keeps its time clause as a new sentence start.
    const rest = right.replace(/^\s*/, '');
    if (/^(?:before|after|while|when|once|until|as|so|to|for|and|immediately|straight|right|first|it|this|that|which)\b/i.test(rest)) return '';
    // "Salt the milk in a pot and bring it to the boil": no safe rewrite, left for the author.
    // Anything else ("Salt it well inside and out") has no safe rewrite: left for the author.
    return s;
  }
  return left.replace(/\s+$/, '') + right;
}

/** One rewrite: every match of `pattern`, rightmost first so indices hold, cut as a clause. */
function cutAll(s: string, pattern: RegExp): string {
  const spans = [...s.matchAll(pattern)].map((m) => [m.index!, m.index! + m[0].length]);
  for (const [a, b] of spans.reverse()) s = cutClause(s, a, b);
  return s;
}

const RULES = {
  saltedWater: re(String.raw`(,\s*)?(?:(?:very|quite|lightly|well|generously|heavily|liberally|amply|properly|plenty\s+of)[\s-]+)?(?:salted|salty|salt)(?=,?\s+(?:(?:boiling|hot|cold|warm|fresh|simmering|cooking|rapidly\s+boiling|gently\s+simmering|boiled|beaten)\s+)*(?:water|egg|eggs)\b)\s*,?\s*`),
  saltedBoiling: re(String.raw`\b(boiling|hot|simmering)\s*,?\s+(?:(?:lightly|well|generously)[\s-]+)?salted\s+(water)\b`),
  // "salt it", "salt the water", "lightly salt the aubergine", "salt both sides", "salt lightly"
  verbSalt: re(String.raw`(?<!\b(?:don't|do\s+not|never|not|without|no\s+need\s+to)\s+(?:${ADVERB}\s+)*)(?:(?:${ADVERB})\s+)*(?<![\w-]|\b(?:don't|do\s+not|never|not|without|to)\s)salt\s+(?:(?:both|each|all)\s+sides?\s+of\s+the\s+[\w-]+(?:\s+(?!and\b|then\b|with\b)[\w-]+)?|it|them|this|these|everything|each\s+side|both\s+sides|both\s+halves|one\s+half|all\s+over|between\s+the\s+slices|[\d.,]+\s*(?:ml|l|litres?|liters?)\s+(?:of\s+)?water|the\s+[\w-]+(?:\s+(?!and\b|then\b|with\b|to\b|before\b|for\b|until\b|in\b|on\b|so\b|after\b|while\b|once\b|when\b|lightly\b|well\b|generously\b|again\b|at\b)[\w-]+){0,5})(?:\s+(?:lightly|well|generously|liberally|evenly|all\s+over|on\s+(?:all|both)\s+sides|on\s+each\s+side|to\s+taste|again|first))*(?:\s+with\s+${NP})?(?:\s+(?:once\s+it\s+boils|when\s+it\s+boils))?`),
  verbSaltBare: re(String.raw`(?:(?:${ADVERB})\s+)*(?<=(?:^|[,;:(]\s*|\b(?:and|then|or)\s+|\*\*\s*))salt\s+(?:lightly|well|generously|liberally|to\s+taste|evenly)\b(?:\s+(?:lightly|well|generously|to\s+taste|evenly))*(?:\s+with\s+${NP})?(?:\s+(?:once\s+it\s+boils|when\s+it\s+boils|if\s+needed))?`),
  saltParen: re(String.raw`\s*\((?:about|around|roughly|approx\.?|use|i\.e\.|that\s+is)?\s*[^()]*?\bsalt\b(?:\s+(?:per|to|for)\s+[^()]*)?\)`),
  parenTail: re(String.raw`,\s*${NP}(?=\))`),
  parenHead: re(String.raw`\(${NP},\s*`),
  pepperAfterComma: re(String.raw`,\s*${NP}\s*(?:and|&)\s+(?=${PEPPER})`),
  pepperHead: re(String.raw`${NP}\s*(?:and|&|,)\s+(?=${PEPPER})`),
  pepperEach: /\b(pinch|teaspoon|tsp|little|bit) each of (?=(?:(?:freshly|coarsely) )?(?:(?:ground|cracked) )?(?:(?:black|white) )?pepper\b(?!\s+and\b))/gi,
  listMiddle: re(String.raw`,\s*${NP}\s*,\s*`),
  listCommaAnd: re(String.raw`,\s*${NP}\s+(?:and|&)\s+(?!${VERBS}\b)`),
  listCommaVerb: re(String.raw`,\s*${NP}(?=\s+and\s+${VERBS}\b)`),
  listTail: re(String.raw`,\s+((?:(?!\b(?:${VERBS}|in|into|on|onto|over|to|with|from|for|at|by|meanwhile|about|for)\b)[^,;:.()])+?),?\s+(?:and|&)\s+${NP}`),
  andSalt: re(String.raw`\s+(?:and|&|plus)\s+${NP}${TAIL}`),
  listHeadAnd: re(String.raw`${NP}\s+(?:and|&)\s+(?!(?:${VERBS}|the\s+pepper)\b)`),
  listHeadComma: re(String.raw`${NP},\s+(?!(?:${VERBS})\b)(?=[^.;]*\b(?:and|&|or)\b)`),
  or: re(String.raw`(?:\s+or\s+${NP}|${NP}\s+or\s+)`),
  seasonTo: re(String.raw`(?:if\s+needed,\s+)?(?:(?:${ADVERB})\s+)*season(?:\s+(?:lightly|well|generously|to\s+taste|again|everything|it|them|both\s+sides|the\s+[^,.;]{1,40}?))*\s+with\s+${NP}${TAIL}`),
  clause: re(String.raw`(?:(?:${ADVERB})\s+)*(?:${CLAUSE_VERB}(?:\s+(?:in|over|on|into))?|${SALTING_VERB}(?:\s+(?:it|them|everything|both\s+sides|each\s+side|all\s+over|lightly|generously|well|evenly|the\s+[^,.;]{1,40}?))*?\s+with)\s+${NP}${TAIL}(?:\s+(?:in|into|to|over|on)\s+(?:the|it|them|each|both)\b(?:\s+(?!and\b|then\b|until\b|before\b)[\w-]+){0,3}(?=\s*(?:[,.;:!?)]|$|\s+(?:and|then)\b)))?`),
  addSaltTo: re(String.raw`\badd\s+${NP}\s+to\s+(the\s+[^,.;]+?)\s+and\s+(whisk|beat|mix|stir|blend)\b`),
  withSalt: re(String.raw`\s+(?:with|plus)\s+${NP}${TAIL}`),
  adjustSeasoning: /^(?:taste(?:,| and)\s+)?(?:adjust|check)\s+the\s+seasoning\s*[.!]?$/i,
};

/** Tidy the seams a removal leaves. */
function tidy(s: string): string {
  return s
    .replace(/\bthe\s+the\b/gi, 'the')
    .replace(/\ba\s+the\b/gi, 'the')
    .replace(/\b(and|or|with|of)\s+\1\b/gi, '$1')
    .replace(/\(\s*(?:,\s*)?\)/g, '')
    .replace(/\(\s*,\s*/g, '(')
    .replace(/\s*,\s*\)/g, ')')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*([.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^\s*[,;]\s*/, '')
    .replace(/\s+(?:and|or|with)([.!?;])$/i, '$1')
    .trim();
}

const SALT_WORD = /(?<![\w-])(?:salt|salted|salting|fleur de sel)(?![\w-])/i;

/** One sentence rewritten without salt; '' when nothing is left to do. */
function saltFreeSentence(sentence: string): string {
  if (!SALT_WORD.test(sentence) && !/\bwell-salted\b/i.test(sentence)) return sentence;
  let s = sentence;
  s = s.replace(RULES.saltedBoiling, '$1 $2');
  s = s.replace(RULES.saltedWater, (m, comma) => (comma ? ' ' : ''));
  s = s.replace(/\bwell-salted\s+/gi, '');
  s = s.replace(/\b(?:salt\s+water|brine)\b(?=[^.]*\bpasta\b)/gi, 'water');
  s = s.replace(/\bsalted\s+and\s+peppered\b/gi, 'peppered');
  s = s.replace(RULES.saltParen, '');
  s = s.replace(re(String.raw`\s+seasoned\s+with\s+${NP}`), '');
  s = s.replace(/\s+except\s+(?:for\s+)?the\s+salt\b/gi, '');
  s = s.replace(RULES.addSaltTo, (_m, _pre, _core, obj, verb) => `${verb} ${obj}`);
  s = cutAll(s, RULES.verbSalt);
  s = cutAll(s, RULES.verbSaltBare);
  s = s.replace(RULES.parenTail, '');
  s = s.replace(RULES.parenHead, '(');
  s = s.replace(RULES.pepperAfterComma, (_m, pre) => ` and ${keepPre(pre)}`);
  s = s.replace(RULES.pepperHead, (_m, pre) => keepPre(pre));
  s = s.replace(RULES.pepperEach, '$1 of ');
  s = s.replace(RULES.listMiddle, ', ');
  s = s.replace(RULES.listCommaAnd, ' and ');
  s = s.replace(RULES.listCommaVerb, '');
  s = s.replace(RULES.listTail, (m, item) => ` and ${item}`);
  s = s.replace(RULES.listHeadAnd, (_m, pre) => (/\bthe\s*$/i.test(pre) ? 'the ' : ''));
  s = s.replace(RULES.listHeadComma, (_m, pre) => (/\bthe\s*$/i.test(pre) ? 'the ' : ''));
  s = s.replace(RULES.or, '');
  s = cutAll(s, RULES.seasonTo);
  s = s.replace(RULES.andSalt, '');
  s = cutAll(s, RULES.clause);
  s = s.replace(RULES.withSalt, '');
  s = tidy(s);
  if (!s || /^(?:\*\*[^*]+\*\*\s*)?(?:(?:then|finally|now)\s+)?(?:taste(?:\s+(?:the|it|again)(?:\s+[\w-]+)?)?(?:\s+and)?|then|finally|lastly|and|season|to\s+finish)?\W*$/i.test(s)) return '';
  if (RULES.adjustSeasoning.test(s) && sentence !== s) return '';
  // A "taste" left without its seasoning: "stir in the herbs, taste and season with salt".
  s = s.replace(/,\s+(?:and\s+)?taste([.!?])$/i, '$1');
  if (/^(?:at\s+the\s+end|finally|then|if\s+(?:needed|necessary)),?(?:\s+taste)?\W*$/i.test(s.replace(/[.!?]$/, ''))) return '';
  // "The cheese is salty, so salt the water sparingly": the sentence was only about salt.
  if (/,?\s+so\W*$/i.test(s)) return '';
  if (!/[.!?:)"”*]$/.test(s) && /[.!?]$/.test(sentence)) s += sentence.slice(-1);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A method step without salt: '' when the step only salted. */
/** Black salt (kala namak) and its spellings, kept out of every salt rule. */
const BLACK_SALT = /\b(?:kala\s+namak\s+black\s+salt|black\s+salt(?:\s*\(kala\s+namak\))?|kala\s+namak)\b/gi;

export function saltFreeStep(step: string): string {
  // Black salt is set aside before the rewrite and put back after it.
  const kept: string[] = [];
  const masked = step.replace(BLACK_SALT, (m) => `\u0000${kept.push(m) - 1}\u0000`);
  if (!kept.length) return saltFreeStepUnmasked(step);
  const out = saltFreeStepUnmasked(masked);
  // A rewrite that would cut the black salt out with the plain salt leaves the step as written.
  if (kept.some((_k, i) => !out.includes(`\u0000${i}\u0000`))) return step;
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)]);
}

function saltFreeStepUnmasked(step: string): string {
  if (!SALT_WORD.test(step) && !/\bwell-salted\b/i.test(step)) return step;
  const lead = /^\s*(?:\*\*[^*]+\*\*:?\s*)?/.exec(step)![0];
  const sentences = splitSentences(step.slice(lead.length)).map(saltFreeSentence).filter(Boolean);
  const body = sentences.join(' ');
  if (!body.trim() || /^\W*$/.test(body)) return '';
  return lead + body;
}

/**
 * The phrases that still name salt in a text: compounds and dish words that are not an
 * instruction to salt ("unsalted", "salted caramel", "salted peanuts", "salty") are left out.
 */
export function saltMentions(text: string): string[] {
  return [...text.matchAll(/[^.;]*(?<![\w-])(?:salt|salting|fleur de sel)(?![\w-])[^.;]*/gi)].map((m) => m[0].trim());
}

/* ---------------------------------------------------- salt that does a job --- */

/**
 * Salt stays where it does a cooking job rather than season. `saltTechnique` reads a method and
 * returns its technique sentences, each with its kind:
 *   - brine: a brine or curing liquid of salt and water ("a brine of 2 litres of water and 120 g
 *     salt", "dissolve 140 g salt in 2 litres of water");
 *   - draw: salt that draws water out of a food before it rests, drains or is squeezed ("salt
 *     lightly, leave for 10 minutes, then squeeze out the excess liquid"; a labneh left to drain
 *     with salt; "the salt draws excess water out");
 *   - crust: a salt crust or the salt layer of wrinkled potatoes (papas arrugadas);
 *   - rim: a salted glass rim;
 *   - glaze: salted water brushed on a bake;
 *   - pickle: salt in a pickling liquid or a quick pickle ("set aside to pickle");
 *   - preserve: every non-seasoning salt sentence of a recipe whose title names a salt
 *     preservation (cured, gravlax, fermented, sauerkraut, kimchi, preserved, salt crust).
 * A sentence that seasons ("season", "to taste", "adjust", "salt and pepper") is never a
 * technique, nor one that says not to salt. Within a step that holds a brine, draw, crust or
 * preserve sentence, the step's other salt sentences that do not season belong to the same job
 * ("mix the vegetables with the salt. … The salt draws excess water out").
 */
export type SaltTechniqueKind = 'brine' | 'draw' | 'crust' | 'rim' | 'glaze' | 'pickle' | 'preserve';

export interface SaltTechniqueUse {
  /** Index of the step in the method. */
  step: number;
  /** Index of the sentence in the step. */
  sentence: number;
  kind: SaltTechniqueKind;
  text: string;
}

const NAMES_SALT = /(?<![\w-])(?:salt|salted|salting|fleur de sel)(?![\w-])|\bsalt[- ](?:crust\w*|layer|water|rim(?:med)?)\b/i;
const SEASONS = /\bseason\w*\b|\bto taste\b|\badjust\w*\b|\b(?:salt|salted)\s*(?:,|and|&|or)\s*(?:\w+\s+){0,3}pepper\b|\bpepper\s*(?:,|and|&)\s*(?:\w+\s+){0,2}salt\b/i;
/** The seasoning verbs alone: a preservation's salt-and-pepper cure still does its job. */
const SEASON_WORD = /\bseason\w*\b|\bto taste\b|\badjust\w*\b/i;
const NOT_SALTING = /\b(?:don'?t|do not|never|no need to|without|instead of)\b[^.;]{0,30}\bsalt/i;
const COOKS_IN_WATER = /\b(?:boiling|simmering|hot|cooking|pasta)\s+(?:salted\s+)?water\b|\bsalted\s+(?:boiling\s+)?water\b|\bpour\w*\b[^.;]{0,30}\bwater\s+over\b/i;
/** A rest that gives the salt time to work ("leave for 10 minutes", "let stand", "set aside"). */
const REST = /\b(?:leave|left|stand|standing|sit|set\s+aside)\b|(?<!\bthe\s)\brest\b(?!\s+of\b)/i;
/** Water leaving the food: released, drawn, squeezed, blotted, poured off or drained away. */
const OUTCOME =
  /\b(?:releas\w*|draws?|drawing|weep\w*|blot\w*|pour\s+off|drain\s+off|to\s+drain|sieve|colander|cheesecloth)\b|\bpat\w*\s+(?:\w+\s+){0,3}dry\b|(?<!\bfreshly\s)\bsqueez\w*\b(?!\s+(?:in\b|over\b|the\s+(?:lemon|lime|orange)|(?:fresh\s+)?(?:lemon|lime|orange|citrus|juice)))|\bexcess\s+(?:liquid|water|moisture|juices?)\b/i;
/** Water leaving the food without a rest: squeezed out, blotted, poured off, patted dry. */
const OUTCOME_NOW = /\bsqueez\w*\s+out\b|\bblot\w*\b|\bpour\s+off\b|\bpat\w*\s+(?:\w+\s+){0,3}dry\b/i;
const DRAW_SAYS =
  /\bsalt\b[^.;]{0,30}\bdraws?\b|\bdraws?\s+out\b[^.;]{0,40}\bsalt\b|\bsalting\s+and\s+(?:draining|squeezing|pressing)\b|\brinse\w*\s+(?:off|away|out)\s+the\s+salt\b|\bsalt\s+is\s+rinsed\b|\bof\s+(?:it|the\s+salt)\s+is\s+rinsed\b|\bsqueez\w*\s+(?:out\s+)?the\s+salted\b/i;
const BRINE =
  /(?<!\b(?:olive|pickle|pickling|caper|gherkin|feta|jalape\w*|chickpea|cucumber|jar|the\s+jar's)\s)\bbrin(?:e|ed|es|ing)\b|\bdissolv\w*\b[^.;]{0,40}\bsalt\b[^.;]{0,30}\b\d+(?:[.,]\d+)?\s*(?:l|litres?|liters?)\b|\b\d+\s*g\s+(?:of\s+)?(?:\w+\s+)?salt\s+(?:and|in|with)\s+(?:\d+(?:[.,]\d+)?\s*(?:ml|l|litres?|liters?)\s+(?:of\s+)?)?water\b|\bsalt\s+(?:in|into)\s+(?:the\s+)?\d+(?:[.,]\d+)?\s*(?:l|litres?|liters?)\b|\b\d+(?:[.,]\d+)?\s*(?:ml|l|litres?|liters?)\s+(?:of\s+)?water\s+(?:and|with)\s+\d+\s*g\s+(?:of\s+)?(?:\w+\s+)?salt\b/i;
/** A labneh or yogurt hung to drain with its salt. */
const HUNG = /\b(?:cheesecloth|muslin|labneh)\b/i;
const CRUST = /\bsalt[- ]crust\w*|\bcrust\s+of\s+salt\b|\bsalt\s+layer\b|\bwrinkl\w*|\barrugad\w*/i;
const RIM = /\brim(?:s|med)?\b/i;
const GLAZE = /\bsalt\b[^.;]{0,30}\bwater\b[^.;]{0,40}\bbrush\w*|\bbrush\w*\b[^.;]{0,40}\bsalt(?:ed)?\s+water\b/i;
const PICKLE = /\bto\s+pickle\b|\bpickling\b|\bfor\s+the\s+pickle\b|\bquick[- ]pickl\w*|\bpickle\s+(?:liquid|brine)\b/i;
const CURE = /\bcur(?:e|es|ed|ing)\b|(?<!pre-)\bferment\w*/i;
/** A title that names a salt preservation: its method's salt does that job. */
const PRESERVE_TITLE = /\b(?:salt[- ]?(?:preserved|cured|crust(?:ed)?|baked)|cured|gravlax|(?:lacto[- ]?)?fermented|preserved)\b|^(?:homemade\s+)?(?:sauerkraut|kimchi)(?:\s+with\b|\s*\(|\s*$)/i;


export function saltTechnique(steps: readonly string[], title = ''): SaltTechniqueUse[] {
  const split = steps.map(splitSentences);
  const preserve = PRESERVE_TITLE.test(title);
  // A brine the method names later ("pour the hot brine over the tofu") is the water the salt dissolved in.
  const brineLater = steps.some((st) => /\bbrine\b/i.test(st));
  const uses: SaltTechniqueUse[] = [];
  split.forEach((sentences, si) => {
    const found = new Map<number, SaltTechniqueKind>();
    sentences.forEach((s, i) => {
      if (!NAMES_SALT.test(s) || NOT_SALTING.test(s)) return;
      const seasons = SEASONS.test(s);
      const next = sentences[i + 1] ?? split[si + 1]?.[0] ?? '';
      // What follows the first salt mention, through the next sentence: the rest and the water leaving.
      const after = `${s.slice(s.search(NAMES_SALT))} ${next}`;
      let kind: SaltTechniqueKind | null = null;
      if (HUNG.test(`${s} ${next}`) && /\b(?:drain|drip|hang)\w*/i.test(after)) kind = 'draw';
      else if (seasons && !(preserve && !SEASON_WORD.test(s))) kind = null;
      else if (RIM.test(s)) kind = 'rim';
      else if (GLAZE.test(s)) kind = 'glaze';
      else if (CRUST.test(s)) kind = 'crust';
      else if (!COOKS_IN_WATER.test(s) && (BRINE.test(s) || CURE.test(s))) kind = 'brine';
      else if (/\bbrin(?:e|ed|ing)\b/i.test(s) || (/\bdissolv\w*/i.test(s) && (/\bsoak\w*|\bbrine\b/i.test(after) || (/\bwater\b/i.test(s) && brineLater)))) kind = 'brine';
      else if (PICKLE.test(s)) kind = 'pickle';
      else if (preserve) kind = 'preserve';
      else if (DRAW_SAYS.test(s)) kind = 'draw';
      else if (!COOKS_IN_WATER.test(s) && ((REST.test(after) && OUTCOME.test(after)) || OUTCOME_NOW.test(s.slice(s.search(NAMES_SALT))))) kind = 'draw';
      if (kind) found.set(i, kind);
    });
    // The step's other non-seasoning salt sentences belong to its brine, draw, crust or preservation.
    const job = [...found.values()].find((k) => k === 'brine' || k === 'draw' || k === 'crust' || k === 'preserve');
    if (job)
      sentences.forEach((s, i) => {
        if (!found.has(i) && NAMES_SALT.test(s) && !SEASONS.test(s) && !NOT_SALTING.test(s)) found.set(i, job);
      });
    for (const [i, kind] of [...found].sort((a, b) => a[0] - b[0])) uses.push({ step: si, sentence: i, kind, text: sentences[i] });
  });
  return uses;
}

/**
 * A method without its seasoning salt, step for step ('' for a step that only salted): each step
 * goes through `saltFreeStep`, except the technique sentences `saltTechnique` finds, which stay
 * as written.
 */
export function saltFreeMethod(steps: readonly string[], title = ''): string[] {
  const uses = saltTechnique(steps, title);
  return steps.map((step, si) => {
    const kept = new Set(uses.filter((u) => u.step === si).map((u) => u.sentence));
    if (!kept.size) return saltFreeStep(step);
    return splitSentences(step)
      .map((s, i) => (kept.has(i) ? s : saltFreeStep(s)))
      .filter((s) => s.trim())
      .join(' ');
  });
}

/* ------------------------------------------------------- the ingredients --- */

export interface SaltCheckLine {
  raw: string;
  item?: string | null;
  fdcId?: number | null;
}

/** Folded ingredient words, accent-free. */
const foldText = (t: string | null | undefined) => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The line's food is salt itself: a salt record, or an item that names salt and no other food. */
export function isSaltLine(line: SaltCheckLine): boolean {
  const item = foldText(line.item ?? line.raw);
  if (/\bblack salt\b|\bkala namak\b/.test(`${item} ${foldText(line.raw)}`)) return false;
  if (line.fdcId != null && SALT_RECORDS.has(line.fdcId) && /\bsalt\b|\bfleur de sel\b|\bkala namak\b/.test(item)) return true;
  const core = item
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[,;].*$/, ' ')
    .replace(/\b(?:for|to)\b.*$/, ' ')
    .replace(/^[\s\d.,/½¼¾⅓⅔⅛+-]*(?:(?:tsp|tbsp|teaspoons?|tablespoons?|g|grams?|pinch(?:es)?|dash(?:es)?|a|an|of|and|some|little|more|extra)\s+)*/g, '')
    .trim();
  return /^(?:(?:fine|coarse|flaky|flaked|sea|kosher|table|rock|himalayan|pink|celtic|grey|gray|iodi[sz]ed|non-iodi[sz]ed|black|kala namak|celery|garlic|onion|herb|herbal|seasoned|smoked|maldon|cooking|mineral|pure)\s+)*(?:salt(?:\s+(?:flakes|crystals))?|fleur de sel)(?:\s+(?:and|&)\s+(?:[\d.,/½¼¾⅓⅔⅛]+(?:\s*[-–]\s*[\d.,/½¼¾⅓⅔⅛]+)?\s*(?:tsp|tbsp|teaspoons?|tablespoons?|g|grams?|pinch(?:es)?|dash(?:es)?)?\.?\s+(?:of\s+)?)?(?:freshly\s+)?(?:ground\s+|cracked\s+)?(?:black\s+|white\s+)?pepper)?$/.test(core);
}

/**
 * The pepper half of a combined "salt and pepper" line, as its own line text
 * ("salt and black pepper, to taste" → "black pepper, to taste"; "1 tsp salt and ½ tsp black
 * pepper" → "½ tsp black pepper"), or null when the line is salt only. An amount in front of
 * the salt belongs to the salt, or to both when the pepper has none of its own, so it is dropped
 * rather than handed to the pepper ("2 tbsp salt and pepper" → "pepper").
 */
export function pepperOfSaltLine(raw: string): string | null {
  const m =
    /^(.*?)\b(?:(?:fine|coarse|flaky|sea|kosher|himalayan|pink)\s+)*salt\s*(?:and|&|,)\s+((?:[\d.,/½¼¾⅓⅔⅛]+(?:\s*[-–]\s*[\d.,/½¼¾⅓⅔⅛]+)?\s*(?:tsp|tbsp|teaspoons?|tablespoons?|g|grams?|pinch(?:es)?|dash(?:es)?)?\.?\s+(?:of\s+)?)?(?:freshly\s+)?(?:ground\s+|cracked\s+)?(?:black\s+|white\s+)?pepper\b.*)$/i.exec(
      raw,
    );
  if (!m) return null;
  const lead = keepPre(m[1]);
  return (lead + m[2]).trim();
}

/** A line that names the job its salt does ("120 g salt, for the brine", "sea salt, for the rim"). */
const LINE_JOB = /\b(?:brin(?:e|ing)|crust|rim|cur(?:e|ing)|salting|pickl\w*|glaze|draw\w*)\b/i;
const LINE_SEASONS = /\bto taste\b|\bfor seasoning\b|\bto season\b|\bas needed\b/i;

/**
 * The salt lines a method with a salt technique keeps (indices into `lines`); none when the
 * method only seasons. The lines that name their job (in the text, note or group: brine, crust,
 * rim, cure, salting, pickle, glaze) when any does; else every salt line that is not a "to taste"
 * line; else the first salt line, which then supplies the technique.
 */
export function saltLinesToKeep(
  lines: readonly (SaltCheckLine & { note?: string | null; group?: string | null })[],
  steps: readonly string[],
  title = '',
): Set<number> {
  if (!saltTechnique(steps, title).length) return new Set();
  const salt = lines.map((l, i) => (isSaltLine(l) ? i : -1)).filter((i) => i >= 0);
  const text = (i: number) => `${lines[i].raw} ${lines[i].note ?? ''} ${lines[i].group ?? ''}`;
  const named = salt.filter((i) => LINE_JOB.test(text(i)));
  if (named.length) return new Set(named);
  const measured = salt.filter((i) => !LINE_SEASONS.test(text(i)));
  return new Set(measured.length ? measured : salt.slice(0, 1));
}
