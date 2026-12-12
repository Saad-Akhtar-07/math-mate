"""Answer-leak heuristic on LaTeX and plain text."""

from backend.app.tutoring.leak_guard import answer_tokens, leaks, normalise, without_student_text


def test_normalise_latex_and_spacing():
    assert normalise('$p = 62$') == 'p=62'
    assert normalise(r'$x=-\dfrac{1}{6}$') == 'x=-1/6'
    assert normalise(r'$\left(3c\right)(2a - 9)$') == '(3c)(2a-9)'


def test_tokens_drop_qualifiers_short_values_and_printed_numbers():
    assert answer_tokens('$p=62$.', 'Tanish pays $9.10 for 5 bars and 8 packets.') == ('p=62', '62')
    assert answer_tokens('$3c(2a-9)$ or $-3c(9-2a)$, final answer.') == ('3c(2a-9)', '-3c(9-2a)')
    assert answer_tokens('$(-2,-16)$.') == ('(-2,-16)',)
    assert answer_tokens('$x=3$') == ('x=3',)
    assert answer_tokens('$12$', 'A box costs 12 dollars.') == ()


def test_leaks_match_standalone_tokens_only():
    tokens = answer_tokens('$p=62$.')
    assert leaks('So $p = 62$ is the value.', tokens)
    assert leaks('You should get 62 here.', tokens)
    assert not leaks('There are 620 apples.', tokens)
    assert not leaks('Try p = 6 first.', tokens)


def test_tokens_the_student_wrote_may_be_confirmed():
    tokens = answer_tokens('$p=62$.')
    assert without_student_text(tokens, 'I think p = 62?') == ()
    assert without_student_text(tokens, 'p = 302') == tokens


def test_the_same_number_in_another_notation_leaks():
    assert leaks(r'You should get $\frac{1}{2}$.', answer_tokens('$0.5$'))
    assert leaks('It is 0.75 here.', answer_tokens(r'$\frac{3}{4}$'))
    assert leaks('That is 25000.', answer_tokens(r'$2.5 \times 10^{4}$'))
    assert leaks('You get 1.5 litres.', answer_tokens(r'$1\frac{1}{2}$'))
    assert leaks('So x is 12.', answer_tokens('$x = 12$'))
    assert leaks('So $x$ is 3.', answer_tokens('$x = 3$'))


def test_the_same_expression_in_another_order_leaks():
    assert leaks('You get $10s + 5r$.', answer_tokens('$5r + 10s$'))
    assert leaks('So $(x - 3)(x + 2)$.', answer_tokens('$(x+2)(x-3)$'))
    assert leaks(r'It is $\frac{x}{2} - 3$.', answer_tokens('$-3 + 0.5x$'))


def test_equal_value_alone_is_not_a_leak():
    # Working with the same value as the answer is not the answer, and arithmetic is never worked out.
    tokens = answer_tokens('$5r + 10s$', 'Simplify $6r + 7s - r + 3s$.')
    assert not leaks('Start from $6r + 7s - r + 3s$ and collect the $r$ terms: $5r + 7s + 3s$.', tokens)
    assert not leaks(r'Work out $3 \times 4$ first, then $7 + 5$.', answer_tokens('$12$'))
    assert not leaks('Look at step 2, then try x = 5.', answer_tokens('$0.5$'))


def test_a_form_in_the_question_or_the_students_work_is_not_protected():
    tokens = answer_tokens('$0.75$', r'Write $\frac{3}{4}$ as a decimal.')
    assert not leaks(r'What does the 4 in $\frac{3}{4}$ tell you?', tokens)
    assert leaks('It is 0.75.', tokens)
    tokens = without_student_text(answer_tokens('$0.5$'), 'I got 1/2')
    assert not leaks(r'Yes, $\frac{1}{2}$ is right.', tokens)
    assert leaks('It is 0.5.', tokens)


def test_unreadable_maths_has_no_form():
    assert answer_tokens(r'$40^\circ$')[0].form is None
    assert answer_tokens('$(-2,-16)$')[0].form is None
    assert not leaks(r'Try $\frac{1}{0}$ and $9^{9^{9^{9}}}$ and ((((.', answer_tokens('$0.5$'))
