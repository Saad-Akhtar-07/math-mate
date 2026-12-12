"""Recognise the same answer written another way, for the answer guard.

The guard matches the answer as text. This module adds its *form*, so 0.5 and
1/2, 0.75 and 3/4, 25000 and 2.5 x 10^4, or 5r + 10s and 10s + 5r count as one
answer. A small bounded parser (never eval) builds SymPy objects with automatic
simplification switched off and with sums and products in one fixed order.

Two pieces of maths share a form only when they are the same number, or the
same expression apart from the order of its terms and factors. Equal value is
deliberately not enough: in a "simplify" or "factorise" question the question
itself and every correct line of working have the same value as the answer.
For the same reason arithmetic is never worked out: 3 x 4 is not 12.

Maths that cannot be parsed has no form, and the guard then matches text only.
"""

import re
from functools import lru_cache

from sympy import Add, Integer, Mul, Pow, Rational, Symbol, pi, srepr

MAX_LEXEMES = 60        # longest piece of maths that is parsed
MAX_DIGITS = 12         # longest number that is read
MAX_TEN_POWER = 30      # largest power of ten folded into a standard-form number

_LEXEME = re.compile(r'(?P<num>\d+(?:\.\d+)?)|(?P<cmd>\\[a-z]+|\\.)|(?P<word>[a-z]+)'
                     r'|(?P<op>[-+*/^=(){},])|(?P<space>\s+)|(?P<other>.)', re.S)
_SYMBOLS = (('×', '*'), ('·', '*'), ('−', '-'), ('÷', '/'), ('π', '\\pi '), ('²', '^2'), ('³', '^3'))
_FRACTIONS = ('\\frac', '\\dfrac', '\\tfrac')
_TIMES = ('\\times', '\\cdot')
_IGNORED = ('\\left', '\\right', '\\displaystyle', '\\mathbf', '\\mathrm', '\\,', '\\;', '\\!', '\\ ')
_BREAK = ('break', None)
_SPLITS = (_BREAK, ('op', '='), ('op', ','))
_OPEN, _CLOSE = ('op', '{'), ('op', '}')


def _is_number(expression):
    return isinstance(expression, Rational)


def _ordered(kind, parts):
    if len(parts) == 1:
        return parts[0]
    return kind(*sorted(parts, key=srepr), evaluate=False)


def _flat(kind, parts):
    return [item for part in parts for item in (part.args if isinstance(part, kind) else [part])]


def _add(terms):
    return _ordered(Add, _flat(Add, terms))


def _mul(factors):
    factors = _flat(Mul, factors)
    negative = sum(factor == -1 for factor in factors) % 2
    factors = [factor for factor in factors if factor != -1]
    if negative:
        # A minus sign joins the first number, so x - 5r and -5r + x share a form.
        index = next((i for i, factor in enumerate(factors) if _is_number(factor)), None)
        if index is None:
            factors.append(Integer(-1))
        else:
            factors[index] = -factors[index]
    if len(factors) == 2:
        # Standard form is one number: 2.5 x 10^4 is 25000.
        for number, power in (factors, factors[::-1]):
            if (_is_number(number) and isinstance(power, Pow) and power.base == 10
                    and power.exp.is_Integer and abs(power.exp) <= MAX_TEN_POWER):
                return number * Integer(10) ** int(power.exp)
    return _ordered(Mul, factors) if factors else Integer(1)


def _neg(expression):
    return -expression if _is_number(expression) else _mul([Integer(-1), expression])


def _div(top, bottom):
    if _is_number(bottom):
        if bottom == 0:
            raise ValueError('division by zero')
        return top / bottom if _is_number(top) else _mul([top, 1 / bottom])
    return _mul([top, Pow(bottom, Integer(-1), evaluate=False)])


def _whole(item):
    return item[0] == 'num' and '.' not in item[1]


class _Parser:
    """Recursive descent over one piece of maths. Raises ValueError on anything unexpected."""

    def __init__(self, items):
        self.items, self.at = items, 0

    def peek(self):
        return self.items[self.at] if self.at < len(self.items) else (None, None)

    def take(self):
        item = self.peek()
        self.at += 1
        return item

    def expect(self, item):
        if self.take() != item:
            raise ValueError('unexpected symbol')

    def expr(self):
        terms = [self.term()]
        while self.peek() in (('op', '+'), ('op', '-')):
            sign = self.take()[1]
            term = self.term()
            terms.append(term if sign == '+' else _neg(term))
        return _add(terms)

    def term(self):
        factors = [self.unary()]
        while True:
            item = self.peek()
            if item == ('op', '*'):
                self.take()
                factors.append(self.unary())
            elif item == ('op', '/'):
                self.take()
                factors[-1] = _div(factors[-1], self.unary())
            elif item[0] in ('var', 'frac', 'sqrt') or item in (('op', '('), _OPEN):
                factors.append(self.power())    # 5r, 2(x + 1), (x + 2)(x - 3)
            else:
                return _mul(factors)

    def unary(self):
        if self.peek() == ('op', '-'):
            self.take()
            return _neg(self.unary())
        if self.peek() == ('op', '+'):
            self.take()
            return self.unary()
        return self.power()

    def power(self):
        base = self.atom()
        if self.peek() == ('op', '^'):
            self.take()
            return Pow(base, self.unary(), evaluate=False)
        return base

    def group(self):
        self.expect(_OPEN)
        inner = self.expr()
        self.expect(_CLOSE)
        return inner

    def mixed_fraction(self):
        """The fraction part of a mixed number after a whole number: 1 1/2 or 1\\frac{1}{2}."""
        ahead = self.items[self.at:self.at + 7]
        if (len(ahead) == 7 and ahead[0][0] == 'frac' and ahead[1] == _OPEN and _whole(ahead[2])
                and ahead[3] == _CLOSE and ahead[4] == _OPEN and _whole(ahead[5]) and ahead[6] == _CLOSE):
            self.at += 7
            return _div(_number(ahead[2][1]), _number(ahead[5][1]))
        if len(ahead) >= 3 and _whole(ahead[0]) and ahead[1] == ('op', '/') and _whole(ahead[2]):
            self.at += 3
            return _div(_number(ahead[0][1]), _number(ahead[2][1]))
        return None

    def atom(self):
        kind, value = item = self.take()
        if kind == 'num':
            number = _number(value)
            fraction = self.mixed_fraction() if _whole(item) else None
            return number if fraction is None else number + fraction
        if kind == 'var':
            return pi if value == 'pi' else Symbol(value)
        if kind == 'frac':
            top = self.group()
            return _div(top, self.group())
        if kind == 'sqrt':
            return Pow(self.group(), Rational(1, 2), evaluate=False)
        if item == ('op', '('):
            inner = self.expr()
            self.expect(('op', ')'))
            return inner
        if item == _OPEN:
            inner = self.expr()
            self.expect(_CLOSE)
            return inner
        raise ValueError('unexpected symbol')


def _number(text):
    if len(text) > MAX_DIGITS:
        raise ValueError('number too long')
    return Rational(text)


def _clean(text):
    text = (text or '').lower()
    for old, new in _SYMBOLS:
        text = text.replace(old, new)
    return text


def _is_word(text, match):
    """In a sentence, a lone "a" or "I" is a word, not a variable."""
    before, after = match.start(), match.end()
    return (match.group() in ('a', 'i') and (before == 0 or text[before - 1].isspace())
            and (after == len(text) or text[after].isspace()))


def _lex(text, maths):
    """Symbols of one stretch of text. Inside $...$ two letters are a product; in a sentence they are a word."""
    items = []
    for match in _LEXEME.finditer(text):
        kind, value = match.lastgroup, match.group()
        if kind == 'space':
            continue
        if kind in ('num', 'op'):
            items.append((kind, value))
        elif kind == 'cmd' and value in _FRACTIONS:
            items.append(('frac', None))
        elif kind == 'cmd' and value == '\\sqrt':
            items.append(('sqrt', None))
        elif kind == 'cmd' and value == '\\pi':
            items.append(('var', 'pi'))
        elif kind == 'cmd' and value in _TIMES:
            items.append(('op', '*'))
        elif kind == 'cmd' and value == '\\div':
            items.append(('op', '/'))
        elif kind == 'cmd' and value in _IGNORED:
            continue
        elif kind == 'word' and len(value) <= (2 if maths else 1) and (maths or not _is_word(text, match)):
            items.extend(('var', letter) for letter in value)
        else:
            items.append(_BREAK)
    return items


def _pieces(items):
    """Stretches of maths between words, equals signs and commas."""
    piece = []
    for item in [*items, _BREAK]:
        if item in _SPLITS:
            if piece:
                yield piece
            piece = []
        else:
            piece.append(item)


def _trim(piece):
    """Drop a dangling operator left by the sentence around the maths, as in "x-axis"."""
    while piece and piece[-1][0] == 'op' and piece[-1][1] in '+-*/^({':
        piece = piece[:-1]
    while piece and piece[0][0] == 'op' and piece[0][1] in '+*/^)}':
        piece = piece[1:]
    return piece


def _parse(piece):
    if not piece or len(piece) > MAX_LEXEMES:
        return None
    parser = _Parser(piece)
    try:
        expression = parser.expr()
    except (ValueError, TypeError, ZeroDivisionError, RecursionError):
        return None
    return expression if parser.at == len(piece) else None


@lru_cache(maxsize=2048)
def form(token):
    """The form of one answer token, or None when it cannot be compared reliably.

    A single letter or a single digit is too common in any reply to count as the answer.
    """
    items = _lex(_clean(token), maths=True)
    if not items or any(item in _SPLITS for item in items):
        return None
    expression = _parse(items)
    if expression is None or isinstance(expression, Symbol) or expression is pi:
        return None
    if expression.is_Integer and 0 <= expression < 10:
        return None
    return srepr(expression)


@lru_cache(maxsize=512)
def forms(text):
    """The form of every piece of maths in a reply, a question or a student's work."""
    found = set()
    for index, stretch in enumerate(_clean(text).split('$')):
        for piece in _pieces(_lex(stretch, maths=index % 2 == 1)):
            expression = _parse(_trim(piece))
            if expression is not None:
                found.add(srepr(expression))
    return frozenset(found)
