"""Detect the final answer in student-facing text before it is shown.

This is a documented heuristic with two checks. Text: both sides are normalised
(LaTeX delimiters, spacing around operators, simple fractions) and the answer is
matched as a standalone token. Form: the same number in another notation, or the
same expression with its terms in another order, is matched through
`equivalence` (SymPy). A false positive only swaps the reply for a safe template.

The form check only ever adds to the text check. It is switched off for an
answer whose form is printed in the question or already written by the student
("write 3/4 as a decimal"), so the tutor can still quote those.
"""

import re

from . import equivalence

_QUALIFIERS = re.compile(r'\b(final answer|oe|cao|isw|nfww|www|or better|seen|only|accept|allow|ft)\b', re.I)
_PIECES = re.compile(r'\s+or\s+|;|,(?![^()]*\))|\band\b')
_SIMPLE = re.compile(r'-?\d+(?:\.\d+)?|[a-z]')


class Token(str):
    """An answer token as text, with the form that spots it written another way (None: text only)."""

    form = None

    def __new__(cls, text, form=None):
        token = super().__new__(cls, text)
        token.form = form
        return token


def _fraction(match):
    # Brackets keep (x+1)/2 apart from x+1/2; a plain number or letter needs none.
    top, bottom = (part if _SIMPLE.fullmatch(part.strip()) else f'({part})' for part in match.groups())
    return f'{top}/{bottom}'


def normalise(text):
    text = (text or '').lower()
    text = re.sub(r'\\(left|right|displaystyle)\b', '', text)
    text = re.sub(r'\\[dt]frac', r'\\frac', text)
    text = re.sub(r'(\d)\s*\\frac\{(\d+)\}\{(\d+)\}', r'\1 \2/\3', text)   # mixed number: 1 1/2, not 11/2
    text = re.sub(r'\\frac\{([^{}]+)\}\{([^{}]+)\}', _fraction, text)
    for old, new in (('$', ''), ('\\,', ' '), ('\\ ', ' '), ('\\times', '*'), ('\\cdot', '*'), ('×', '*'), ('−', '-')):
        text = text.replace(old, new)
    text = re.sub(r'\b([a-z])\s+(?:is equal to|equals|is)\s+(?=-?\d)', r'\1=', text)   # "x is 3" states x=3
    text = re.sub(r'\s*([=+\-*/^(),{}<>])\s*', r'\1', text)
    return re.sub(r'\s+', ' ', text).strip()


def contains(normalised_text, token):
    return re.search(rf'(?<![a-z0-9.\\]){re.escape(token)}(?![a-z0-9])', normalised_text) is not None


def answer_tokens(answer, prompt_text=''):
    """Distinctive forms of the final answer, excluding values printed in the question."""
    prompt = normalise(prompt_text)
    printed = equivalence.forms(prompt_text or '')
    tokens = []
    for piece in _PIECES.split(answer or ''):
        piece = normalise(_QUALIFIERS.sub('', piece)).strip(' .')
        if not re.search(r'\d|\^|\\|[a-z]\(', piece):
            continue
        for candidate in [piece] + ([piece.split('=')[-1]] if '=' in piece else []):
            candidate = candidate.strip(' .')
            if len(candidate) >= 2 and candidate not in tokens and not contains(prompt, candidate):
                form = equivalence.form(candidate)
                tokens.append(Token(candidate, None if form in printed else form))
    return tuple(tokens)


def without_student_text(tokens, *student_texts):
    # A student who has already written the answer may hear it confirmed.
    written = ' '.join(text for text in student_texts if text)
    seen, shown = normalise(written), equivalence.forms(written)
    return tuple(Token(token) if getattr(token, 'form', None) in shown else token
                 for token in tokens if not contains(seen, token))


def leaks(text, tokens):
    normalised = normalise(text)
    if any(contains(normalised, token) for token in tokens):
        return True
    wanted = {token.form for token in tokens if getattr(token, 'form', None)}
    return bool(wanted) and not wanted.isdisjoint(equivalence.forms(text or ''))
