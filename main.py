
from gates import print_report, apply_x, apply_z, apply_h, SQRT2


half = 1 / SQRT2   
print("=" * 30)
print("QUBIT LAB v0.1".center(30))
print("=" * 30)
print()

print_report("Qubit 1", "ψ", 0.6, 0.8)
print()
print_report("Qubit 2 (superposition)", "φ", half, half)
print()
print_report("Qubit 3", "χ", 1.0, 0.0)
print()
print_report("Qubit 4", "ω", 0.0, 1.0)
x_a, x_b = apply_x(1.0, 0.0)
print_report("Qubit 3 after X gate", "χ", x_a, x_b)
print()

h_a, h_b = apply_h(1.0, 0.0)
print_report("Qubit 5 after H gate", "η", h_a, h_b)
print()

z_a, z_b = apply_z(0.6, 0.8)
print_report("Qubit 1 after Z gate", "ψ", z_a, z_b)
print("=" * 30)
