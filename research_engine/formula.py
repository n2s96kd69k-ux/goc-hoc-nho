"""A closed arithmetic expression language. Python syntax is read as data."""
import ast
import operator
from fractions import Fraction
import re

import sympy as sp


class FormulaError(ValueError):
    pass


BINARY = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
          ast.Div: operator.truediv, ast.Pow: operator.pow}
COMPARE = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt,
           ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge}
FUNCTIONS = {"sqrt": sp.sqrt, "abs": sp.Abs}
NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,23}\Z")
RATIONAL = re.compile(r"-?\d{1,12}(?:/\d{1,12}|\.\d{1,12})?\Z")


def rational(value):
    if not isinstance(value, str) or not RATIONAL.fullmatch(value):
        raise FormulaError("Invalid rational value")
    try:
        return Fraction(value)
    except ZeroDivisionError as error:
        raise FormulaError("Zero denominator") from error


def bounded(value):
    if isinstance(value, (tuple, list)):
        return tuple(bounded(x) for x in value)
    if value in (sp.nan, sp.zoo, sp.oo, -sp.oo):
        raise ArithmeticError("Undefined result")
    if isinstance(value, sp.Rational) and max(abs(int(value.p)).bit_length(), int(value.q).bit_length()) > 512:
        raise ArithmeticError("Result exceeds numeric limit")
    return value


def exponent(node):
    sign = -1 if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub) else 1
    raw = node.operand if sign == -1 else node
    if not isinstance(raw, ast.Constant) or type(raw.value) is not int or abs(raw.value) > 12:
        raise FormulaError("Power must have a literal integer exponent between -12 and 12")
    return sign * raw.value


class Formula:
    def __init__(self, source, variables, logic=False):
        if not isinstance(source, str) or not source.strip() or len(source) > 1200:
            raise FormulaError("Missing or oversized expression")
        self.source = source.strip()
        self.variables = set(variables)
        self.logic = logic
        try:
            tree = ast.parse(self.source, mode="eval")
        except (SyntaxError, ValueError, RecursionError) as error:
            raise FormulaError("Unsupported expression syntax") from error
        if sum(1 for _ in ast.walk(tree)) > 110:
            raise FormulaError("Expression is too complex")
        self.tree = tree.body
        self.validate(self.tree, 0)

    def validate(self, node, depth):
        if depth > 13:
            raise FormulaError("Expression is too deep")
        recurse = lambda item: self.validate(item, depth + 1)
        if isinstance(node, ast.Constant):
            if type(node.value) is bool and self.logic:
                return
            if type(node.value) in (int, float):
                rational(ast.get_source_segment(self.source, node))
                return
        if isinstance(node, ast.Name) and node.id in self.variables:
            return
        if isinstance(node, ast.BinOp) and type(node.op) in BINARY:
            recurse(node.left)
            recurse(node.right)
            if isinstance(node.op, ast.Pow):
                exponent(node.right)
            return
        if isinstance(node, ast.UnaryOp) and (type(node.op) in (ast.USub, ast.UAdd) or
                                              self.logic and isinstance(node.op, ast.Not)):
            recurse(node.operand)
            return
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in FUNCTIONS and len(node.args) == 1 and not node.keywords:
            recurse(node.args[0])
            return
        if isinstance(node, (ast.List, ast.Tuple)) and not self.logic and len(node.elts) <= 12:
            for element in node.elts:
                recurse(element)
            return
        if self.logic:
            if isinstance(node, ast.Compare) and len(node.ops) == 1 and type(node.ops[0]) in COMPARE:
                recurse(node.left)
                recurse(node.comparators[0])
                return
            if isinstance(node, ast.BoolOp) and type(node.op) in (ast.And, ast.Or):
                for value in node.values:
                    recurse(value)
                return
        raise FormulaError("Operation or variable not permitted")

    def run(self, bindings):
        def visit(node):
            if isinstance(node, ast.Constant):
                if type(node.value) is bool:
                    return node.value
                value = rational(ast.get_source_segment(self.source, node))
                return sp.Rational(value.numerator, value.denominator)
            if isinstance(node, ast.Name):
                value = bindings[node.id]
                return sp.Rational(value.numerator, value.denominator) if isinstance(value, Fraction) else value
            if isinstance(node, ast.BinOp):
                return bounded(BINARY[type(node.op)](visit(node.left), visit(node.right)))
            if isinstance(node, ast.UnaryOp):
                value = visit(node.operand)
                return not bool(value) if isinstance(node.op, ast.Not) else -value if isinstance(node.op, ast.USub) else value
            if isinstance(node, ast.Call):
                return bounded(FUNCTIONS[node.func.id](visit(node.args[0])))
            if isinstance(node, ast.Compare):
                return bool(COMPARE[type(node.ops[0])](visit(node.left), visit(node.comparators[0])))
            if isinstance(node, ast.BoolOp):
                values = (bool(visit(value)) for value in node.values)
                return all(values) if isinstance(node.op, ast.And) else any(values)
            return tuple(visit(element) for element in node.elts)
        return visit(self.tree)

    def polynomial_syntax(self):
        return all(isinstance(node, (ast.Expression, ast.Name, ast.Load, ast.Constant, ast.BinOp, ast.UnaryOp,
            ast.Add, ast.Sub, ast.Mult, ast.Pow, ast.USub, ast.UAdd)) and
            not (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow) and exponent(node.right) < 0)
            for node in ast.walk(self.tree))

    @property
    def operations(self):
        return sum(isinstance(n, (ast.BinOp, ast.UnaryOp, ast.Call)) for n in ast.walk(self.tree))
