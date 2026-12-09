"""Verify an explicit tutor question with the local, closed math language."""

import ast
from fractions import Fraction
import os
import re
import subprocess
import sys
import unicodedata


if __name__ == "__main__":
    # The parent also enforces a wall clock limit. Set limits before loading SymPy.
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2, 512 * 1024**2))
    resource.setrlimit(resource.RLIMIT_CPU, (3, 4))


import sympy as sp

from .experiment import compare
from .formula import Formula, FormulaError, exponent
from .protocol import encode, parse, sha
from .solvers import Unsupported, polynomial, solve


QUESTION = "ghn-tutor-question/1"
REPORT = "ghn-tutor-verification/1"
MAX_PACKET_BYTES = 64_000
FIELDS = {"responseId": 120, "questionId": 120, "originalText": 3000, "originalLatex": 1600,
          "claimedAnswer": 2000, "claimedDomain": 1200, "sharedContext": 4000}
FLAGS = {"confirmed": True, "hasStructuredFacts": False}
REQUIRED = {"schema", "responseId", "questionId", "originalText", "originalLatex", "claimedAnswer"}
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,120}\Z")
INSTRUCTIONS = {
    "derivative": r"(?:(?:(?:hay\s+)?(?:tinh|tim)\s+)?dao\s+ham(?:\s+cua)?(?:\s+ham\s+so)?|find\s+(?:the\s+)?derivative(?:\s+of)?|differentiate)",
    "domain": r"(?:(?:(?:hay\s+)?tim\s+|xac\s+dinh\s+)?(?:tap|mien)\s+xac\s+dinh(?:\s+cua)?(?:\s+ham\s+so)?|find\s+(?:the\s+)?domain(?:\s+of)?)",
    "linear": r"(?:giai(?:\s+phuong\s+trinh)?|tim\s+x|solve(?:\s+(?:the\s+)?equation)?)",
    "arithmetic": r"(?:tinh(?:\s+gia\s+tri(?:\s+cua)?(?:\s+bieu\s+thuc)?)?|calculate|evaluate)",
}
GIVEN_DERIVATIVE = re.compile(
    r"(?:cho\s+ham\s+so|given)\s+(.+?)[.?!]\s+(?:(?:hay\s+)?(?:tinh|tim)\s+dao\s+ham"
    r"(?:\s+cua\s+ham\s+so(?:\s+da\s+cho)?)?|differentiate\s+it)\s*[.?!]?\Z", re.DOTALL,
)
MATH = str.maketrans({"−": "-", "–": "-", "×": "*", "·": "*", "⋅": "*", "÷": "/", "≤": "<=", "≥": ">=",
                      "²": "^2", "³": "^3", "∞": "inf"})
LATEX = {r"\cdot": "*", r"\times": "*", r"\div": "/", r"\ge": ">=", r"\geq": ">=",
         r"\le": "<=", r"\leq": "<=", r"\infty": "inf", r"\in": "∈"}
X = sp.Symbol("x", real=True)


class Incomplete(ValueError):
    pass


def validate_packet(packet):
    if not isinstance(packet, dict) or packet.get("schema") != QUESTION:
        raise ValueError("Unexpected tutor question schema")
    if not REQUIRED <= packet.keys() or packet.keys() - (FIELDS.keys() | FLAGS.keys() | {"schema"}):
        raise ValueError("Invalid tutor question fields")
    for key in FIELDS.keys() & packet.keys():
        value = packet[key]
        if not isinstance(value, str) or len(value) > FIELDS[key]:
            raise ValueError(f"Invalid {key}")
        value.encode("utf-8")
    if not IDENTIFIER.fullmatch(packet["responseId"]) or not IDENTIFIER.fullmatch(packet["questionId"]):
        raise ValueError("Invalid tutor question identifiers")
    if any(type(packet[key]) is not bool for key in FLAGS.keys() & packet.keys()):
        raise ValueError("Invalid tutor question flags")
    return packet


def report(packet, status, reason, answer="", domain=""):
    identity = [packet.get(key, "") for key in
                ("responseId", "questionId", "originalText", "originalLatex", "claimedAnswer", "claimedDomain", "sharedContext")]
    identity.extend(packet.get(key, default) for key, default in FLAGS.items())
    return {"schema": REPORT, "responseId": packet["responseId"], "questionId": packet["questionId"],
            "status": status, "reason": reason, "expectedAnswer": answer, "expectedDomain": domain,
            "questionChecksum": sha(encode(identity)), "source": "LOCAL_PYTHON", "assurance": "UNVERIFIED"}


def math_text(source):
    source = source.strip().translate(MATH)
    if len(source) > 550:
        raise Unsupported("expression-too-long")
    for left, right in (("$$", "$$"), ("$", "$"), (r"\(", r"\)"), (r"\[", r"\]")):
        if source.startswith(left) and source.endswith(right) and len(source) > len(left) + len(right):
            source = source[len(left):-len(right)].strip()
            break
    source = re.sub(r"\\(?:left|right)(?=[()[\]{}|.])", "", source)
    source = re.sub(r"\\[A-Za-z]+", lambda match: LATEX.get(match[0], match[0]), source)
    source = re.sub(r"\\[,;! ]", " ", source)
    source = re.sub(r"\^\s*\{([+-]?\d+)\}", r"^(\1)", source)
    fraction = re.compile(r"\\(?:dfrac|tfrac|frac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}")
    radical = re.compile(r"\\sqrt\s*\{([^{}]+)\}")
    for _ in range(8):
        folded = radical.sub(r"sqrt(\1)", fraction.sub(r"((\1)/(\2))", source))
        if folded == source:
            break
        source = folded
    source = re.sub(r"√\s*\(", "sqrt(", source).replace("^", "**")
    source = re.sub(r"(?<=[0-9)])\s*(?=(?:x\b|sqrt\b|abs\b|\())", "*", source)
    source = re.sub(r"(?<=\bx)\s*(?=\()", "*", source)
    return source.strip()


def extract(source):
    # Use NFC for positions in the original and preserve math symbols during extraction.
    source = unicodedata.normalize("NFC", source.strip().rstrip("?。").strip())
    folded = "".join(c for c in unicodedata.normalize("NFD", source.casefold()) if not unicodedata.combining(c))
    folded = folded.replace("đ", "d")
    for kind, instruction in INSTRUCTIONS.items():
        prefix = re.match(instruction + r"(?=$|[\s:：])\s*[:：]?\s*", folded)
        if prefix:
            return kind, source[prefix.end():].strip()
    given = GIVEN_DERIVATIVE.fullmatch(folded)
    if given:
        return "derivative", source[given.start(1):given.end(1)]
    return "", source


def resolve_original(packet):
    text_kind, text = extract(packet["originalText"])
    latex_kind, latex = extract(packet["originalLatex"])
    if text_kind and latex_kind and text_kind != latex_kind:
        raise Incomplete("conflicting-originals")
    kind = text_kind or latex_kind
    sources = []
    for source in (text, latex):
        if source:
            source = re.sub(r"(?<=[0-9)}])\.$", "", source)
            if kind in {"derivative", "domain"}:
                source = re.sub(r"^(?:y|f\s*\(\s*x\s*\))\s*=\s*", "", source)
                source = re.sub(r"^(\$\$|\$|\\\(|\\\[)(?:y|f\s*\(\s*x\s*\))\s*=\s*", r"\1", source)
            sources.append(math_text(source))
    if not sources:
        raise Incomplete("missing-original-expression")
    if len(sources) == 2 and sources[0] != sources[1]:
        try:
            pairs = [[ast.dump(formula(part.strip(), ("x",)).tree) for part in source.split("=")] for source in sources]
        except FormulaError:
            raise Incomplete("conflicting-originals") from None
        if pairs[0] != pairs[1]:
            raise Incomplete("conflicting-originals")
    return kind, sources[0]


def formula(source, variables=()):
    source = re.sub(r"(?<=\d),(?=\d)", ".", source)
    if not re.fullmatch(r"(?:[0-9x+.*/()\s-]|sqrt|abs)+", source) or not re.search(r"[0-9x]", source):
        raise FormulaError("unrecognized-math-syntax")
    parsed = Formula(source, variables)
    if any(isinstance(node, (ast.Tuple, ast.List)) for node in ast.walk(parsed.tree)):
        raise FormulaError("requires-a-scalar-expression")
    return parsed


def subformula(value, node):
    return Formula(ast.get_source_segment(value.source, node), value.variables)


def checked_value(value, bindings):
    for node in ast.walk(value.tree):
        if isinstance(node, ast.BinOp) and (isinstance(node.op, ast.Div) or
                                           isinstance(node.op, ast.Pow) and exponent(node.right) <= 0):
            base = node.right if isinstance(node.op, ast.Div) else node.left
            if subformula(value, base).run(bindings).is_zero is not False:
                raise ArithmeticError("undefined-or-unproven-division-or-power")
        if isinstance(node, ast.Call) and node.func.id == "sqrt":
            if subformula(value, node.args[0]).run(bindings).is_nonnegative is not True:
                raise ArithmeticError("undefined-or-unproven-square-root")
    result = value.run(bindings)
    if result.is_real is not True or result.is_finite is not True:
        raise ArithmeticError("non-real-or-non-finite-result")
    return result


def polynomial_formula(value, maximum):
    # Reject expressions with possible holes even if SymPy could simplify them away.
    for node in ast.walk(value.tree):
        if isinstance(node, ast.Call):
            raise Unsupported("reference-is-not-a-polynomial")
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Div, ast.Pow)):
            if isinstance(node.op, ast.Div):
                guarded = node.right
            elif exponent(node.right) <= 0:
                guarded = node.left
            else:
                continue
            if any(isinstance(item, ast.Name) for item in ast.walk(guarded)):
                raise Unsupported("reference-has-a-variable-domain-restriction")
    if checked_value(value, {"x": X}) == 0:
        return sp.Poly(0, X)
    return polynomial(value, {}, "x", maximum)[0]


def radical_reference(value):
    node = value.tree
    factor = sp.S.One
    if isinstance(node, ast.UnaryOp):
        factor = -factor if isinstance(node.op, ast.USub) else factor
        node = node.operand
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mult):
        coefficient, node = (node.right, node.left) if isinstance(node.left, ast.Call) else (node.left, node.right)
        if any(isinstance(item, ast.Name) for item in ast.walk(coefficient)):
            return None
        factor *= checked_value(subformula(value, coefficient), {})
    if not isinstance(node, ast.Call) or node.func.id != "sqrt":
        return None
    linear = polynomial_formula(subformula(value, node.args[0]), 1)
    if not factor.is_Rational or not factor or linear.degree() != 1:
        raise Unsupported("square-root-must-have-nonzero-rational-coefficients-and-linear-radicand")
    return factor, linear.nth(1), linear.nth(0)


def compact(value):
    return str(value).replace(" ", "")


def term(value):
    return f"({value})" if value.q != 1 else str(value)


def radical_answer(factor, slope, intercept):
    linear = "x" if slope == 1 else "-x" if slope == -1 else f"{term(slope)}*x"
    if intercept:
        linear += ("+" if intercept > 0 else "-") + term(abs(intercept))
    return f"{term(factor*slope/2)}/sqrt({linear})"


def reference(kind, original):
    counted = re.fullmatch(r"(comb|binomial)\(([^()]*)\)", original)
    if counted and kind in {"", "arithmetic"}:
        fields = ("n", "k") if counted[1] == "comb" else ("n", "k", "p")
        arguments = counted[2].split(",")
        if len(arguments) != len(fields) or any(not item.strip() for item in arguments):
            raise Incomplete("missing-count-or-probability")
        values = [checked_value(formula(item.strip()), {}) for item in arguments]
        if not all(item.is_Rational for item in values):
            raise Unsupported("probability-inputs-must-be-rational")
        bindings = dict(zip(fields, (Fraction(int(item.p), int(item.q)) for item in values)))
        solver = "combination" if counted[1] == "comb" else "binomial-probability"
        expected = solve(solver, None, bindings, fields)
        return "arithmetic", expected, compact(expected), "", {}
    if kind == "linear" or not kind and "=" in original:
        sides = original.split("=")
        if len(sides) == 2 and not all(side.strip() for side in sides):
            raise Incomplete("missing-equation-side")
        if len(sides) != 2:
            raise Unsupported("requires-a-single-linear-equation")
        left, right = (formula(side.strip(), ("x",)) for side in sides)
        polynomial_formula(left, 12)
        polynomial_formula(right, 12)
        independent = formula(f"({left.source})-({right.source})", ("x",))
        expected = solve("linear-root", independent, {}, ("x",))
        return "linear", expected, f"x={compact(expected)}", "", {}
    if kind in {"derivative", "domain"}:
        value = formula(original, ("x",))
        radical = radical_reference(value)
        if radical:
            factor, slope, intercept = radical
            inequality = ">" if slope > 0 else "<"
            domain = f"x{inequality}{'=' if kind == 'domain' else ''}{-intercept/slope}"
            if kind == "domain":
                return kind, None, domain, domain, {}
            positive = sp.Symbol("u", positive=True)
            bindings = {"x": (positive - intercept) / slope}
            expected = sp.diff(factor * sp.sqrt(slope * X + intercept), X).subs(X, bindings["x"])
            return kind, expected, radical_answer(factor, slope, intercept), domain, bindings
        if kind == "domain":
            raise Unsupported("domain-verifier-requires-a-square-root-of-a-linear-expression")
        derivative = polynomial_formula(value, 12).diff().as_expr()
        return kind, derivative, compact(derivative), "", {"x": X}
    if kind not in {"", "arithmetic"}:
        raise Unsupported("unrecognized-question-type")
    expected = checked_value(formula(original), {})
    return "arithmetic", expected, compact(expected), "", {}


def domain_key(source):
    value = math_text(source)
    value = re.sub(r"^(?:[dD]\s*=\s*|x\s*∈\s*)", "", value)
    relation = re.fullmatch(r"x\s*([<>]=?)\s*(.+)", value)
    if relation:
        return relation[1], checked_value(formula(relation[2]), {})
    reversed_relation = re.fullmatch(r"(.+?)\s*([<>]=?)\s*x", value)
    if reversed_relation:
        bound, inequality = reversed_relation.groups()
        return inequality.translate(str.maketrans("<>", "><")), checked_value(formula(bound.strip()), {})
    interval = re.fullmatch(r"([\[(])\s*(.+)\s*[,;]\s*(.+)\s*([)\]])", value)
    if interval:
        left, lower, upper, right = interval.groups()
        if upper.strip() in {"inf", "+inf"} and right == ")":
            return (">=" if left == "[" else ">"), checked_value(formula(lower.strip()), {})
        if lower.strip() == "-inf" and left == "(":
            return ("<=" if right == "]" else "<"), checked_value(formula(upper.strip()), {})
    if re.fullmatch(r"(?:R|ℝ|\\mathbb\s*\{R\}|\(\s*-inf\s*[,;]\s*\+?inf\s*\))", value):
        return "real", None
    raise FormulaError("unrecognized-claimed-domain")


def expression_match(checked, expected):
    if compare(checked, expected)[0]:
        return True
    difference = sp.simplify(checked - expected)
    if difference.is_zero is not None:
        return difference.is_zero
    for point in (1, 2, 3):
        at_point = difference.subs({symbol: point for symbol in difference.free_symbols})
        if at_point.is_finite is True and at_point.is_zero is False:
            return False
    return None


def verify(packet):
    validate_packet(packet)
    if not packet.get("confirmed", True):
        return report(packet, "INCONCLUSIVE", "original-needs-confirmation")
    if packet.get("sharedContext", "").strip() or packet.get("hasStructuredFacts", False):
        return report(packet, "UNSUPPORTED", "additional-question-data-requires-review")
    try:
        kind, expected, answer, domain, bindings = reference(*resolve_original(packet))
    except (FormulaError, Unsupported) as error:
        return report(packet, "UNSUPPORTED", str(error))
    except (Incomplete, ArithmeticError, TypeError) as error:
        return report(packet, "INCONCLUSIVE", str(error))
    claimed_answer = packet["claimedAnswer"].strip()
    if not claimed_answer:
        return report(packet, "UNVERIFIED", "missing-claimed-answer", answer, domain)
    domains = [packet["claimedDomain"].strip()] if packet.get("claimedDomain", "").strip() else []
    try:
        if kind == "domain":
            matches = domain_key(claimed_answer) == domain_key(domain)
        else:
            claim = math_text(claimed_answer)
            if kind == "linear":
                claim = re.sub(r"^x\s*=\s*", "", claim)
            if kind == "derivative":
                claim, *inline_domains = re.split(r"(?:[,;]|\\quad)\s*(?=x\s*[<>])", claim, maxsplit=1)
                domains.extend(inline_domains)
                claim = re.sub(r"^(?:f'\(x\)|y')\s*=\s*", "", claim)
                claim = claim.strip()
            checked = checked_value(formula(claim, bindings), bindings)
            matches = expression_match(checked, expected)
        if matches and domains and kind in {"derivative", "domain"}:
            expected_domain = domain_key(domain) if domain else ("real", None)
            matches = all(domain_key(claim) == expected_domain for claim in domains)
    except (FormulaError, Unsupported, ArithmeticError, TypeError) as error:
        return report(packet, "INCONCLUSIVE", str(error), answer, domain)
    if matches is None:
        return report(packet, "INCONCLUSIVE", "symbolic-equality-undecided", answer, domain)
    if not matches:
        return report(packet, "MISMATCH", "claim-differs-from-independent-result", answer, domain)
    if domain and kind == "derivative" and not domains:
        return report(packet, "PARTIALLY_VERIFIED", "derivative-domain-not-claimed", answer, domain)
    return report(packet, "VERIFIED_RESULT", "independent-answer-match", answer, domain)


def verify_isolated(packet):
    validate_packet(packet)
    if os.name != "posix":
        return report(packet, "INCONCLUSIVE", "posix-resource-controls-unavailable")
    env = {key: os.environ[key] for key in ("PATH", "SYSTEMROOT", "LANG", "LC_ALL") if key in os.environ}
    try:
        child = subprocess.run([sys.executable, "-m", "research_engine.tutor"], input=encode(packet),
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
                               env=env, timeout=6, check=True)
        return parse(child.stdout)
    except subprocess.TimeoutExpired:
        return report(packet, "INCONCLUSIVE", "wall-time-limit")
    except (subprocess.CalledProcessError, ValueError, OSError):
        return report(packet, "INCONCLUSIVE", "verification-worker-unavailable-or-resource-limit")


if __name__ == "__main__":
    print(encode(verify(parse(sys.stdin.read(MAX_PACKET_BYTES + 1)))))
