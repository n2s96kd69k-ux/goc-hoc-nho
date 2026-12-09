"""Versioned reference solvers. Each uses the independently supplied original."""
import ast
import math
import sympy as sp
from .formula import Formula, FormulaError, bounded

VERSION = "1"
SUPPORTED = {
    "expression": "Arithmetic, algebra, functions, sequences and ordered vectors via an independent expression",
    "derivative": "Symbolic derivative of a real polynomial in the first declared variable",
    "antiderivative": "Check an antiderivative by differentiating it and comparing with the original integrand",
    "linear-root": "Unique root of a degree-one polynomial in the first variable",
    "combination": "Independent integer binomial coefficient using the two declared variables",
    "logic": "Boolean expression using comparisons and and/or/not",
    "linear-system": "Two linear equations via an exact independent matrix solver",
    "statistics-mean": "Mean of an input list via exact arithmetic",
    "binomial-probability": "Exact recurrence for a binomial experiment of up to 50 trials",
    "critical-points": "Real critical points of a polynomial of degree at most five",
    "solution-set": "Finite real solution sets of a univariate polynomial of degree 1 to 4",
}


class Unsupported(ValueError):
    pass


def prepare(settings):
    solver = settings["referenceSolverId"]
    variables = settings["variables"]
    if solver not in SUPPORTED:
        raise Unsupported("No reference solver registered for this problem type")
    logic = solver == "logic"
    candidate = Formula(settings["candidateExpression"], variables, logic)
    reference = None
    if solver not in {"combination","binomial-probability"}:
        reference = Formula(settings["referenceExpression"], variables, logic)
        if solver in {"expression", "logic"} and ast.dump(candidate.tree) == ast.dump(reference.tree):
            raise Unsupported("Provide an independent reference formulation")
    if solver == "combination" and len(variables) != 2:
        raise Unsupported("Combination uses two inputs n and k")
    if solver == "binomial-probability" and len(variables) != 3:
        raise Unsupported("Binomial probability uses n, k and p in this order")
    return candidate, reference


def polynomial(formula, bindings, name, maximum):
    symbol = sp.Symbol(name, real=True)
    source = formula.run(bindings | {name: symbol})
    try:
        poly = sp.Poly(source, symbol)
    except sp.PolynomialError as error:
        raise Unsupported("Reference requires a polynomial") from error
    if not 0 <= poly.degree() <= maximum:
        raise Unsupported("Reference polynomial degree outside supported range")
    return poly, symbol


def solve(solver, reference, bindings, variables):
    if solver in {"expression", "logic", "antiderivative"}:
        return reference.run(bindings)
    if solver == "combination":
        n, k = (bindings[key] for key in variables)
        if n.denominator != 1 or k.denominator != 1 or not 0 <= k <= n <= 500:
            raise Unsupported("Combination requires integers 0 ≤ k ≤ n ≤ 500")
        return sp.Integer(math.comb(int(n), int(k)))
    if solver == "binomial-probability":
        n, k, p = (bindings[key] for key in variables)
        if n.denominator != 1 or k.denominator != 1 or not 0 <= k <= n <= 50 or not 0 <= p <= 1:
            raise Unsupported("Requires integers 0 ≤ k ≤ n ≤ 50 and 0 ≤ p ≤ 1")
        probability = sp.Rational(p.numerator, p.denominator)
        distribution = [sp.S.One]
        for _ in range(int(n)):
            distribution = [(distribution[i] if i < len(distribution) else 0)*(1-probability)
                            +(distribution[i-1] if i > 0 else 0)*probability
                            for i in range(len(distribution)+1)]
        return bounded(distribution[int(k)])
    if solver == "statistics-mean":
        values = reference.run(bindings)
        if not isinstance(values,tuple) or not values or any(isinstance(x,tuple) for x in values):
            raise Unsupported("Requires a nonempty numeric list")
        return bounded(sum(values)/len(values))
    if solver == "linear-system":
        values = reference.run(bindings)
        if not isinstance(values,tuple) or len(values)!=6 or any(isinstance(x,tuple) for x in values):
            raise Unsupported("Requires [a,b,c,d,e,f] for ax+by=c and dx+ey=f")
        a,b,c,d,e,f = values
        matrix = sp.Matrix([[a,b],[d,e]])
        if matrix.det()==0:
            raise Unsupported("No unique solution")
        return bounded(tuple(matrix.inv()*sp.Matrix([c,f])))
    name = variables[0]
    poly, _ = polynomial(reference,bindings,name,4 if solver=="solution-set" else 5 if solver=="critical-points" else 12)
    if solver=="critical-points":
        poly=poly.diff()
        if poly.is_zero:
            raise Unsupported("Constant functions have no finite set of critical points")
        if poly.degree() == 0:
            return tuple()
    if solver == "derivative":
        return bounded(poly.diff().eval(bindings[name]))
    if solver == "linear-root":
        if poly.degree() != 1:
            raise Unsupported("No unique linear root")
        return bounded(-poly.nth(0) / poly.nth(1))
    if poly.degree() == 0:
        raise Unsupported("Degenerate equation")
    roots = sp.polys.polytools.real_roots(poly, multiple=True, radicals=False)
    return tuple(dict.fromkeys(roots))
