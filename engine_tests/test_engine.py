import pytest
from research_engine.formula import Formula, FormulaError
from research_engine.experiment import evaluate_cases, symbolic_check
from research_engine.cases import generate_cases

def spec(**overrides):
    base = dict(variables=["x"], variableDomains={"x": {"min": "-10000", "max": "10000", "step": "1/2"}},
        candidateExpression="x*x/x", referenceExpression="x", referenceSolverId="expression",
        applicabilityConditions="", sampleCount=100, randomSeed=18, absoluteTolerance=0, relativeTolerance=0,
        testStrategies=["boundary", "special", "random"], acceptanceCriteria={"minEvaluated": 90, "minPassRate": 1},
        resourceLimits={"wallSeconds": 30, "cpuSeconds": 25, "memoryMiB": 512},
        regressionCases=[], holdoutCases=[], properties=[])
    return base | overrides

@pytest.mark.parametrize("expression", ["__import__('os')", "x.__class__", "2 ** 1000000", "[x for x in x]", "open('/tmp/a')"])
def test_dsl_rejects_code(expression):
    with pytest.raises(FormulaError):
        Formula(expression, {"x"})

def test_rare_zero_counterexample_cannot_pass():
    settings = spec()
    cases = list(generate_cases(settings))
    assert cases == list(generate_cases(settings))
    out = evaluate_cases(settings, cases)
    assert out["outcome"] == "FAILED"
    assert any(item["inputs"] == {"x": "0"} for item in out["counterexamples"])
    assert out["counts"]["matches"] > 80
    assert symbolic_check(settings)["status"] == "UNKNOWN"

def test_explicit_conditions_exclude_zero():
    settings = spec(applicabilityConditions="x != 0")
    result = evaluate_cases(settings, list(generate_cases(settings)))
    assert result["counts"]["outside"] == 1
    assert result["outcome"] == "PASSED"

from fractions import Fraction
import sys
import sympy as sp
from research_engine.experiment import compare, Evaluation
from research_engine.protocol import PACKAGE, REPORT, encode, pack, sha, unpack, validate_package
from research_engine.runner import supervise, stop_flag


def payload(**overrides):
    snapshot=encode({"id":"method-demo","version":1})
    return validate_package({"experimentId":"fixture","methodId":"method-demo","methodVersion":1,
        "methodContentHash":sha(snapshot),"snapshot":snapshot,"referenceSolverVersion":"1","settings":spec(**overrides)})


def test_symbolic_derivative_and_passing_candidate():
    settings=spec(candidateExpression="3*x**2", referenceExpression="x**3",referenceSolverId="derivative",
                  testStrategies=["random"],sampleCount=1000)
    assert symbolic_check(settings)["status"]=="SYMBOLIC_MATCH"
    result=evaluate_cases(settings,list(generate_cases(settings)))
    assert result["outcome"]=="PASSED"
    assert result["counts"]["evaluated"]==1000


def test_tolerance_vectors_and_sets():
    assert compare(sp.Rational(1001,1000),sp.Integer(1),0.002)[0]
    assert not compare(sp.Rational(1001,1000),sp.Integer(1),0.0001)[0]
    assert compare((sp.Integer(1),sp.Integer(2)),(sp.Integer(2),sp.Integer(1)),unordered=True)[0]
    assert not compare((sp.Integer(1),),(sp.Integer(2),),unordered=True)[0]
    assert not compare((sp.Integer(1),sp.Integer(2)),(sp.Integer(2),sp.Integer(1)))[0]


def test_duplicates_low_coverage_and_reference_failure():
    settings=spec(variableDomains={"x":{"min":"0","max":"0","step":"1"}},candidateExpression="x",
                  referenceExpression="1/x",testStrategies=["random"])
    result=evaluate_cases(settings,list(generate_cases(settings)))
    assert result["counts"]["unique"]==1
    assert result["counts"]["generated"]>1
    assert result["counts"]["inconclusive"]==1
    assert result["outcome"]=="INCONCLUSIVE"


def test_holdout_keeps_origin_and_shrink_for_regular_cases():
    settings=spec(candidateExpression="x+1", referenceExpression="x",testStrategies=["holdout","regression"],
        holdoutCases=[{"x":"4"}],regressionCases=[{"x":"4"},{"x":"100"}])
    result=evaluate_cases(settings,list(generate_cases(settings)))
    assert result["outcome"]=="FAILED"
    assert result["counterexamples"][0]["strategy"]=="holdout"
    assert "minimalInputs" not in result["counterexamples"][0]
    assert result["counterexamples"][1]["minimalInputs"]=={"x":"0"}


def test_packet_identity_and_malformed_checksum():
    p=payload()
    bundle=pack(PACKAGE,p)
    assert unpack(bundle,PACKAGE)==p
    with pytest.raises(ValueError,match="checksum"):
        unpack(bundle|{"payload":bundle["payload"]+" "},PACKAGE)
    with pytest.raises(ValueError,match="identity"):
        validate_package(p|{"methodVersion":2})


def test_real_worker_pause_resume_and_cancel(tmp_path):
    p=payload(sampleCount=400)
    checkpoint=tmp_path/"pause"
    checksum=pack(PACKAGE,p)["sha256"]
    value=supervise(p,checksum,checkpoint,notify=lambda _:stop_flag(checkpoint,"pause"))
    assert value["status"]=="PAUSED"
    resumed=unpack(supervise(p,checksum,checkpoint,resume=True),REPORT)
    assert resumed["outcome"]=="FAILED"
    assert resumed["counts"]["unique"]==400
    cancelled=tmp_path/"cancel"
    value=unpack(supervise(p,checksum,cancelled,notify=lambda _:stop_flag(cancelled,"cancel")),REPORT)
    assert value["status"]=="CANCELLED"


def test_timeout_and_interruption_with_retry(tmp_path,monkeypatch):
    from research_engine import runner
    process=runner.subprocess.Popen
    p=payload(resourceLimits={"wallSeconds":1,"cpuSeconds":1,"memoryMiB":512})
    checksum=sha("wall-time-fixture")
    def sleeping(args,**kwargs):
        return process([sys.executable,"-c","import time; time.sleep(20)"],**kwargs)
    with monkeypatch.context() as mock:
        mock.setattr(runner.subprocess,"Popen",sleeping)
        result=unpack(supervise(p,checksum,tmp_path/"timeout"),REPORT)
    assert result["counts"]["timeouts"]==1
    assert result["outcome"]=="INCONCLUSIVE"
    p=payload()
    def interrupted(args,**kwargs):
        return process([sys.executable,"-c","import sys; sys.stdin.read(); sys.exit(2)"],**kwargs)
    with monkeypatch.context() as mock:
        mock.setattr(runner.subprocess,"Popen",interrupted)
        result=unpack(supervise(p,checksum,tmp_path/"interrupt"),REPORT)
    assert result["outcome"]=="ERROR"
    retry=unpack(supervise(p,checksum,tmp_path/"interrupt",resume=True),REPORT)
    assert retry["outcome"]=="FAILED"

def test_independent_solver_registry():
    from research_engine.solvers import prepare, solve
    cases=[
        ("linear-system","[1,2]","[1,1,3,1,-1,-1]",["x"],{"x":Fraction(0)},(sp.Integer(1),sp.Integer(2))),
        ("statistics-mean","2","[1,2,3]",["x"],{"x":Fraction(0)},sp.Integer(2)),
        ("binomial-probability","1/2","",["n","k","p"],{"n":Fraction(2),"k":Fraction(1),"p":Fraction(1,2)},sp.Rational(1,2)),
        ("solution-set","[-1,1]","x*x-1",["x"],{"x":Fraction(0)},(sp.Integer(-1),sp.Integer(1))),
        ("critical-points","[0]","x*x",["x"],{"x":Fraction(0)},(sp.Integer(0),)),
    ]
    for name,candidate,reference,variables,inputs,answer in cases:
        _, expression=prepare(spec(referenceSolverId=name,candidateExpression=candidate,referenceExpression=reference,variables=variables))
        assert compare(solve(name,expression,inputs,variables),answer)[0]


def test_dashboard_analysis_counts_all_failures_and_separates_input_types():
    settings = spec(testStrategies=["exhaustive"], sampleCount=5,
                    variableDomains={"x": {"min": "-1", "max": "1", "step": "1/2"}})
    analysis = evaluate_cases(settings, list(generate_cases(settings)))["analysis"]
    assert analysis == {
        "integers": {"matches": 2, "mismatches": 1},
        "fractions": {"matches": 2, "mismatches": 0},
        "undefined": 1,
    }
