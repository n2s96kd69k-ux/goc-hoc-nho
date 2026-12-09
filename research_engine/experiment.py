"""Run comparisons without treating empirical success as a proof."""
import math
import time
from fractions import Fraction
from collections import Counter
import sympy as sp
from .cases import domains, valid_case
from .formula import Formula, FormulaError, bounded
from .solvers import SUPPORTED, VERSION, Unsupported, prepare, solve, polynomial


COUNT_KEYS = ("generated","unique","valid","outside","invalid","evaluated","matches","mismatches","inconclusive","timeouts")
MAX_COUNTEREXAMPLES = 20


def compare(candidate, reference, absolute=0, relative=0, unordered=False):
    if isinstance(candidate, bool) or isinstance(reference, bool):
        return type(candidate) is type(reference) and candidate == reference, None
    if isinstance(candidate, tuple) or isinstance(reference, tuple):
        if not isinstance(candidate, tuple) or not isinstance(reference, tuple):
            return False, None
        if unordered:
            candidate, reference = tuple(sorted(set(candidate),key=sp.default_sort_key)), tuple(sorted(set(reference),key=sp.default_sort_key))
        return len(candidate) == len(reference) and all(compare(a,b,absolute,relative)[0] for a,b in zip(candidate,reference)), None
    if candidate == reference:
        return True, 0
    difference = sp.Abs(candidate-reference)
    if difference == 0 or difference.is_zero is True:
        return True, 0
    if not absolute and not relative:
        return False, str(difference)
    delta = float(difference.evalf(30))
    scale = max(float(sp.Abs(candidate).evalf(30)),float(sp.Abs(reference).evalf(30)))
    if not math.isfinite(delta) or not math.isfinite(scale):
        return False, str(difference)
    return delta <= max(absolute,relative*scale), delta


class Evaluation:
    def __init__(self, settings):
        self.settings = settings
        self.grids = domains(settings)
        self.candidate, self.reference = prepare(settings)
        self.condition = Formula(settings["applicabilityConditions"],settings["variables"],True) if settings["applicabilityConditions"] else None
        self.properties = [Formula(value,set(settings["variables"]) | {"result"},True) for value in settings.get("properties",[])]
        self.out = {**{key:0 for key in COUNT_KEYS}}
        self.coverage = Counter()
        self.analysis = {
            "integers": {"matches": 0, "mismatches": 0},
            "fractions": {"matches": 0, "mismatches": 0},
            "undefined": 0,
        }
        self.seen = set()
        self.counterexamples = []
        self.candidate_ns = 0
        self.reference_ns = 0
        self.reference_errors = Counter()

    def case(self, inputs):
        if not valid_case(inputs,self.grids):
            return "invalid", None, None, None, "invalid-input"
        try:
            if self.condition and not self.condition.run(inputs):
                return "outside", None, None, None, "outside"
        except (ArithmeticError,TypeError,ValueError):
            return "inconclusive", None, None, None, "condition-undefined"
        settings, solver = self.settings, self.settings["referenceSolverId"]
        started = time.perf_counter_ns()
        try:
            reference = solve(solver,self.reference,inputs,settings["variables"])
        except (Unsupported, ArithmeticError, TypeError, ValueError):
            return "inconclusive", None, None, None, "reference-unavailable"
        finally:
            self.reference_ns += time.perf_counter_ns()-started
        started = time.perf_counter_ns()
        try:
            if solver == "antiderivative":
                name = settings["variables"][0]
                polynomial_value, _ = polynomial(self.candidate,inputs,name,12)
                candidate=bounded(polynomial_value.diff().eval(inputs[name]))
            else:
                candidate = self.candidate.run(inputs)
        except (ArithmeticError,TypeError,ValueError,Unsupported):
            return "mismatches", reference, None, None, "candidate-undefined"
        finally:
            self.candidate_ns += time.perf_counter_ns()-started
        try:
            matches, delta = compare(candidate,reference,settings["absoluteTolerance"],settings["relativeTolerance"],solver in {"solution-set","critical-points"})
            property_ok = all(item.run(inputs | {"result":candidate}) for item in self.properties)
        except (ArithmeticError,TypeError,ValueError):
            return "inconclusive", reference, candidate, None, "comparison-undefined"
        return ("matches" if matches and property_ok else "mismatches"), reference,candidate,delta,(
            "property-failed" if not property_ok else "formula-difference" if not matches else "")

    def accept(self, strategy, inputs):
        self.out["generated"] += 1
        fingerprint = tuple(sorted(inputs.items()))
        if fingerprint in self.seen:
            return
        self.seen.add(fingerprint)
        self.out["unique"] += 1
        self.coverage[strategy] += 1
        status, expected, actual, delta, cause = self.case(inputs)
        self.out[status] += 1
        if status in ("matches","mismatches"):
            self.out["evaluated"] += 1
            if self.analysis is not None:
                group = "integers" if all(value.denominator == 1 for value in inputs.values()) else "fractions"
                self.analysis[group][status] += 1
                if cause == "candidate-undefined":
                    self.analysis["undefined"] += 1
        if status not in ("outside","invalid") and cause != "condition-undefined":
            self.out["valid"] += 1
        if status == "inconclusive":
            self.reference_errors[cause] += 1
        if status == "mismatches" and len(self.counterexamples)<MAX_COUNTEREXAMPLES:
            details = {"inputs":serialize_inputs(inputs),"expected":as_text(expected),"actual":as_text(actual),
                       "difference":as_text(delta),"reason":cause,"strategy":strategy,
                       "randomSeed":self.settings["randomSeed"],"referenceSolverVersion":VERSION,
                       "candidateExpression":self.settings["candidateExpression"],"referenceExpression":self.settings["referenceExpression"],
                       "applicabilityConditions":self.settings["applicabilityConditions"]}
            if strategy != "holdout":
                minimal = self.shrink(inputs,cause)
                if minimal != inputs:
                    details["minimalInputs"] = serialize_inputs(minimal)
            self.counterexamples.append(details)

    def shrink(self, inputs, cause):
        result = inputs.copy()
        for name in self.grids:
            low, _, step, _ = self.grids[name]
            for value in [Fraction(0),Fraction(1),Fraction(-1),low,inputs[name]/2]:
                candidate = result | {name:value}
                if (abs(value),value.denominator) >= (abs(result[name]),result[name].denominator):
                    continue
                if valid_case(candidate,self.grids) and self.case(candidate)[::4] == ("mismatches",cause):
                    result = candidate
        return result

    def report(self):
        rate = self.out["matches"]/self.out["evaluated"] if self.out["evaluated"] else None
        criteria = self.settings["acceptanceCriteria"]
        outcome = "FAILED" if self.out["mismatches"] else "INCONCLUSIVE"
        if outcome != "FAILED" and rate is not None and self.out["evaluated"] >= criteria["minEvaluated"] and rate >= criteria["minPassRate"]:
            missing = any(not self.coverage[name] for name in self.settings["testStrategies"])
            if not missing:
                outcome = "PASSED"
        return {"outcome":outcome,"counts":self.out, "coverage":dict(self.coverage),
                "counterexamples":self.counterexamples,"referenceErrors":dict(self.reference_errors),
                **({"analysis":self.analysis} if self.analysis is not None else {}),
                "passRate":rate,"benchmark":{"candidateNs":self.candidate_ns,"referenceNs":self.reference_ns,
                    "candidateOperations":self.candidate.operations,"referenceOperations":self.reference.operations if self.reference else None}}


def as_text(value):
    return None if value is None else str(value)[:320]


def serialize_inputs(values):
    return {key:str(value) for key,value in values.items()}


def evaluate_cases(settings, cases):
    evaluator=Evaluation(settings)
    for strategy, inputs in cases:
        evaluator.accept(strategy,inputs)
    return evaluator.report()


def symbolic_check(settings):
    solver=settings["referenceSolverId"]
    method="Exact polynomial coefficient comparison"
    assumptions={key:"real" for key in settings["variables"]}
    def verdict(status):
        return {"status":status,"method":method,"assumptions":assumptions}
    if solver not in {"expression","derivative","antiderivative"}:
        return verdict("UNSUPPORTED")
    try:
        candidate, reference=prepare(settings)
        if not candidate.polynomial_syntax() or not reference.polynomial_syntax():
            return verdict("UNKNOWN")
        symbols={name:sp.Symbol(name,real=True) for name in settings["variables"]}
        lhs,rhs=candidate.run(symbols),reference.run(symbols)
        if solver=="derivative":
            rhs=sp.diff(rhs,symbols[settings["variables"][0]])
        if solver=="antiderivative":
            lhs=sp.diff(lhs,symbols[settings["variables"][0]])
        difference=sp.Poly(lhs-rhs,*symbols.values())
        if difference.is_zero:
            return verdict("SYMBOLIC_MATCH")
        grids=domains(settings)
        middle={name:low+step*(size//2) for name,(low,_,step,size) in grids.items()}
        condition=Formula(settings["applicabilityConditions"],settings["variables"],True) if settings["applicabilityConditions"] else None
        for name,(low,_,step,size) in grids.items():
            for value in (low, middle[name], low+step*(size-1)):
                point=middle|{name:value}
                if condition and not condition.run(point):
                    continue
                if difference.eval({key:sp.Rational(val.numerator,val.denominator) for key,val in point.items()}) != 0:
                    return verdict("SYMBOLIC_MISMATCH")
        return verdict("UNKNOWN")
    except (Unsupported,FormulaError,ArithmeticError,TypeError,ValueError,sp.PolynomialError):
        return verdict("UNKNOWN")
