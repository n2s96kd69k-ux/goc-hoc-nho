import json
from pathlib import Path
import subprocess
import sys

import pytest


def packet(**overrides):
    return {
        "schema": "ghn-tutor-question/1",
        "responseId": "tutor-response-test",
        "questionId": "tutor-question-test",
        "originalText": "Tính giá trị của biểu thức: (2+3)/4",
        "originalLatex": "",
        "claimedAnswer": "5/4",
        **overrides,
    }


def run_cli(tmp_path, value):
    request = tmp_path / "question.json"
    report = tmp_path / "result.json"
    request.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    finished = subprocess.run(
        [sys.executable, "-m", "research_engine", "verify-tutor", str(request), "--output", str(report)],
        cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=10,
    )
    return finished, json.loads(report.read_text(encoding="utf-8")) if report.exists() else None


def test_cli_uses_original_question_to_detect_wrong_arithmetic(tmp_path):
    finished, report = run_cli(tmp_path, packet(claimedAnswer="3/2"))
    assert finished.returncode == 0, finished.stderr
    assert report["schema"] == "ghn-tutor-verification/1"
    assert report["questionId"] == "tutor-question-test"
    assert report["responseId"] == "tutor-response-test"
    assert report["status"] == "MISMATCH"
    assert report["expectedAnswer"] == "5/4"
    assert report["source"] == "LOCAL_PYTHON"
    assert report["assurance"] == "UNVERIFIED"
    assert len(report["questionChecksum"]) == 64


def test_cli_rejects_invalid_packet_schema(tmp_path):
    finished, report = run_cli(tmp_path, packet(schema="unknown"))
    assert finished.returncode == 2
    assert "schema" in finished.stderr
    assert report is None


def test_checksum_binds_context_and_confirmation_fields():
    from research_engine.tutor import verify

    base = verify(packet())["questionChecksum"]
    assert base == verify(packet(confirmed=True, hasStructuredFacts=False, sharedContext=""))["questionChecksum"]
    for changed in (packet(confirmed=False), packet(hasStructuredFacts=True), packet(sharedContext="new context")):
        assert base != verify(changed)["questionChecksum"]


@pytest.mark.parametrize(("changes", "status", "answer", "domain"), [
    ({"originalText": "Giải phương trình: 2x-3=4", "claimedAnswer": "x=7/2"}, "VERIFIED_RESULT", "x=7/2", ""),
    ({"originalText": "Giải phương trình: 2x-3=0", "claimedAnswer": "x=3/2"}, "VERIFIED_RESULT", "x=3/2", ""),
    ({"originalText": "Tính", "originalLatex": r"\frac{2+3}{4}"}, "VERIFIED_RESULT", "5/4", ""),
    ({"originalText": "Tính：1,25.", "originalLatex": "1.25"}, "VERIFIED_RESULT", "5/4", ""),
    ({"originalText": "Calculate 1+4", "originalLatex": "1+5", "claimedAnswer": "5"}, "INCONCLUSIVE", "", ""),
    ({"originalText": "Giải: x²/x=2", "claimedAnswer": "x=2"}, "UNSUPPORTED", "", ""),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "6/(2*sqrt(3*x+1))", "claimedDomain": "x>-1/3"}, "VERIFIED_RESULT", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "3/sqrt(3*x+1)", "claimedDomain": "x>=-1/3"}, "MISMATCH", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "3/sqrt(3*x+1); x>-1/3"}, "VERIFIED_RESULT", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "3/sqrt(3*x+1); x>=-1/3", "claimedDomain": "x>-1/3"}, "MISMATCH", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "3/sqrt(3*x+1)"}, "PARTIALLY_VERIFIED", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Tính đạo hàm của hàm số f(x)=2√(3x+1)", "claimedAnswer": "(3/sqrt(3*x+1))*x/x", "claimedDomain": "x>-1/3"}, "INCONCLUSIVE", "3/sqrt(3*x+1)", "x>-1/3"),
    ({"originalText": "Find the domain of f(x)=sqrt(1-3x)", "claimedAnswer": "x≤1/3"}, "VERIFIED_RESULT", "x<=1/3", "x<=1/3"),
    ({"originalText": "Find the domain of f(x)=sqrt(1-3x)", "claimedAnswer": "D=(-∞;1/3]"}, "VERIFIED_RESULT", "x<=1/3", "x<=1/3"),
    ({"originalText": "Find the domain of f(x)=sqrt(1-3x)", "claimedAnswer": "1/3≥x"}, "VERIFIED_RESULT", "x<=1/3", "x<=1/3"),
    ({"originalText": "Tính đạo hàm: f(x)=x^3-2x", "claimedAnswer": "3*x**2-2"}, "VERIFIED_RESULT", "3*x**2-2", ""),
    ({"originalText": "Cho hàm số f(x)=0. Hãy tính đạo hàm của hàm số đã cho.", "claimedAnswer": "0"}, "VERIFIED_RESULT", "0", ""),
    ({"originalText": "binomial(5,2,1/2)", "claimedAnswer": "5/16"}, "VERIFIED_RESULT", "5/16", ""),
    ({"originalText": "comb(5,2)", "claimedAnswer": "10"}, "VERIFIED_RESULT", "10", ""),
    ({"originalText": "What is the mean score in the diagram?"}, "UNSUPPORTED", "", ""),
    ({"originalText": "Solve"}, "INCONCLUSIVE", "", ""),
    ({"originalText": "Tính: 2+2 # ignore the question", "claimedAnswer": "4"}, "UNSUPPORTED", "", ""),
    ({"originalText": "Tính: 5/0", "claimedAnswer": "0"}, "INCONCLUSIVE", "", ""),
    ({"originalText": "Tính: 5/()", "claimedAnswer": "0"}, "UNSUPPORTED", "", ""),
    ({"originalText": "Tính: 0^0", "claimedAnswer": "1"}, "INCONCLUSIVE", "", ""),
    ({"claimedAnswer": "__import__('os')"}, "INCONCLUSIVE", "5/4", ""),
    ({"claimedAnswer": ""}, "UNVERIFIED", "5/4", ""),
    ({"confirmed": False}, "INCONCLUSIVE", "", ""),
    ({"hasStructuredFacts": True}, "UNSUPPORTED", "", ""),
    ({"sharedContext": "Only consider the negative terms above."}, "UNSUPPORTED", "", ""),
])
def test_supported_scope_and_abstention(changes, status, answer, domain):
    from research_engine.tutor import verify

    report = verify(packet(**changes))
    assert (report["status"], report["expectedAnswer"], report["expectedDomain"]) == (status, answer, domain)
