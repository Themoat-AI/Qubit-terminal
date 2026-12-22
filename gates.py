SQRT2 = 2 ** 0.5
def probability(amplitude):
    return amplitude ** 2


def format_state(name, a, b):
    return f"|{name}⟩ = {a:.2f}|0⟩  {b:+.2f}|1⟩"


def print_report(title, name, a, b):
    prob_zero = probability(a)
    prob_one = probability(b)
    total = prob_zero + prob_one

    print(title)
    print(format_state(name, a, b))
    print(f"P(0) = {prob_zero:.2f}")
    print(f"P(1) = {prob_one:.2f}")
    print(f"Total probability = {total:.2f}")


def apply_x(a, b):
    return b, a




def apply_z(a,b):
    return a, -b

def apply_h(a, b):
    new_a = (a + b) / SQRT2
    new_b = (a - b) / SQRT2
    return new_a, new_b
